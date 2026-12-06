-- Apply within the shared DEV meter-owner transaction. Keep the original function ACL and identity.
DO $scope_patch$
DECLARE
  target regprocedure := 'public.universal_import_validate_binding(jsonb,public.external_integration_calls,boolean)'::regprocedure;
  original pg_proc%ROWTYPE;
  definition text;
  revised text;
  old_fragment text;
  new_fragment text;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'UNIVERSAL_STANDING_SCOPE_ISSUER';
  END IF;
  SELECT * INTO STRICT original FROM pg_proc WHERE oid = target;
  IF pg_get_userbyid(original.proowner) <> 'otr_external_integration_meter_writer'
     OR encode(sha256(convert_to(original.prosrc, 'UTF8')), 'hex') <> 'c96b50bfabef0d907b90695063ad2987f9f05840fa440528109fbdd02aa7ab95'
  THEN
    RAISE EXCEPTION 'UNIVERSAL_STANDING_SCOPE_PREIMAGE';
  END IF;
  definition := pg_get_functiondef(target);
  revised := original.prosrc;
  old_fragment := $old$declare s public.universal_import_provider_scope; q jsonb$old$;
  new_fragment := $new$declare s public.universal_import_provider_scope; standing_scope jsonb; q jsonb$new$;
  IF length(revised) - length(replace(revised, old_fragment, '')) <> length(old_fragment) THEN
    RAISE EXCEPTION 'UNIVERSAL_STANDING_SCOPE_ANCHOR';
  END IF;
  revised := replace(revised, old_fragment, new_fragment);
  old_fragment := $old$then s:=jsonb_populate_record(null::public.universal_import_provider_scope,public.universal_import_continuous_scope(r,b,null,live));$old$;
  new_fragment := $new$then standing_scope:=public.universal_import_continuous_scope(r,b,null,live); s:=jsonb_populate_record(null::public.universal_import_provider_scope,standing_scope);$new$;
  IF length(revised) - length(replace(revised, old_fragment, '')) <> length(old_fragment) THEN
    RAISE EXCEPTION 'UNIVERSAL_STANDING_SCOPE_ANCHOR';
  END IF;
  revised := replace(revised, old_fragment, new_fragment);
  old_fragment := $old$     AND NOT EXISTS (SELECT 1 FROM public.flight_activation_scopes sc
       WHERE sc.scope_id=s.scope_id AND sc.revision=s.scope_revision AND s.grant_revision=0
         AND public.cp14_standing_beta_unlimited(sc)))$old$;
  new_fragment := $new$     AND NOT coalesce((standing_scope->>'standing_beta_unlimited')::boolean,false))$new$;
  IF length(revised) - length(replace(revised, old_fragment, '')) <> length(old_fragment) THEN
    RAISE EXCEPTION 'UNIVERSAL_STANDING_SCOPE_ANCHOR';
  END IF;
  revised := replace(revised, old_fragment, new_fragment);

  IF encode(sha256(convert_to(revised, 'UTF8')), 'hex') <> 'ea90aa75b576dea32d5458dcba4eba0dafbf80e01ef68098bef007b7ad49d523' THEN
    RAISE EXCEPTION 'UNIVERSAL_STANDING_SCOPE_POSTIMAGE';
  END IF;
  EXECUTE replace(definition, original.prosrc, revised);
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = target AND p.prosrc = revised
       AND to_jsonb(p) - 'prosrc' = to_jsonb(original) - 'prosrc') THEN
    RAISE EXCEPTION 'UNIVERSAL_STANDING_SCOPE_METADATA';
  END IF;
END
$scope_patch$;
