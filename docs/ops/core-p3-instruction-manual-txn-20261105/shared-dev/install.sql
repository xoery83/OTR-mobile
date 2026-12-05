-- Shared DEV forward candidate. Install the reviewed Backend image before
-- advertising the commands. The existing P2 full profile and P3 scope must agree.
BEGIN;
SET LOCAL search_path = pg_catalog;

DO $patch$
DECLARE
  row_guard text := pg_get_functiondef('public.trip_core_guard_write()'::regprocedure);
  capabilities text := pg_get_functiondef('public.trip_sustained_core_capabilities(uuid,uuid)'::regprocedure);
  row_anchor constant text := ' if current_setting(''otr.core.command'',true)=''SET_FLIGHT_JOURNEY'' then';
  caps_anchor constant text := '|| ARRAY[''CREATE_DOCUMENT_METADATA'',''RECONCILE_ITEM_DOCUMENTS'']::text[]';
BEGIN
  IF md5(row_guard) <> '77d427b25372cec7fa72522d71d85e90'
     OR md5(capabilities) <> '706f5b1fe96e5a4d13da2a4a3ed3bcc3'
     OR strpos(row_guard,row_anchor) = 0 OR strpos(capabilities,caps_anchor) = 0
  THEN RAISE EXCEPTION 'P3_INSTRUCTION_PREIMAGE_MISMATCH'; END IF;
END
$patch$;

