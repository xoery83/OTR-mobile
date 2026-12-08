CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE TABLE public.ledger_review_findings(
  id uuid PRIMARY KEY, journey_id uuid NOT NULL, expense_id uuid, settlement_id uuid,
  revision bigint NOT NULL DEFAULT 2, entity_revision bigint NOT NULL DEFAULT 2,
  layer text DEFAULT 'HEURISTIC', finding_type text, severity text, confidence numeric,
  evidence_codes text[], status text DEFAULT 'OPEN', ruleset_version text DEFAULT 'ledger-review-v2',
  rule_id text DEFAULT 'SYNTHETIC', rule_version integer DEFAULT 2,
  rule_category text, rule_input_fingerprint text, comparison_fingerprint text, observation_context jsonb,
  lifecycle text DEFAULT 'ACTIVE', observation_generation integer, origin text DEFAULT 'SYSTEM',
  superseded_at timestamptz, superseded_by_finding_id uuid, resolved_at timestamptz, resolution_reason text,
  author_user_id uuid, author_member_id uuid, target_type text, target_member_id uuid,
  personal_payment_id uuid, target_source_revision bigint, human_note text, origin_operation_id uuid
);
CREATE TABLE public.journey_members(
  id uuid PRIMARY KEY, trip_id uuid NOT NULL, user_id uuid NOT NULL, status text NOT NULL, role text NOT NULL
);
CREATE TABLE public.expenses(
  id uuid PRIMARY KEY, journey_id uuid NOT NULL, revision bigint NOT NULL, title text,
  creator_member_id uuid, payer_member_id uuid
);
CREATE TABLE public.expense_splits(
  expense_id uuid, member_id uuid, original_amount_minor bigint, settlement_amount_minor bigint
);
CREATE TABLE public.personal_settlement_payment_records(
  id uuid PRIMARY KEY, journey_id uuid NOT NULL, revision bigint NOT NULL, deleted_at timestamptz, direction text
);
CREATE TABLE public.settlements(
  id uuid PRIMARY KEY, journey_id uuid NOT NULL, revision bigint NOT NULL
);
CREATE TABLE public.ledger_review_finding_actions(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), finding_id uuid, journey_id uuid, action text,
  actor_user_id uuid, actor_member_id uuid, actor_role text, reason text,
  finding_revision bigint, entity_revision bigint, ruleset_version text, operation_id text,
  created_at timestamptz DEFAULT '2026-12-08T00:00:00Z', UNIQUE(actor_user_id, operation_id)
);
CREATE TABLE public.ledger_review_decisions(
  finding_id uuid, user_id uuid, decision text, revision bigint, last_action_id uuid,
  acted_at timestamptz, updated_at timestamptz DEFAULT '2026-12-08T00:00:00Z',
  PRIMARY KEY(finding_id,user_id)
);
CREATE FUNCTION public.ledger_review_user_eligible(p_finding uuid, p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM public.ledger_review_findings f JOIN public.journey_members m
    ON m.trip_id=f.journey_id WHERE f.id=p_finding AND m.user_id=p_actor AND m.status='linked');
$$;
INSERT INTO public.ledger_review_findings (id,journey_id,expense_id)
VALUES ('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000005');
INSERT INTO public.journey_members VALUES
('10000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000002',
 '10000000-0000-4000-8000-000000000001','linked','owner');
INSERT INTO public.expenses VALUES
('10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000002',2,'Synthetic',
 '10000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000008');
INSERT INTO public.personal_settlement_payment_records VALUES
('10000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000002',2,null,'PAID');
INSERT INTO public.settlements VALUES
('10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000002',2);
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO service_role;
