-- Dormant candidate for isolated review. Never deletes accounts or shared Trip data.
BEGIN;

CREATE TABLE public.otr_account_deletion_requests (
  request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid,
  received_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL CHECK (due_at > received_at),
  processing_at timestamptz CHECK (processing_at >= received_at),
  erasure_verified_at timestamptz CHECK (erasure_verified_at IS NULL OR (processing_at IS NOT NULL AND erasure_verified_at >= processing_at)),
  notice_sent_at timestamptz CHECK (notice_sent_at IS NULL OR (erasure_verified_at IS NOT NULL AND notice_sent_at >= erasure_verified_at)),
  completed_at timestamptz,
  CHECK (
    (completed_at IS NULL AND account_id IS NOT NULL)
    OR (completed_at IS NOT NULL AND account_id IS NULL AND notice_sent_at IS NOT NULL AND completed_at >= notice_sent_at)
  )
);
ALTER TABLE public.otr_account_deletion_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.otr_account_deletion_requests FROM PUBLIC, anon, authenticated, service_role;
CREATE UNIQUE INDEX otr_account_deletion_one_open
  ON public.otr_account_deletion_requests (account_id) WHERE completed_at IS NULL;

-- The Shared DEV rehearsal admits one disposable Account. Keep the gate
-- inside the function because the same authenticated role can reach PostgREST.
CREATE TABLE public.otr_account_deletion_rehearsal (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  account_id uuid NOT NULL
);
ALTER TABLE public.otr_account_deletion_rehearsal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.otr_account_deletion_rehearsal FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.otr_account_deletion_request(p_submit boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  actor uuid := auth.uid();
  session_claim text := auth.jwt()->>'session_id';
  verified_at timestamptz;
  checked_at timestamptz := statement_timestamp();
  verified_email boolean;
  email_only_otp boolean;
  receipt public.otr_account_deletion_requests%ROWTYPE;
BEGIN
  IF actor IS NULL OR p_submit IS NULL OR (auth.jwt()->>'role') IS DISTINCT FROM 'authenticated'
    OR auth.jwt()->>'client_id' IS NOT NULL
    OR NOT COALESCE(pg_input_is_valid(session_claim, 'uuid'), false) THEN
    RAISE EXCEPTION USING ERRCODE = 'PT403', MESSAGE = 'ACCOUNT_DELETION_NORMAL_SESSION_REQUIRED';
  END IF;

  -- Lock admission so a rollback that clears the row waits for active receipts.
  PERFORM 1 FROM public.otr_account_deletion_rehearsal WHERE account_id = actor FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'PT403', MESSAGE = 'ACCOUNT_DELETION_REHEARSAL_CLOSED';
  END IF;

  SELECT s.created_at,
    (nullif(btrim(u.email), '') IS NOT NULL AND u.email_confirmed_at IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM auth.identities i WHERE i.user_id = actor
          AND (i.provider = 'email' OR (
            i.provider IN ('apple', 'google') AND NOT EXISTS (
              SELECT 1 FROM auth.identities e WHERE e.user_id = actor AND e.provider = 'email'
            )
          ))
        GROUP BY i.provider
        HAVING count(*) = 1 AND bool_and(
          coalesce(lower(i.identity_data->>'email') = lower(u.email)
            AND i.identity_data->'email_verified' = 'true'::jsonb, false)
        )
      )),
    (nullif(btrim(u.phone), '') IS NULL AND u.phone_confirmed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = actor AND i.provider = 'phone')
      AND EXISTS (
        SELECT 1 FROM auth.mfa_amr_claims a WHERE a.session_id = s.id
          AND a.authentication_method = 'otp' AND a.created_at >= checked_at - interval '5 minutes'
          AND a.created_at <= checked_at
      ))
  INTO verified_at, verified_email, email_only_otp
  FROM auth.sessions AS s
  JOIN auth.users AS u ON u.id = s.user_id
  WHERE s.id = session_claim::uuid AND s.user_id = actor
    AND s.oauth_client_id IS NULL
    AND (s.not_after IS NULL OR s.not_after > checked_at)
    AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= checked_at)
  FOR SHARE OF s, u;
  IF NOT FOUND OR verified_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'PT403', MESSAGE = 'ACCOUNT_DELETION_NORMAL_SESSION_REQUIRED';
  END IF;

  SELECT * INTO receipt FROM public.otr_account_deletion_requests
  WHERE account_id = actor AND completed_at IS NULL;
  IF NOT FOUND AND p_submit THEN
    IF NOT verified_email THEN
      RAISE EXCEPTION USING ERRCODE = 'PT403', MESSAGE = 'ACCOUNT_DELETION_VERIFIED_EMAIL_REQUIRED';
    END IF;
    IF NOT email_only_otp OR verified_at < checked_at - interval '5 minutes' OR verified_at > checked_at THEN
      RAISE EXCEPTION USING ERRCODE = 'PT403', MESSAGE = 'ACCOUNT_DELETION_FRESH_SIGN_IN_REQUIRED';
    END IF;
    -- A repeat observes the existing request without extending its due date.
    INSERT INTO public.otr_account_deletion_requests (account_id, received_at, due_at)
    VALUES (actor, checked_at, checked_at + interval '7 days')
    ON CONFLICT (account_id) WHERE completed_at IS NULL DO NOTHING;
    SELECT * INTO STRICT receipt FROM public.otr_account_deletion_requests
    WHERE account_id = actor AND completed_at IS NULL;
  END IF;

  IF receipt.request_id IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'accountId', actor, 'requestId', receipt.request_id,
    'status', CASE WHEN receipt.processing_at IS NULL THEN 'RECEIVED' ELSE 'PROCESSING' END,
    'receivedAt', receipt.received_at, 'dueAt', receipt.due_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.otr_account_deletion_request(boolean)
  FROM PUBLIC, anon, authenticated, service_role;
-- This prepared packet is dormant. A separately reviewed Backend integration
-- must verify its wire/session contract before any EXECUTE grant is installed.
COMMIT;
