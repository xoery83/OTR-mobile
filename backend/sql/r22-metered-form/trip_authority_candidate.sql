-- Owning source candidate. Supply the fresh, independently verified
-- OID, pg_get_functiondef SHA-256, ACL SHA-256 and direction in the maintenance transaction.
-- Supersedes the uninstalled PR #64 candidate. Keep the existing Source/Meter
-- branches byte-for-byte, including their actor-wide policy check.
-- No standing grants, policy rows, or budget objects are changed.
DO $r22$
DECLARE
  target constant regprocedure := 'public.trip_sustained_universal_allowed(uuid,uuid)';
  expected text := current_setting('otr.maintenance.r22_expected_sha256', true);
  expected_oid text := current_setting('otr.maintenance.r22_expected_oid', true);
  expected_acl text := current_setting('otr.maintenance.r22_expected_acl_sha256', true);
  direction text := current_setting('otr.maintenance.r22_direction', true);
  definition text;
  body text;
  changed text;
  original_acl aclitem[];
  anchor constant text :=
    ' SELECT * INTO p FROM public.trip_sustained_dev_policy WHERE actor_account_id=actor FOR SHARE;';
  branch constant text := $branch$
 -- R22_FORM_ACTOR_TRIP
 IF session_user='otr_external_integration_call_gateway'
    AND nullif(current_setting('otr.universal_v3_form_scope',true),'') IS NOT NULL THEN
   IF current_setting('otr.universal_v3_form_scope',true)
        IS DISTINCT FROM (actor::text||'/'||trip::text)
      OR current_setting('otr.ai_cost_guard',true) IS DISTINCT FROM 'on' THEN
     RETURN false;
   END IF;
   PERFORM 1 FROM public.trips t WHERE t.id=trip FOR SHARE;
   IF NOT FOUND THEN RETURN false; END IF;
   RETURN EXISTS(SELECT 1 FROM public.journey_members m
       WHERE m.trip_id=trip AND m.user_id=actor AND m.status='linked' AND m.role='owner')
     AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users d
       WHERE d.trip_id=trip AND d.user_id=actor);
 END IF;
$branch$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid), p.proacl
    INTO STRICT body, definition, original_acl
    FROM pg_proc p
    WHERE p.oid=target
      AND p.prosecdef
      AND pg_get_userbyid(p.proowner)='postgres'
      AND p.proconfig=ARRAY['search_path=pg_catalog'];
  IF expected IS NULL OR expected !~ '^[a-f0-9]{64}$'
     OR expected_oid IS DISTINCT FROM target::oid::text
     OR encode(sha256(convert_to(coalesce(original_acl::text,'<NULL>'),'UTF8')),'hex')
        IS DISTINCT FROM expected_acl
     OR encode(sha256(convert_to(definition,'UTF8')),'hex') IS DISTINCT FROM expected
     OR length(body)-length(replace(body,anchor,''))<>length(anchor) THEN
    RAISE EXCEPTION 'R22_FORM_TRIP_AUTHORITY_PREIMAGE';
  END IF;
  IF direction='forward' AND position(branch in body)=0 THEN
    changed:=replace(body,anchor,branch||anchor);
  ELSIF direction='reverse'
     AND length(body)-length(replace(body,branch||anchor,''))=length(branch||anchor) THEN
    changed:=replace(body,branch||anchor,anchor);
  ELSE
    RAISE EXCEPTION 'R22_FORM_TRIP_AUTHORITY_DIRECTION';
  END IF;
  EXECUTE replace(definition,body,changed);
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=target AND p.prosrc=changed
    AND p.proacl IS NOT DISTINCT FROM original_acl AND p.prosecdef
    AND pg_get_userbyid(p.proowner)='postgres' AND p.proconfig=ARRAY['search_path=pg_catalog'])
  THEN RAISE EXCEPTION 'R22_FORM_TRIP_AUTHORITY_POSTIMAGE'; END IF;
END $r22$;