CREATE FUNCTION public.trip_core_p3_instruction_row_allowed(relation_name text, action text, new_row jsonb, old_row jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $guard$
#variable_conflict use_variable
DECLARE
  actor uuid := nullif(current_setting('otr.core.actor',true),'')::uuid;
  trip uuid := nullif(current_setting('otr.core.trip',true),'')::uuid;
  item_id uuid := nullif(current_setting('otr.core.target_item',true),'')::uuid;
  entry_id uuid := nullif(current_setting('otr.core.instruction_entry',true),'')::uuid;
  predecessor_id uuid := nullif(current_setting('otr.core.instruction_predecessor',true),'')::uuid;
  operation_id uuid := nullif(current_setting('otr.core.operation',true),'')::uuid;
  section text := current_setting('otr.core.instruction_section',true);
  command_name text := current_setting('otr.core.command',true);
  parent public.itinerary_events%ROWTYPE;
  predecessor public.trip_instruction_entries%ROWTYPE;
  entry public.trip_instruction_entries%ROWTYPE;
  intent jsonb;
BEGIN
  IF session_user <> 'otr_trip_core_v2_gateway' OR current_user <> 'otr_trip_core_v2_writer'
    OR actor IS NULL OR trip IS NULL OR item_id IS NULL OR entry_id IS NULL OR operation_id IS NULL
    OR command_name IS NULL OR command_name NOT IN ('APPEND_INSTRUCTION','CORRECT_INSTRUCTION')
    OR section IS NULL OR section NOT IN ('ARRIVAL','DEPARTURE')
    OR (command_name = 'APPEND_INSTRUCTION') IS DISTINCT FROM (predecessor_id IS NULL)
    OR predecessor_id = entry_id
    OR current_setting('otr.core.admission',true) IS DISTINCT FROM 'MANUAL'
    OR current_setting('otr.core.family',true) IS DISTINCT FROM 'P3'
    OR new_row->>'trip_id' IS DISTINCT FROM trip::text
    OR public.trip_core_actor_has_trip(actor,trip) IS NOT TRUE
    OR public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P3') IS NOT TRUE
    OR public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P2') IS NOT TRUE
  THEN RETURN false; END IF;

  SELECT * INTO parent FROM public.itinerary_events e
  WHERE (e.trip_id,e.id,e.owner_account_id) = (trip,item_id,actor)
    AND e.business_contract_version = 2 AND e.experience_family = 'P3'
    AND e.hidden_at IS NULL AND e.status NOT IN ('cancelled','skipped');
  IF NOT FOUND THEN RETURN false; END IF;

  IF predecessor_id IS NOT NULL THEN
    SELECT * INTO predecessor FROM public.trip_instruction_entries e
    WHERE (e.trip_id,e.id,e.event_id,e.owner_account_id,e.section) = (trip,predecessor_id,item_id,actor,section)
      AND e.source_representation_id IS NULL AND e.hidden_at IS NULL
      AND e.field_state->'trip_instruction_entries.body' @> '{"origin":"MANUAL","protected":true}'::jsonb;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;

  IF relation_name = 'itinerary_events' AND action = 'UPDATE' THEN
    RETURN new_row->>'id' = item_id::text
      AND new_row - ARRAY['semantic_revision','updated_at'] = old_row - ARRAY['semantic_revision','updated_at']
      AND (new_row->>'semantic_revision')::bigint = (old_row->>'semantic_revision')::bigint + 1;
  END IF;

  IF relation_name = 'trip_instruction_entries' AND action = 'INSERT' THEN
    IF EXISTS (
      SELECT 1 FROM public.trip_instruction_entries other
      WHERE other.trip_id = trip AND
        ((predecessor_id IS NULL AND other.event_id = item_id AND other.section = section AND other.hidden_at IS NULL)
        OR other.supersedes_id = predecessor_id)
    ) THEN RETURN false; END IF;
    RETURN new_row->>'id' = entry_id::text AND new_row->>'event_id' = item_id::text
      AND new_row->>'owner_account_id' = actor::text AND new_row->>'section' = section
      AND new_row->>'revision' = '1' AND new_row->>'hidden_at' IS NULL
      AND new_row->>'supersedes_id' IS NOT DISTINCT FROM predecessor_id::text
      AND new_row->>'source_representation_id' IS NULL
      AND new_row->>'visibility' = coalesce(predecessor.visibility,parent.visibility)
      AND new_row->>'sensitivity' = coalesce(predecessor.sensitivity,'NORMAL')
      AND new_row->'field_state'->'trip_instruction_entries.body' @> '{"origin":"MANUAL","protected":true}'::jsonb;
  END IF;

  IF relation_name = 'trip_instruction_visibility_people' AND action = 'INSERT'
    AND new_row->>'instruction_id' = entry_id::text
  THEN
    IF coalesce(predecessor.visibility,parent.visibility) <> 'SELECTED_PERSONS' THEN RETURN false; END IF;
    RETURN CASE WHEN predecessor_id IS NULL THEN EXISTS (
      SELECT 1 FROM public.trip_item_visibility_people p
      WHERE (p.trip_id,p.item_id,p.person_id) = (trip,item_id,(new_row->>'person_id')::uuid)
    ) ELSE EXISTS (
      SELECT 1 FROM public.trip_instruction_visibility_people p
      WHERE (p.trip_id,p.instruction_id,p.person_id) = (trip,predecessor_id,(new_row->>'person_id')::uuid)
    ) END;
  END IF;

  IF relation_name = 'trip_core_command_receipts' AND action = 'INSERT' THEN
    intent := (new_row->>'canonical_intent_text')::jsonb;
    IF new_row->>'actor_account_id' IS DISTINCT FROM actor::text
      OR new_row->>'operation_id' IS DISTINCT FROM operation_id::text
      OR new_row->'body'->>'command' IS DISTINCT FROM command_name
      OR intent->>'operationId' IS DISTINCT FROM operation_id::text
      OR intent->>'tripId' IS DISTINCT FROM trip::text
      OR intent->>'command' IS DISTINCT FROM command_name
      OR intent->'admission'->>'mode' IS DISTINCT FROM 'MANUAL'
      OR intent->'target'->>'kind' IS DISTINCT FROM 'INSTRUCTION'
      OR intent->'target'->>'id' IS DISTINCT FROM coalesce(predecessor_id,entry_id)::text
      OR (predecessor_id IS NOT NULL AND intent->'payload'->>'newEntryId' IS DISTINCT FROM entry_id::text)
      OR (predecessor_id IS NULL AND (intent->'payload'->>'itemId' IS DISTINCT FROM item_id::text
        OR intent->'payload'->>'section' IS DISTINCT FROM section))
    THEN RETURN false; END IF;
    IF new_row->>'outcome' IN ('CONFLICT','REJECTED') THEN RETURN true; END IF;
    IF new_row->>'outcome' IS DISTINCT FROM 'APPLIED' THEN RETURN false; END IF;

    SELECT * INTO entry FROM public.trip_instruction_entries e
    WHERE (e.trip_id,e.id,e.event_id,e.owner_account_id,e.section) = (trip,entry_id,item_id,actor,section);
    RETURN FOUND AND entry.revision = 1
      AND entry.supersedes_id IS NOT DISTINCT FROM predecessor_id
      AND entry.body = intent->'payload'->>'body'
      AND entry.sensitivity = intent->'payload'->>'sensitivity'
      AND entry.visibility = intent->'payload'->'acl'->>'visibility'
      AND intent->'baseVector' @> jsonb_build_array(jsonb_build_object(
        'kind','ITEM','id',item_id,'revision',parent.semantic_revision - 1))
      AND coalesce((
        SELECT jsonb_agg(p.person_id ORDER BY p.person_id) FROM public.trip_instruction_visibility_people p
        WHERE (p.trip_id,p.instruction_id) = (trip,entry_id)
      ),'[]'::jsonb) <@ (intent->'payload'->'acl'->'people')
      AND coalesce((
        SELECT jsonb_agg(p.person_id ORDER BY p.person_id) FROM public.trip_instruction_visibility_people p
        WHERE (p.trip_id,p.instruction_id) = (trip,entry_id)
      ),'[]'::jsonb) @> (intent->'payload'->'acl'->'people');
  END IF;

  RETURN false;
END
$guard$;

REVOKE ALL ON FUNCTION public.trip_core_p3_instruction_row_allowed(text,text,jsonb,jsonb) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trip_core_p3_instruction_row_allowed(text,text,jsonb,jsonb) TO otr_trip_core_v2_writer;

DO $patch$
DECLARE
  row_guard text := pg_get_functiondef('public.trip_core_guard_write()'::regprocedure);
  capabilities text := pg_get_functiondef('public.trip_sustained_core_capabilities(uuid,uuid)'::regprocedure);
  row_anchor constant text := ' if current_setting(''otr.core.command'',true)=''SET_FLIGHT_JOURNEY'' then';
  caps_anchor constant text := '|| ARRAY[''CREATE_DOCUMENT_METADATA'',''RECONCILE_ITEM_DOCUMENTS'']::text[]';
  row_branch constant text := $branch$ if current_setting('otr.core.command',true) in ('APPEND_INSTRUCTION','CORRECT_INSTRUCTION') then
  if public.trip_core_p3_instruction_row_allowed(tg_table_name,tg_op,new_json,old_json) is not true
  then raise exception 'CORE_V2_CAPABILITY_CLOSED' using errcode='42501';end if;
  return new;
 end if;
$branch$;
  caps_extension constant text := $branch$ || CASE WHEN public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE_P3')
  THEN ARRAY['APPEND_INSTRUCTION','CORRECT_INSTRUCTION']::text[] ELSE ARRAY[]::text[] END$branch$;
BEGIN
  EXECUTE replace(row_guard,row_anchor,row_branch || row_anchor);
  EXECUTE replace(capabilities,caps_anchor,caps_extension || ' ' || caps_anchor);
END
$patch$;
COMMIT;
