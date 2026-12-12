-- Used both in-transaction and on an independent read-only connection.
DO $verify$
DECLARE
  ns oid := 'mcp_oauth_state'::regnamespace;
  owner_id oid := 'postgres'::regrole;
  state_role oid := 'otr_mcp_oauth_state'::regrole;
  runtime oid := 'otr_candidate_oauth_runtime'::regrole;
  gateway oid := 'otr_candidate_consent_gateway'::regrole;
  writer oid := 'otr_mcp_expense_writer_gateway'::regrole;
  candidates oid[] := ARRAY[state_role,runtime,gateway,writer];
  cons oid := 'public.otr_mcp_managed_consents'::regclass;
  item record;
  fn oid;
  acl_target oid;
BEGIN
  IF NOT EXISTS (SELECT FROM (
@BASELINE@
    ) b WHERE b.primary17 AND b.hosted_policies AND b.gateways AND b.continuity AND b.ledger AND b.dependencies AND b.defaults)
    OR EXISTS (SELECT FROM pg_roles WHERE oid=ANY(candidates)
      AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication OR rolinherit))
    OR EXISTS (SELECT FROM pg_stat_activity WHERE usesysid=ANY(candidates))
    OR NOT pg_has_role(runtime,state_role,'USAGE')
    OR EXISTS (SELECT FROM pg_auth_members WHERE (member=ANY(candidates) OR roleid=ANY(candidates))
      AND NOT ((member=runtime AND roleid=state_role AND inherit_option AND NOT set_option AND NOT admin_option)
        OR (member=owner_id AND roleid=ANY(candidates) AND admin_option AND NOT inherit_option AND NOT set_option)))
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE oid=ns AND nspowner=owner_id)
    OR EXISTS (SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
      WHERE n.oid=ns AND a.grantee<>owner_id AND
        (a.grantee NOT IN (state_role,writer) OR a.privilege_type<>'USAGE' OR a.is_grantable))
    OR NOT has_schema_privilege(runtime,ns,'USAGE') OR NOT has_schema_privilege(writer,ns,'USAGE')
    OR NOT has_schema_privilege(gateway,'public','USAGE')
  THEN RAISE EXCEPTION 'SHARED_DEV_ROLE_DRIFT'; END IF;

  IF (SELECT count(*) FROM pg_proc WHERE pronamespace=ns)<>9 THEN
    RAISE EXCEPTION 'SHARED_DEV_FUNCTION_COUNT'; END IF;
  FOR item IN SELECT * FROM (VALUES
@FUNCTIONS@
  ) f(signature,hash,grantee) LOOP
    fn := to_regprocedure(item.signature);
    acl_target := coalesce(to_regrole(item.grantee),owner_id);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=fn AND p.proowner=owner_id AND p.prosecdef
      AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=item.hash
      AND has_function_privilege(acl_target,fn,'EXECUTE')
      AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',owner_id))) a
        WHERE a.grantee<>owner_id AND (a.grantee<>acl_target OR a.is_grantable)))
    THEN RAISE EXCEPTION 'SHARED_DEV_FUNCTION_DRIFT %', item.signature; END IF;
  END LOOP;

  IF (SELECT count(*) FROM pg_class WHERE relnamespace=ns AND relkind='r')<>4
    OR (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE c.relnamespace=ns)<>5
    OR (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid
        WHERE c.relnamespace=ns AND c.relowner=owner_id AND c.relrowsecurity
        AND p.polroles=ARRAY[state_role] AND p.polpermissive
        AND (c.relname::text,p.polname::text,p.polcmd::text) IN (
          ('artifacts','mcp_oauth_backend_state','*'),('grant_bindings','mcp_oauth_backend_binding_read','r'),
          ('grant_bindings','mcp_oauth_backend_binding_insert','a'),('grant_observations','mcp_oauth_backend_observation','*'),
          ('connection_revocations','mcp_connection_revocation_read','r')))<>5
    OR EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.relnamespace=ns AND a.grantee<>owner_id AND
      (a.grantee<>state_role OR a.is_grantable OR a.privilege_type NOT IN ('SELECT','INSERT','DELETE')))
    OR EXISTS (SELECT FROM pg_class c JOIN pg_attribute t ON t.attrelid=c.oid
      CROSS JOIN LATERAL aclexplode(t.attacl) a WHERE c.relnamespace=ns AND a.grantee<>owner_id AND
      (a.grantee<>state_role OR a.is_grantable OR a.privilege_type NOT IN ('UPDATE','INSERT')))
    OR EXISTS (SELECT FROM pg_class c JOIN pg_attribute t ON t.attrelid=c.oid
      WHERE c.relnamespace=ns AND c.relkind='r' AND t.attnum>0 AND NOT t.attisdropped AND (
      NOT has_column_privilege(runtime,c.oid,t.attnum,'SELECT')
      OR has_table_privilege(runtime,c.oid,'DELETE')<>(c.relname='artifacts')
      OR has_column_privilege(runtime,c.oid,t.attnum,'INSERT')<>(
        c.relname IN ('grant_bindings','grant_observations') OR (c.relname='artifacts' AND
        t.attname IN ('issuer','model','lookup_key','grant_key','uid_key','user_code_key','key_id','ciphertext','expires_at')))
      OR has_column_privilege(runtime,c.oid,t.attnum,'UPDATE')<>(
        (c.relname='grant_observations' AND t.attname IN ('access_key','usable_until')) OR
        (c.relname='artifacts' AND t.attname IN ('uid_key','user_code_key','key_id','ciphertext','expires_at','issued_at','revoked_at','consumed_at')))))
  THEN RAISE EXCEPTION 'SHARED_DEV_STATE_DRIFT'; END IF;

  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=cons AND polname='shared_dev_mcp_candidate_consent'
      AND polroles=ARRAY[gateway] AND polpermissive AND polcmd='*'
      AND pg_get_expr(polqual,cons)=format('((oauth_session ->> %L::text) = %L::text)','issuer','@ISSUER@')
      AND pg_get_expr(polwithcheck,cons)=pg_get_expr(polqual,cons))
    OR NOT EXISTS (SELECT FROM pg_class c WHERE c.oid=cons AND c.relowner=owner_id AND c.relrowsecurity
      AND NOT c.relforcerowsecurity AND has_table_privilege(gateway,cons,'SELECT')
      AND NOT EXISTS (SELECT FROM aclexplode(c.relacl) a WHERE a.grantee<>owner_id AND
        (a.grantee<>gateway OR a.privilege_type<>'SELECT' OR a.is_grantable)))
    -- Recreate the exact pre-install ACL arrays without the candidate entry.
    OR (SELECT md5(array(SELECT entry FROM unnest(c.relacl) entry
          WHERE split_part(entry::text,'=',1)<>'otr_candidate_consent_gateway')::text)
        FROM pg_class c WHERE c.oid=cons) IS DISTINCT FROM '58141c2dee5301ae68952cc5f0abc09a'
    OR (SELECT md5(string_agg(t.attname || ':' || coalesce(nullif(array(
          SELECT entry FROM unnest(t.attacl) entry
          WHERE split_part(entry::text,'=',1)<>'otr_candidate_consent_gateway')::text,'{}'),''),
          ',' ORDER BY t.attnum)) FROM pg_attribute t
        WHERE t.attrelid=cons AND t.attnum>0 AND NOT t.attisdropped)
      IS DISTINCT FROM '7bcc9200787c2835011f6eae568a00dc'
    OR EXISTS (SELECT FROM pg_attribute t CROSS JOIN LATERAL aclexplode(t.attacl) a
      WHERE t.attrelid=cons AND t.attnum>0 AND NOT t.attisdropped
        AND (a.grantee NOT IN ('otr_trip_core_v2_gateway'::regrole,gateway) OR a.is_grantable
          OR (a.grantee=gateway AND a.privilege_type NOT IN ('INSERT','UPDATE'))))
    OR EXISTS (SELECT FROM pg_attribute t WHERE t.attrelid=cons AND t.attnum>0 AND NOT t.attisdropped AND (
        has_column_privilege(gateway,cons,t.attnum,'INSERT')<>(attname IN
          ('id','session_key','secret_hash','oauth_session','native_snapshot','policy','state','challenge_expires_at','consent_expires_at'))
        OR has_column_privilege(gateway,cons,t.attnum,'UPDATE')<>(attname IN ('state','decided_at','revoked_at','consent_expires_at'))))
  THEN RAISE EXCEPTION 'SHARED_DEV_CONSENT_DRIFT'; END IF;
END $verify$;
