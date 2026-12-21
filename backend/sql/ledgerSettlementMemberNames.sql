-- Apply with the settlement backend release after the Account Private Profile contract is installed.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Preserve the existing confirmed rows and admit the full supported Profile name.
ALTER TABLE public.settlement_member_balances
  DROP CONSTRAINT settlement_member_balances_display_name_snapshot_check,
  ADD CONSTRAINT settlement_member_balances_display_name_snapshot_check
    CHECK (display_name_snapshot IS NULL OR char_length(display_name_snapshot) BETWEEN 1 AND 256);
ALTER TABLE public.settlement_adjustment_deltas
  DROP CONSTRAINT settlement_adjustment_deltas_display_name_snapshot_check,
  ADD CONSTRAINT settlement_adjustment_deltas_display_name_snapshot_check
    CHECK (char_length(display_name_snapshot) BETWEEN 1 AND 256);

-- PostgREST authenticates this Ledger service port separately from the native PG
-- gateway. Reapply the owning trip, linked actor, revocation and Dev policy checks.
CREATE FUNCTION public.ledger_settlement_name_scope_allowed(
  actor_user uuid, target_journey uuid, require_owner boolean
) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$
  SELECT EXISTS (SELECT 1 FROM public.trips WHERE id = target_journey)
    AND NOT EXISTS (
      SELECT 1 FROM public.trip_sustained_dev_policy p WHERE p.actor_account_id = actor_user
        AND (p.enabled IS DISTINCT FROM true OR p.revoked_at IS NOT NULL)
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.journey_removed_users r
      WHERE r.trip_id = target_journey AND r.user_id = actor_user
    )
    AND 1 = (
      SELECT count(*) FROM public.journey_members m JOIN auth.users u ON u.id = m.user_id
      WHERE m.trip_id = target_journey AND m.user_id = actor_user AND m.status = 'linked'
        AND (NOT require_owner OR m.role = 'owner')
        AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL
        AND (u.banned_until IS NULL OR u.banned_until <= statement_timestamp())
    )
$$;
REVOKE ALL ON FUNCTION public.ledger_settlement_name_scope_allowed(uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.ledger_settlement_member_names(
  actor_user uuid, target_journey uuid, target_members uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  result jsonb;
BEGIN
  IF actor_user IS NULL OR target_journey IS NULL OR target_members IS NULL
    OR cardinality(target_members) > 20000
    OR array_position(target_members, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'INVALID_SETTLEMENT_NAME_SCOPE' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.trips WHERE id = target_journey FOR SHARE;
  IF NOT FOUND OR NOT public.ledger_settlement_name_scope_allowed(actor_user, target_journey, false) THEN
    RAISE EXCEPTION 'TRIP_READ_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'memberId', m.id,
    'displayName', coalesce(trip_name.value, profile_name.value),
    'source', CASE WHEN trip_name.value IS NOT NULL THEN 'TRIP_MEMBER' ELSE 'ACCOUNT_PROFILE' END
  ) ORDER BY m.id), '[]'::jsonb) INTO result
  FROM public.journey_members m
  CROSS JOIN LATERAL (SELECT nullif(btrim(m.display_name, trim_chars), '') AS value) trip_name
  LEFT JOIN LATERAL (
    SELECT btrim(p.fields_json->>'displayName', trim_chars) AS value
    FROM auth.users u JOIN public.account_private_profiles p ON p.account_id = u.id
    WHERE trip_name.value IS NULL AND m.status = 'linked' AND u.id = m.user_id
      AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= statement_timestamp())
      AND NOT EXISTS (
        SELECT 1 FROM public.journey_removed_users r
        WHERE r.trip_id = target_journey AND r.user_id = u.id
      )
      AND jsonb_typeof(p.fields_json->'displayName') = 'string'
      AND char_length(btrim(p.fields_json->>'displayName', trim_chars)) BETWEEN 1 AND 256
  ) profile_name ON true
  WHERE m.trip_id = target_journey AND m.id = ANY(target_members)
    AND char_length(coalesce(trip_name.value, profile_name.value)) BETWEEN 1 AND 256;

  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.ledger_settlement_member_names(uuid,uuid,uuid[])
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ledger_settlement_member_names(uuid,uuid,uuid[])
  TO service_role;

