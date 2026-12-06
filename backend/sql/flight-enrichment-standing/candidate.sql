-- Protected migration for the exact Sydney Flight Enrichment routines.
-- Apply standing-expiry.sql in the same transaction. No activation row is written here.
-- The protected admin command already signs and audits expires_at in the scope row.
SET LOCAL search_path = public;

DO $flight$
DECLARE
  change record;
  installed record;
  patched text;
  target regprocedure;
  live_grant constant text := $old$if not found or g.revoked or g.expires_at<=clock_timestamp() then raise exception 'ENRICHMENT_ACCOUNT_CLOSED';end if;$old$;
  standing_grant constant text := $new$if s.expires_at = 'infinity'::timestamptz then
  if session_user is distinct from 'otr_external_integration_call_gateway'
   or current_setting('otr.ai_cost_guard',true) is distinct from 'on'
   or g.revoked is true then raise exception 'ENRICHMENT_ACCOUNT_CLOSED';end if;
 elsif not found or g.revoked or g.expires_at<=clock_timestamp()
 then raise exception 'ENRICHMENT_ACCOUNT_CLOSED';end if;$new$;
  command_grant constant text := $old$select * into g from public.flight_activation_account_grants where scope_id=s.scope_id and account_id=(command->>'account_id')::uuid;$old$;
  dispatch_grant constant text := $old$select * into g from public.flight_activation_account_grants where scope_id=s.scope_id and account_id=r.account_id;$old$;
  standing_revision_prefix constant text := E'if s.expires_at = ''infinity''::timestamptz then\n  g.revision := 0;\n else\n  ';
  standing_revision_suffix constant text := E'\n end if;';
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('public.cp_enrichment_live_scope(uuid,uuid,uuid)',
     'd9a0d878c0aa6e3c6573d1d74a65e765be563a53d71d1cacae44b44d8c1ecfe4',
     live_grant, standing_grant),
    ('public.flight_enrichment_runtime_scope(jsonb,jsonb)',
     '3dffada9403314255b3ac950a70e145f280cf7eb3ef5c604a30127af87e91e7e',
     command_grant, standing_revision_prefix || command_grant || standing_revision_suffix),
    ('public.flight_enrichment_reserve_step(jsonb,jsonb)',
     'a6bbf08177f2192a59286ddc69d430ca09b316aeab282506d9b6421001bcfd86',
     command_grant, standing_revision_prefix || command_grant || standing_revision_suffix),
    ('public.flight_enrichment_mark_dispatch(jsonb,jsonb)',
     'e1125c71aafce649d028cc86a1c542b0b16cb892339ac190bf7a235764617ee4',
     dispatch_grant, standing_revision_prefix || dispatch_grant || standing_revision_suffix)
  ) AS replacements(signature, expected_sha256, anchor, replacement)
  LOOP
    target := to_regprocedure(change.signature);
    IF target IS NULL THEN
      RAISE EXCEPTION 'ENRICHMENT_STANDING_ROUTINE_MISSING: %', change.signature;
    END IF;
    SELECT prosrc, proowner, proacl, proconfig, pg_get_functiondef(oid) AS definition
      INTO STRICT installed FROM pg_proc WHERE oid=target;
    IF encode(sha256(convert_to(installed.definition,'UTF8')),'hex')
       IS DISTINCT FROM change.expected_sha256 THEN
      RAISE EXCEPTION 'ENRICHMENT_STANDING_PREIMAGE_DRIFT: %', change.signature;
    END IF;
    IF length(installed.prosrc) - length(replace(installed.prosrc,change.anchor,''))
       <> length(change.anchor) THEN
      RAISE EXCEPTION 'ENRICHMENT_STANDING_ANCHOR_DRIFT: %', change.signature;
    END IF;
    patched := replace(installed.prosrc,change.anchor,change.replacement);
    EXECUTE replace(installed.definition,installed.prosrc,patched);
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE oid=target AND prosrc=patched AND proowner=installed.proowner
        AND proacl IS NOT DISTINCT FROM installed.proacl
        AND proconfig IS NOT DISTINCT FROM installed.proconfig
    ) THEN
      RAISE EXCEPTION 'ENRICHMENT_STANDING_METADATA_DRIFT: %', change.signature;
    END IF;
  END LOOP;
END
$flight$;
