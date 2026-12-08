-- Protected Shared DEV Guest Adoption manual items candidate.
BEGIN;
DO $guard$
DECLARE
  target constant regprocedure := 'otr_auth_guest_composite.seal_stage(uuid,text,text)'::regprocedure;
  original_owner oid;
  original_acl aclitem[];
BEGIN
  SELECT proowner, proacl INTO STRICT original_owner, original_acl FROM pg_proc WHERE oid=target;
  IF original_owner <> 'postgres'::regrole
    OR md5(pg_get_functiondef(target)) IS DISTINCT FROM '1e3bdd7b4798d78356b0a8a90d45044e'
  THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_MANUAL_ITEMS_PREIMAGE_MISMATCH';
  END IF;
  EXECUTE $definition$CREATE OR REPLACE FUNCTION otr_auth_guest_composite.seal_stage(actor uuid, plan_text text, plan_sha256 text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE p jsonb:=plan_text::jsonb;g otr_auth_guest_composite.grants%rowtype;s record;preparation jsonb;source jsonb;
BEGIN
 IF NOT otr_auth_guest_composite.principal_allowed() OR NOT otr_auth_guest_composite.account_allowed(actor) OR NOT EXISTS(SELECT 1 FROM otr_auth_guest_composite.policy WHERE singleton AND enabled)
 THEN RAISE EXCEPTION 'AUTH_ADOPTION_POLICY_CLOSED' USING ERRCODE='55000';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('otr-auth-adoption:'||(p#>>'{grant,adoptionId}'),0));
 IF EXISTS(SELECT 1 FROM otr_auth_guest_composite.terminal_receipts WHERE adoption_id=(p#>>'{grant,adoptionId}')::uuid)
 THEN RAISE EXCEPTION 'AUTH_ADOPTION_ALREADY_TERMINAL' USING ERRCODE='23505';END IF;
 SELECT * INTO g FROM otr_auth_guest_composite.grants WHERE adoption_id=(p#>>'{grant,adoptionId}')::uuid FOR SHARE;
 IF NOT FOUND OR g.actor_account_id IS DISTINCT FROM actor OR g.grant_payload IS DISTINCT FROM p->'grant'
 OR g.expires_at<=clock_timestamp()
 OR g.grant_payload->>'policyVersion' IS DISTINCT FROM (SELECT policy_version FROM otr_auth_guest_composite.policy WHERE singleton) THEN RAISE EXCEPTION 'AUTH_ADOPTION_REAL_GRANT_REQUIRED' USING ERRCODE='42501';END IF;
 preparation:=(p#>>'{preparation,canonicalText}')::jsonb;
 source:=(preparation#>>'{source,canonicalText}')::jsonb;
 IF preparation->>'schemaId' IS DISTINCT FROM
       (CASE g.grant_payload->>'contractVersion' WHEN '2' THEN 'otr.auth.guest-adoption-recovery/4' ELSE 'otr.auth.guest-adoption-recovery/3' END)
 OR (g.grant_payload->>'contractVersion'='1' AND
     (preparation->'drafts' IS DISTINCT FROM '[]'::jsonb OR p->>'schemaId'='otr.auth.guest-composite-plan/3'))
 OR (g.grant_payload->>'contractVersion'='2' AND (
    p->>'schemaId' IS DISTINCT FROM 'otr.auth.guest-composite-plan/3'
    OR preparation#>>'{partition,sha256}' IS DISTINCT FROM
      encode(sha256(convert_to(preparation#>>'{partition,canonicalText}','UTF8')),'hex')
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->'serverProjection') IS DISTINCT FROM preparation->'source'
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->>'adoptionId') IS DISTINCT FROM g.adoption_id::text
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->>'targetAccountId') IS DISTINCT FROM actor::text
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->>'sourceGuestLocalId') IS DISTINCT FROM g.source_guest_local_id::text
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->>'inventorySha256') IS DISTINCT FROM g.inventory_sha256
    OR jsonb_array_length(preparation->'drafts')::bigint IS DISTINCT FROM (g.request_payload#>>'{resources,liveDrafts}')::bigint))
 OR preparation->>'adoptionId' IS DISTINCT FROM g.adoption_id::text
 OR preparation->>'targetAccountId' IS DISTINCT FROM actor::text
 OR preparation->>'inventorySha256' IS DISTINCT FROM g.inventory_sha256
 OR preparation#>>'{source,sha256}' IS DISTINCT FROM encode(sha256(convert_to(preparation#>>'{source,canonicalText}','UTF8')),'hex')
 OR preparation->>'sourceGuestLocalId' IS DISTINCT FROM g.source_guest_local_id::text
 OR source->>'schemaId' IS DISTINCT FROM
       (CASE g.grant_payload->>'contractVersion' WHEN '2' THEN 'otr.auth.guest-trip-p1-source/2' ELSE 'otr.auth.guest-trip-p1-source/1' END)
 OR (g.grant_payload->>'contractVersion'='2' AND (
       source->>'adoptionId' IS DISTINCT FROM g.adoption_id::text
       OR source->>'targetAccountId' IS DISTINCT FROM actor::text
       OR source->>'inventorySha256' IS DISTINCT FROM g.inventory_sha256))
 OR source->>'sourceGuestLocalId' IS DISTINCT FROM g.source_guest_local_id::text
 OR (source->>'coverage'='SERVER_TRIP_PERSON_MANUAL_P1_P6' AND
     g.grant_payload->>'contractVersion' IS DISTINCT FROM '2')
 OR source#>'{totals,trips}' IS DISTINCT FROM g.request_payload#>'{resources,trips}'
 OR source#>'{totals,people}' IS DISTINCT FROM g.request_payload#>'{resources,people}'
 OR source#>'{totals,p1Items}' IS DISTINCT FROM g.request_payload#>'{resources,items}'
 OR jsonb_array_length(source->'trips')::bigint IS DISTINCT FROM (g.request_payload#>>'{resources,trips}')::bigint
 OR (SELECT coalesce(sum(1+jsonb_array_length(t->'people')),0) FROM jsonb_array_elements(source->'trips') t)
 IS DISTINCT FROM (g.request_payload#>>'{resources,people}')::numeric
 OR (SELECT count(*) FROM jsonb_array_elements(source->'trips') t,
 LATERAL jsonb_array_elements(t->'coreIntents') i WHERE i#>>'{command,command}'='CREATE_ITEM' OR
  (source->>'coverage'='SERVER_TRIP_PERSON_MANUAL_P1_P6' AND i#>>'{command,command}'='CREATE_SPARSE_FLIGHT'))
 IS DISTINCT FROM (g.request_payload#>>'{resources,items}')::bigint
 THEN RAISE EXCEPTION 'AUTH_ADOPTION_STAGE_RESOURCE_MISMATCH' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') t
 WHERE jsonb_typeof(t->'create') IS DISTINCT FROM 'object'
 OR jsonb_typeof(t#>'{create,tripId}') IS DISTINCT FROM 'string'
 OR pg_input_is_valid(t#>>'{create,tripId}','uuid') IS DISTINCT FROM true
 OR jsonb_typeof(t#>'{create,operationId}') IS DISTINCT FROM 'string'
 OR pg_input_is_valid(t#>>'{create,operationId}','uuid') IS DISTINCT FROM true
 OR t#>>'{ledgerInitialization,id}' IS DISTINCT FROM t#>>'{create,tripId}'
 OR pg_input_is_valid(t#>>'{creator,personId}','uuid') IS DISTINCT FROM true)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') t,
 LATERAL jsonb_array_elements(t->'people') person_entry WHERE
 person_entry->>'tripId' IS DISTINCT FROM t#>>'{create,tripId}'
 OR pg_input_is_valid(person_entry->>'operationId','uuid') IS DISTINCT FROM true
 OR pg_input_is_valid(person_entry->>'personId','uuid') IS DISTINCT FROM true)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') t,
 LATERAL jsonb_array_elements(t->'deferredMetadata') a WHERE
 a->>'tripId' IS DISTINCT FROM t#>>'{create,tripId}'
 OR pg_input_is_valid(a->>'operationId','uuid') IS DISTINCT FROM true
 OR pg_input_is_valid(a->>'actionId','uuid') IS DISTINCT FROM true)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') t,
 LATERAL jsonb_array_elements(t->'queueOperationIds') queue_entry
 WHERE jsonb_typeof(queue_entry) IS DISTINCT FROM 'string' OR pg_input_is_valid(queue_entry#>>'{}','uuid') IS DISTINCT FROM true)
 THEN RAISE EXCEPTION 'AUTH_ADOPTION_STAGE_IDENTITY_INVALID' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') st GROUP BY st#>>'{create,tripId}' HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') st,
  LATERAL (SELECT st#>>'{creator,personId}' AS id UNION ALL SELECT person_entry->>'personId' FROM jsonb_array_elements(st->'people') person_entry) refs
  GROUP BY refs.id HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') st,
  LATERAL (SELECT st#>>'{create,operationId}' AS id
   UNION ALL SELECT person_entry->>'operationId' FROM jsonb_array_elements(st->'people') person_entry
   UNION ALL SELECT action_entry->>'operationId' FROM jsonb_array_elements(st->'deferredMetadata') action_entry
   UNION ALL SELECT intent_entry#>>'{command,operationId}' FROM jsonb_array_elements(st->'coreIntents') intent_entry) refs
  GROUP BY refs.id HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') st,LATERAL jsonb_array_elements_text(st->'queueOperationIds') queue_ref
  GROUP BY queue_ref HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') st,LATERAL jsonb_array_elements(st->'deferredMetadata') action_entry
  WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') other_trip,LATERAL jsonb_array_elements_text(other_trip->'queueOperationIds') queue_ref
   WHERE queue_ref=action_entry->>'operationId'))
 THEN RAISE EXCEPTION 'AUTH_ADOPTION_STAGE_DUPLICATE_IDENTITY' USING ERRCODE='23514';END IF;

 IF EXISTS(SELECT 1 FROM jsonb_array_elements(source->'trips') t,
 LATERAL jsonb_array_elements(t->'coreIntents') i WHERE i#>>'{command,tripId}' IS DISTINCT FROM t#>>'{create,tripId}'
 OR pg_input_is_valid(i#>>'{command,operationId}','uuid') IS DISTINCT FROM true
 OR i#>>'{command,admission,mode}' IS DISTINCT FROM 'MANUAL'
 OR jsonb_typeof(i->'sha256') IS DISTINCT FROM 'string' OR i->>'sha256' !~ '^[0-9a-f]{64}$'
 OR jsonb_typeof(i->'canonicalText') IS DISTINCT FROM 'string'
 OR i->>'sha256' IS DISTINCT FROM encode(sha256(convert_to('otr-trip-core-intent-v2'||chr(10)||(i->>'canonicalText'),'UTF8')),'hex')
 OR (i->>'canonicalText')::jsonb IS DISTINCT FROM i->'command'
 OR i#>>'{command,command}' IS NULL
 OR (CASE WHEN source->>'coverage' IS NOT DISTINCT FROM 'SERVER_TRIP_PERSON_MANUAL_P1_P6' THEN
       i#>>'{command,target,kind}' IS DISTINCT FROM 'ITEM'
       OR (SELECT count(*) FROM jsonb_array_elements(t->'coreIntents') anchor
           WHERE anchor#>>'{command,target,id}'=i#>>'{command,target,id}'
             AND anchor#>>'{command,command}' IN ('CREATE_ITEM','CREATE_SPARSE_FLIGHT')) <> 1
       OR NOT EXISTS (
         SELECT FROM jsonb_array_elements(t->'coreIntents') anchor
         CROSS JOIN LATERAL (SELECT CASE anchor#>>'{command,command}'
           WHEN 'CREATE_ITEM' THEN anchor#>>'{command,payload,family}'
           WHEN 'CREATE_SPARSE_FLIGHT' THEN 'P2' END AS family) item
         WHERE anchor#>>'{command,target,id}'=i#>>'{command,target,id}'
         AND CASE i#>>'{command,command}'
           WHEN 'CREATE_ITEM' THEN item.family IN ('P1','P3','P4','P5','P6')
           WHEN 'CREATE_SPARSE_FLIGHT' THEN item.family='P2'
           WHEN 'SET_ITEM_TEXT' THEN item.family IN ('P1','P3','P4','P5','P6')
             OR (item.family='P2' AND NOT (i#>'{command,payload}' ? 'title'))
           WHEN 'SET_ITEM_SCHEDULE' THEN item.family IN ('P1','P3','P4','P6')
           WHEN 'SET_ITEM_PLACE' THEN item.family IN ('P1','P3','P6')
           WHEN 'SET_ITEM_PARTICIPATION' THEN item.family IN ('P1','P2','P3','P4','P5','P6')
           WHEN 'SET_AUTHORED_FLIGHT_DETAILS' THEN item.family='P2'
           WHEN 'SET_STAY_DETAILS' THEN item.family='P3'
           WHEN 'SET_RENTAL_DETAILS' THEN item.family='P4'
           WHEN 'SET_TRANSPORT_DETAILS' THEN item.family='P5'
           WHEN 'SET_ACTIVITY_DETAILS' THEN item.family='P6'
           ELSE false END)
     ELSE
       i#>>'{command,command}' NOT IN ('CREATE_ITEM','SET_ITEM_TEXT','SET_ITEM_SCHEDULE','SET_ITEM_PLACE','SET_ITEM_PARTICIPATION')
       OR (i#>>'{command,command}'='CREATE_ITEM' AND i#>>'{command,payload,family}' IS DISTINCT FROM 'P1')
     END))
 THEN RAISE EXCEPTION 'AUTH_ADOPTION_STAGE_FAMILY_UNSUPPORTED' USING ERRCODE='23514';END IF;
 INSERT INTO otr_auth_guest_composite.sealed_stages(adoption_id,actor_account_id,source_guest_local_id,grant_id,
 inventory_sha256,preparation_sha256,plan_sha256,plan_text)
 VALUES(g.adoption_id,actor,g.source_guest_local_id,g.grant_id,g.inventory_sha256,p#>>'{preparation,sha256}',plan_sha256,plan_text)
 ON CONFLICT(adoption_id) DO NOTHING;
 SELECT * INTO s FROM otr_auth_guest_composite.sealed_stages WHERE adoption_id=g.adoption_id FOR UPDATE;
 IF s.actor_account_id<>actor OR s.plan_sha256 IS DISTINCT FROM plan_sha256 OR s.plan_text IS DISTINCT FROM plan_text
 THEN RAISE EXCEPTION 'AUTH_ADOPTION_STAGE_COLLISION' USING ERRCODE='23505';END IF;
 RETURN s.plan_sha256;
END $function$
$definition$;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM '785599cda3ea8520d8e3a86a02b9c2fe'
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND proowner=original_owner
      AND proacl IS NOT DISTINCT FROM original_acl)
  THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_MANUAL_ITEMS_POSTIMAGE_MISMATCH';
  END IF;
END
$guard$;

DO $guard$
DECLARE
  target constant regprocedure := 'otr_auth_guest_composite.scope_allowed(uuid,uuid,uuid,text)'::regprocedure;
  original_owner oid;
  original_acl aclitem[];
BEGIN
  SELECT proowner, proacl INTO STRICT original_owner, original_acl FROM pg_proc WHERE oid=target;
  IF original_owner <> 'postgres'::regrole
    OR md5(pg_get_functiondef(target)) IS DISTINCT FROM 'f5fa3e62f411e983ddfba966bf0cf2b3'
  THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_MANUAL_ITEMS_PREIMAGE_MISMATCH';
  END IF;
  EXECUTE $definition$CREATE OR REPLACE FUNCTION otr_auth_guest_composite.scope_allowed(actor uuid, trip uuid, operation uuid, kind text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE source jsonb;t jsonb;op uuid:=operation;g record;
BEGIN
 IF NOT otr_auth_guest_composite.principal_allowed() OR NOT otr_auth_guest_composite.account_allowed(actor) OR kind NOT IN ('CREATE','METADATA','PERSON','CORE','LEDGER','CORE_P2','CORE_P2_DETAILS','CORE_P3','CORE_P4','CORE_P5','CORE_P6')
 OR (trip IS NULL AND kind NOT IN ('CREATE','METADATA'))
 THEN RETURN false;END IF;
 PERFORM 1 FROM otr_auth_guest_composite.policy WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN false;END IF;
 SELECT s.plan_text,s.actor_account_id,gr.expires_at INTO g
 FROM otr_auth_guest_composite.transaction_scopes scope
 JOIN otr_auth_guest_composite.sealed_stages s USING(adoption_id)
 JOIN otr_auth_guest_composite.grants gr USING(adoption_id)
 WHERE scope.backend_pid=pg_backend_pid() AND scope.transaction_id=pg_current_xact_id_if_assigned()
 AND gr.grant_payload->>'policyVersion'=(SELECT policy_version FROM otr_auth_guest_composite.policy WHERE singleton);
 IF NOT FOUND OR g.actor_account_id IS DISTINCT FROM actor OR g.expires_at<=clock_timestamp() THEN RETURN false;END IF;
 source:=(((g.plan_text::jsonb#>>'{preparation,canonicalText}')::jsonb)#>>'{source,canonicalText}')::jsonb;
 IF kind IN ('CORE','CORE_P2','CORE_P2_DETAILS','CORE_P3','CORE_P4','CORE_P5','CORE_P6') AND op IS NULL THEN op:=nullif(current_setting('otr.core.operation',true),'')::uuid;END IF;
 FOR t IN SELECT value FROM jsonb_array_elements(source->'trips') LOOP
  IF trip IS NOT NULL AND t#>>'{create,tripId}' IS DISTINCT FROM trip::text THEN CONTINUE;END IF;
  IF kind='LEDGER' THEN RETURN trip IS NOT NULL;END IF;
  IF op IS NULL THEN RETURN false;END IF;
  IF kind='CREATE' AND t#>>'{create,operationId}'=op::text THEN RETURN true;END IF;
  IF kind='METADATA' AND EXISTS(SELECT 1 FROM jsonb_array_elements(t->'deferredMetadata') a WHERE a->>'operationId'=op::text) THEN RETURN true;END IF;
  IF kind='PERSON' AND EXISTS(SELECT 1 FROM jsonb_array_elements(t->'people') p WHERE p->>'operationId'=op::text) THEN RETURN true;END IF;
  IF kind='CORE' AND EXISTS(SELECT 1 FROM jsonb_array_elements(t->'coreIntents') i WHERE i#>>'{command,operationId}'=op::text) THEN RETURN true;END IF;
  IF source->>'coverage'='SERVER_TRIP_PERSON_MANUAL_P1_P6'
    AND kind IN ('CORE_P2','CORE_P2_DETAILS','CORE_P3','CORE_P4','CORE_P5','CORE_P6')
    AND current_setting('otr.core.admission',true) IS NOT DISTINCT FROM 'MANUAL'
    AND EXISTS(
      SELECT FROM jsonb_array_elements(t->'coreIntents') i
      CROSS JOIN LATERAL jsonb_array_elements(t->'coreIntents') anchor
      CROSS JOIN LATERAL (SELECT CASE anchor#>>'{command,command}'
        WHEN 'CREATE_ITEM' THEN anchor#>>'{command,payload,family}'
        WHEN 'CREATE_SPARSE_FLIGHT' THEN 'P2' END AS family) item
      WHERE i#>>'{command,operationId}'=op::text
        AND i#>>'{command,target,id}'=current_setting('otr.core.target_item',true)
        AND i#>>'{command,target,kind}'='ITEM'
        AND anchor#>>'{command,target,id}'=i#>>'{command,target,id}'
        AND i#>>'{command,command}'=current_setting('otr.core.command',true)
        AND item.family=current_setting('otr.core.family',true)
        AND (kind='CORE_'||item.family OR
          (kind='CORE_P2_DETAILS' AND item.family='P2'
            AND i#>>'{command,command}'='SET_AUTHORED_FLIGHT_DETAILS'
            AND EXISTS(SELECT FROM public.trip_core_command_receipts r
              WHERE r.operation_id=(anchor#>>'{command,operationId}')::uuid
                AND r.trip_id=trip AND r.actor_account_id=actor AND r.outcome='APPLIED'
                AND r.body->>'command'='CREATE_SPARSE_FLIGHT'
                AND r.canonical_intent_text::jsonb#>>'{target,id}'=current_setting('otr.core.target_item',true))))
    ) THEN RETURN true;END IF;
 END LOOP;
 RETURN false;
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END $function$
$definition$;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM '9db19765cc558e1ad97dab66e7e09291'
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND proowner=original_owner
      AND proacl IS NOT DISTINCT FROM original_acl)
  THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_MANUAL_ITEMS_POSTIMAGE_MISMATCH';
  END IF;
END
$guard$;
COMMIT;