CREATE TABLE public.settlement_member_name_evidence (
  settlement_id uuid PRIMARY KEY REFERENCES public.settlements(id),
  evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'array')
);
ALTER TABLE public.settlement_member_name_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.settlement_member_name_evidence FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.settlement_member_name_evidence TO service_role;
CREATE POLICY settlement_member_name_evidence_service_read
  ON public.settlement_member_name_evidence FOR SELECT TO service_role USING (true);
CREATE TRIGGER settlement_member_name_evidence_immutable
  BEFORE UPDATE OR DELETE ON public.settlement_member_name_evidence
  FOR EACH ROW EXECUTE FUNCTION public.ledger_reject_immutable_change();

CREATE FUNCTION public.ledger_settlement_confirmation_replay(
  command_value text, actor_user uuid, target_journey uuid,
  idempotency_key_value text, payload_hash_value text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE existing public.ledger_idempotency_keys%rowtype;
BEGIN
  IF command_value IS NULL OR command_value NOT IN (
    'FINALIZE_SETTLEMENT', 'FINALIZE_ADJUSTMENT', 'FINALIZE_CORRECTION'
  ) THEN RAISE EXCEPTION 'INVALID_SETTLEMENT_NAME_SCOPE' USING ERRCODE = '22023'; END IF;
  IF NOT public.ledger_settlement_name_scope_allowed(actor_user, target_journey, true) THEN
    RAISE EXCEPTION 'TRIP_WRITE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO existing FROM public.ledger_idempotency_keys k
  WHERE k.actor_user_id = actor_user AND k.journey_id = target_journey
    AND k.command_type = command_value AND k.idempotency_key = idempotency_key_value;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF existing.payload_hash IS DISTINCT FROM payload_hash_value THEN
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT';
  END IF;
  RETURN jsonb_set(existing.response_body, '{idempotentReplay}', 'true'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.ledger_settlement_confirmation_replay(text,uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ledger_settlement_confirmation_replay(text,uuid,uuid,text,text)
  TO service_role;

CREATE FUNCTION public.ledger_confirm_settlement_with_names(
  command_value text, actor_user uuid, target_journey uuid,
  parameters_value jsonb, member_names_value jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  target_root uuid := (parameters_value->>'target_root')::uuid;
  idempotency_key_value text := parameters_value->>'idempotency_key_value';
  payload_hash_value text := parameters_value->>'payload_hash_value';
  balances_value jsonb := coalesce(parameters_value->'balances_value', parameters_value->'deltas_value');
  inputs_value jsonb := parameters_value->'inputs_value';
  required_members uuid[];
  current_names jsonb;
  result jsonb;
BEGIN
  IF command_value NOT IN ('FINALIZE_SETTLEMENT', 'FINALIZE_ADJUSTMENT', 'FINALIZE_CORRECTION')
    OR command_value IS NULL OR idempotency_key_value IS NULL OR payload_hash_value IS NULL
    OR (command_value <> 'FINALIZE_SETTLEMENT' AND target_root IS NULL) THEN
    RAISE EXCEPTION 'INVALID_SETTLEMENT_NAME_SCOPE' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(coalesce(target_root,target_journey)::text, 0));

  SELECT array_agg(member_id ORDER BY member_id) INTO required_members
  FROM (
    SELECT (balance->>'memberId')::uuid AS member_id FROM jsonb_array_elements(balances_value) balance
    UNION SELECT (item#>>'{payer,memberId}')::uuid FROM jsonb_array_elements(inputs_value) item
    UNION SELECT (split#>>'{member,memberId}')::uuid
      FROM jsonb_array_elements(inputs_value) item CROSS JOIN LATERAL jsonb_array_elements(item->'splits') split
  ) members;
  required_members := coalesce(required_members, '{}'::uuid[]);

  -- Serialize name eligibility with the owning Person rows and existing Profile values.
  PERFORM 1 FROM public.trips WHERE id = target_journey FOR SHARE;
  PERFORM 1 FROM public.trip_sustained_dev_policy WHERE actor_account_id = actor_user FOR SHARE;
  PERFORM 1 FROM public.journey_members m WHERE m.trip_id = target_journey ORDER BY m.id FOR UPDATE;
  PERFORM 1 FROM auth.users u JOIN public.journey_members m ON m.user_id = u.id
  WHERE m.trip_id = target_journey AND (m.id = ANY(required_members) OR m.user_id = actor_user)
  ORDER BY u.id FOR SHARE OF u;
  PERFORM 1 FROM public.account_private_profiles p JOIN public.journey_members m ON m.user_id = p.account_id
  WHERE m.trip_id = target_journey AND m.id = ANY(required_members)
  ORDER BY p.account_id FOR SHARE OF p;

  result := public.ledger_settlement_confirmation_replay(
    command_value, actor_user, target_journey, idempotency_key_value, payload_hash_value
  );
  IF result IS NOT NULL THEN RETURN result; END IF;

  current_names := public.ledger_settlement_member_names(actor_user, target_journey, required_members);
  IF current_names IS DISTINCT FROM member_names_value THEN RAISE EXCEPTION 'SETTLEMENT_INPUT_STALE'; END IF;
  IF jsonb_array_length(current_names) <> cardinality(required_members)
    OR EXISTS (
      SELECT 1 FROM (
        SELECT balance AS member FROM jsonb_array_elements(balances_value) balance
        UNION ALL SELECT item->'payer' FROM jsonb_array_elements(inputs_value) item
        UNION ALL SELECT split->'member'
          FROM jsonb_array_elements(inputs_value) item CROSS JOIN LATERAL jsonb_array_elements(item->'splits') split
      ) snapshots
      WHERE NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(current_names) name
        WHERE name->>'memberId' = snapshots.member->>'memberId'
          AND name->>'displayName' = snapshots.member->>'displayNameSnapshot'
      )
    ) THEN RAISE EXCEPTION 'MISSING_MEMBER_NAME'; END IF;

  CASE command_value
    WHEN 'FINALIZE_SETTLEMENT' THEN
      result := public.ledger_finalize_settlement_7_1(
        actor_user, target_journey, (parameters_value->>'through_timestamp_value')::timestamptz,
        parameters_value->>'input_digest_value', parameters_value->'expected_source_value',
        inputs_value, balances_value, parameters_value->'transfers_value',
        idempotency_key_value, payload_hash_value
      );
    WHEN 'FINALIZE_ADJUSTMENT' THEN
      result := public.ledger_finalize_adjustment_7_2b(
        actor_user, target_journey, target_root, (parameters_value->>'expected_head')::uuid,
        parameters_value->>'input_digest_value', parameters_value->>'computed_input_digest_value',
        parameters_value->>'prior_input_digest_value', parameters_value->'expected_source_value',
        inputs_value, balances_value, parameters_value->'transfers_value', parameters_value->'changed_expenses_value',
        parameters_value->>'reason_value', (parameters_value->>'allow_zero_transfer')::boolean,
        (parameters_value->>'blocked_value')::boolean, idempotency_key_value, payload_hash_value
      );
    WHEN 'FINALIZE_CORRECTION' THEN
      result := public.ledger_finalize_correction_4a(
        actor_user, target_journey, target_root, (parameters_value->>'source_expense')::uuid,
        parameters_value->'successor_response', (parameters_value->>'expected_head')::uuid,
        parameters_value->>'input_digest_value', parameters_value->>'computed_input_digest_value',
        parameters_value->>'prior_input_digest_value', parameters_value->'expected_source_value',
        inputs_value, balances_value, parameters_value->'transfers_value', parameters_value->'changed_expenses_value',
        parameters_value->>'reason_value', (parameters_value->>'allow_zero_transfer')::boolean,
        (parameters_value->>'blocked_value')::boolean, idempotency_key_value, payload_hash_value
      );
  END CASE;
  IF (result->>'idempotentReplay')::boolean IS FALSE THEN
    INSERT INTO public.settlement_member_name_evidence (settlement_id, evidence)
    VALUES (
      (result->>'settlementId')::uuid,
      (SELECT coalesce(jsonb_agg(name - 'displayName' ORDER BY name->>'memberId'), '[]'::jsonb)
       FROM jsonb_array_elements(current_names) name)
    );
  END IF;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.ledger_confirm_settlement_with_names(text,uuid,uuid,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ledger_confirm_settlement_with_names(text,uuid,uuid,jsonb,jsonb)
  TO service_role;

COMMIT;
