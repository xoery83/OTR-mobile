import { tripInvitationReviewsMigration } from "./migrations/tripInvitationReviews";
import { tripCoreDocumentDependencyMigration } from "./migrations/tripCoreDocumentDependency";
import { tripPersonManagementMigration } from "./migrations/tripPersonManagement";
import { tripInvitationCacheMigration, tripInvitationManagementCacheMigration } from "./migrations/tripInvitationCache";
import { coreFlightJourneyMigration } from "./migrations/coreFlightJourney";
import { manualFormDocumentsMigration } from "./migrations/manualFormDocuments";
import { tripCoreTransportIdentityMigration } from "./migrations/tripCoreTransportIdentity";
import { privateAccountProfileMigration, privateAccountProfileOperationMigration } from "./privateAccountProfileMigration";
import { captureV3PhotoDecisionsMigration } from "./migrations/captureV3PhotoDecisions";
import { tripCoreLocalDocumentMigration } from "./migrations/tripCoreLocalDocument";
import { captureFilePngPhotoDecisionsDefinition } from "./migrations/captureFilePngPhotoDecisions";
import { serverParentMetadataConfirmationsSql } from "./migrations/serverParentMetadataConfirmations.candidate";
import { capturePhotoImportDecisionsDefinition } from "./migrations/capturePhotoImportDecisions";
import { tripPersonCloudCreateMigration } from "./tripPersonCloudCreateMigration";
import { captureMixedInputsMigration } from "./migrations/captureMixedInputs";
import { tripMetadataConfirmationsMigration } from "./migrations/tripMetadataConfirmations";
import { localTripDestinationsMigration } from "./migrations/localTripDestinations";
import { localCoreAuthorityMigration } from "./migrations/localCoreAuthority";
import { personalTripCoverPreferencesMigration } from "./migrations/personalTripCoverPreferences";
import { requiredDateDecisionsMigration } from "./migrations/requiredDateDecisions";
import { localTripLedgerMigration } from "./migrations/localTripLedger";
import { captureProcessingMigration } from "./migrations/captureProcessing";
import { captureLocalInterpretationMigration } from "./migrations/captureLocalInterpretation";
import { captureCameraInputsMigration } from "./migrations/captureCameraInputs";
import { capturePdfSourceHandoffMigration } from "./migrations/capturePdfSourceHandoff";
import { coreOrdinaryOrderMigration } from "./migrations/coreOrdinaryOrder";
import { captureFlightNativeMigration } from "./migrations/captureFlightNative";
import { tripCoreV2Migration } from "./migrations/tripCoreV2";
import { tripSourcePublicationMembershipMigration } from "./migrations/tripSourcePublicationMembership";
import { captureBatchAssessmentObservationsMigration } from "./migrations/captureBatchAssessmentObservations";
import { captureSubmissionsMigration } from "./migrations/captureSubmissions";
import { intelligenceContinuationsMigration } from "./migrations/intelligenceContinuations";
import { tripImportAdmissionMigration } from "./migrations/tripImportAdmission";
import { tripDayReadModelMigration } from "./migrations/tripDayReadModel";
import { localCaptureInboxMigration } from "./migrations/localCaptureInbox";

import { localTripContainersMigration } from "./migrations/localTripContainers";
import { tripCreateAcceptanceMigration } from "./migrations/tripCreateAcceptance";
import { tripCoverChoiceMigration } from "./migrations/tripCoverChoice";
import { tripDiscoverySnapshotMigration } from "./migrations/tripDiscoverySnapshot";
import { tripLocalPhotosMigration } from "./migrations/tripLocalPhotos";
import { updatesInboxMigration } from "./migrations/updatesInbox";

export type Migration = {
  id: number;
  name: string;
  sql: string;
};

export const migrations: Migration[] = [
  {
    id: 1,
    name: "foundation_sync_tables",
    sql: `
      CREATE TABLE IF NOT EXISTS sync_operations (
        id TEXT PRIMARY KEY NOT NULL,
        trip_id TEXT,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation_type TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        base_version INTEGER,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT,
        last_error_code TEXT,
        last_error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    id: 2,
    name: "expense_create_vertical_slice",
    sql: `
      CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY NOT NULL,
        server_id TEXT,
        trip_id TEXT NOT NULL,
        title TEXT NOT NULL,
        amount_minor INTEGER NOT NULL,
        currency_code TEXT NOT NULL,
        paid_by_member_id TEXT,
        occurred_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        sync_status TEXT NOT NULL,
        sync_version INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS expenses_trip_id_created_at
        ON expenses (trip_id, created_at DESC);
    `,
  },
  {
    id: 3,
    name: "itinerary_create_vertical_slice",
    sql: `
      CREATE TABLE IF NOT EXISTS itinerary_items (
        id TEXT PRIMARY KEY NOT NULL,
        server_id TEXT,
        trip_id TEXT NOT NULL,
        title TEXT NOT NULL,
        scheduled_date TEXT NOT NULL,
        start_time TEXT,
        location TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        sync_status TEXT NOT NULL,
        sync_version INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS itinerary_items_trip_id_scheduled_date
        ON itinerary_items (trip_id, scheduled_date ASC, created_at ASC);
    `,
  },
  {
    id: 4,
    name: "repair_itinerary_create_vertical_slice",
    sql: `
      CREATE TABLE IF NOT EXISTS itinerary_items (
        id TEXT PRIMARY KEY NOT NULL,
        server_id TEXT,
        trip_id TEXT NOT NULL,
        title TEXT NOT NULL,
        scheduled_date TEXT NOT NULL,
        start_time TEXT,
        location TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        sync_status TEXT NOT NULL,
        sync_version INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS itinerary_items_trip_id_scheduled_date
        ON itinerary_items (trip_id, scheduled_date ASC, created_at ASC);
    `,
  },
  {
    id: 5,
    name: "ledger_2_local_aggregate_foundation",
    sql: `
      CREATE TABLE IF NOT EXISTS ledger_journeys (
        journey_id TEXT PRIMARY KEY NOT NULL,
        settlement_currency TEXT NOT NULL,
        settlement_scale INTEGER NOT NULL,
        valuation_policy TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ledger_members (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT,
        status TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (journey_id, id)
      );

      CREATE TABLE IF NOT EXISTS ledger_households (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        name TEXT NOT NULL,
        display_order INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE (journey_id, name)
      );

      CREATE TABLE IF NOT EXISTS ledger_household_members (
        household_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        journey_id TEXT NOT NULL,
        share_units INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (household_id, member_id)
      );

      CREATE TABLE IF NOT EXISTS ledger_expenses (
        id TEXT PRIMARY KEY NOT NULL,
        server_id TEXT,
        journey_id TEXT NOT NULL,
        creator_member_id TEXT,
        payer_member_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        category TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        original_amount_minor INTEGER NOT NULL,
        original_currency TEXT NOT NULL,
        original_scale INTEGER NOT NULL,
        business_status TEXT NOT NULL,
        revision INTEGER NOT NULL,
        server_revision INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT,
        sync_status TEXT NOT NULL,
        last_synced_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS ledger_expenses_journey_occurred
        ON ledger_expenses (journey_id, occurred_at DESC, id);
      CREATE INDEX IF NOT EXISTS ledger_expenses_journey_sync
        ON ledger_expenses (journey_id, sync_status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS ledger_expense_participants (
        expense_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        display_name_snapshot TEXT NOT NULL,
        household_id_snapshot TEXT,
        display_order INTEGER NOT NULL,
        PRIMARY KEY (expense_id, member_id)
      );

      CREATE TABLE IF NOT EXISTS ledger_expense_splits (
        expense_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        split_method TEXT NOT NULL,
        original_amount_minor INTEGER NOT NULL,
        settlement_amount_minor INTEGER,
        weight_units INTEGER,
        percentage_units INTEGER,
        rounding_adjustment_minor INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (expense_id, member_id)
      );

      CREATE TABLE IF NOT EXISTS ledger_valuation_snapshots (
        id TEXT PRIMARY KEY NOT NULL,
        expense_id TEXT NOT NULL,
        expense_revision INTEGER NOT NULL,
        policy TEXT NOT NULL,
        original_amount_minor INTEGER NOT NULL,
        original_currency TEXT NOT NULL,
        original_scale INTEGER NOT NULL,
        settlement_amount_minor INTEGER NOT NULL,
        settlement_currency TEXT NOT NULL,
        settlement_scale INTEGER NOT NULL,
        rate_snapshot_id TEXT,
        payment_record_id TEXT,
        reason TEXT,
        is_active INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS ledger_valuation_one_active_per_expense
        ON ledger_valuation_snapshots (expense_id) WHERE is_active = 1;

      CREATE TABLE IF NOT EXISTS ledger_payment_records (
        id TEXT PRIMARY KEY NOT NULL,
        expense_id TEXT NOT NULL,
        instrument_label TEXT,
        authorization_amount_minor INTEGER,
        authorization_currency TEXT,
        authorization_scale INTEGER,
        posted_amount_minor INTEGER,
        posted_currency TEXT,
        posted_scale INTEGER,
        posted_at TEXT,
        fee_amount_minor INTEGER,
        fee_currency TEXT,
        fee_scale INTEGER,
        supersedes_payment_record_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ledger_expense_audit_events (
        id TEXT PRIMARY KEY NOT NULL,
        expense_id TEXT NOT NULL,
        expense_revision INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        reason TEXT,
        after_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (expense_id, expense_revision, event_type)
      );

      CREATE TABLE IF NOT EXISTS ledger_correction_requests (
        id TEXT PRIMARY KEY NOT NULL,
        expense_id TEXT NOT NULL,
        base_revision INTEGER NOT NULL,
        proposed_aggregate_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        requested_by_member_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ledger_sync_cursors (
        journey_id TEXT PRIMARY KEY NOT NULL,
        cursor TEXT,
        server_time TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    id: 6,
    name: "ledger_2_stage_3_read_cache",
    sql: `
      CREATE TABLE IF NOT EXISTS ledger_my_journey_summaries (
        journey_id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        reporting_currency TEXT NOT NULL,
        currency TEXT NOT NULL,
        paid_minor INTEGER NOT NULL,
        owed_minor INTEGER NOT NULL,
        receivable_minor INTEGER NOT NULL,
        net_minor INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ledger_deferred_server_changes (
        journey_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (journey_id, entity_type, entity_id, revision)
      );
    `,
  },
  {
    id: 7,
    name: "ledger_2_stage_4b_audit_cache",
    sql: `
      ALTER TABLE ledger_expense_audit_events ADD COLUMN server_id TEXT;
      ALTER TABLE ledger_expense_audit_events ADD COLUMN actor_user_id TEXT;
      ALTER TABLE ledger_expense_audit_events ADD COLUMN actor_member_id TEXT;
      ALTER TABLE ledger_expense_audit_events ADD COLUMN changed_groups_json TEXT;
      CREATE INDEX IF NOT EXISTS ledger_expense_audit_events_expense_revision
        ON ledger_expense_audit_events (expense_id, expense_revision DESC, created_at DESC);
    `,
  },
  {
    id: 8,
    name: "ledger_2_stage_4c_conflicts_and_corrections",
    sql: `
      CREATE TABLE ledger_expense_audit_events_v8 (
        id TEXT PRIMARY KEY NOT NULL,
        expense_id TEXT NOT NULL,
        expense_revision INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        reason TEXT,
        after_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        server_id TEXT,
        actor_user_id TEXT,
        actor_member_id TEXT,
        changed_groups_json TEXT
      );
      INSERT INTO ledger_expense_audit_events_v8
      SELECT id, expense_id, expense_revision, event_type, reason, after_json,
        created_at, server_id, actor_user_id, actor_member_id, changed_groups_json
      FROM ledger_expense_audit_events;
      DROP TABLE ledger_expense_audit_events;
      ALTER TABLE ledger_expense_audit_events_v8 RENAME TO ledger_expense_audit_events;
      CREATE INDEX ledger_expense_audit_events_expense_revision
        ON ledger_expense_audit_events (expense_id, expense_revision DESC, created_at DESC);

      CREATE TABLE ledger_expense_conflicts (
        conflict_id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        expense_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        base_revision INTEGER NOT NULL,
        current_revision INTEGER NOT NULL,
        base_snapshot_json TEXT NOT NULL,
        submitted_snapshot_json TEXT NOT NULL,
        canonical_snapshot_json TEXT NOT NULL,
        changed_groups_json TEXT NOT NULL,
        audit_summaries_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('OPEN', 'RESOLVED', 'SUPERSEDED')),
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX ledger_expense_conflicts_expense_status
        ON ledger_expense_conflicts (expense_id, status, created_at DESC);

      ALTER TABLE ledger_correction_requests ADD COLUMN journey_id TEXT;
      ALTER TABLE ledger_correction_requests ADD COLUMN server_id TEXT;
      ALTER TABLE ledger_correction_requests ADD COLUMN requested_by_user_id TEXT;
      ALTER TABLE ledger_correction_requests ADD COLUMN resolved_by_user_id TEXT;
      ALTER TABLE ledger_correction_requests ADD COLUMN resolved_by_member_id TEXT;
      ALTER TABLE ledger_correction_requests ADD COLUMN resolution_reason TEXT;
      ALTER TABLE ledger_correction_requests ADD COLUMN resulting_expense_revision INTEGER;
      ALTER TABLE ledger_correction_requests ADD COLUMN server_revision INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE ledger_correction_requests ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'SYNCED';
      ALTER TABLE ledger_correction_requests ADD COLUMN last_synced_at TEXT;
      CREATE INDEX ledger_correction_requests_expense_status
        ON ledger_correction_requests (expense_id, status, updated_at DESC);

      CREATE TABLE ledger_actor_context (
        journey_id TEXT PRIMARY KEY NOT NULL,
        member_id TEXT,
        role TEXT,
        capabilities_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    id: 9,
    name: "ledger_2_stage_5_1_financial_evidence",
    sql: `
      CREATE TABLE ledger_rate_quotes (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        quote_currency TEXT NOT NULL,
        base_currency TEXT NOT NULL,
        decimal_rate TEXT NOT NULL,
        effective_date TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_reference TEXT,
        expires_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX ledger_rate_quotes_pair_observed
        ON ledger_rate_quotes (journey_id, quote_currency, base_currency, observed_at DESC);

      CREATE TABLE ledger_exchange_rate_snapshots (
        id TEXT PRIMARY KEY NOT NULL,
        expense_id TEXT NOT NULL,
        expense_revision INTEGER NOT NULL,
        quote_currency TEXT NOT NULL,
        base_currency TEXT NOT NULL,
        decimal_rate TEXT NOT NULL,
        effective_date TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_reference TEXT,
        manual_reason TEXT,
        staleness_state TEXT NOT NULL,
        supersedes_rate_snapshot_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX ledger_exchange_rate_snapshots_expense_revision
        ON ledger_exchange_rate_snapshots (expense_id, expense_revision DESC);

      ALTER TABLE ledger_payment_records ADD COLUMN expense_revision INTEGER;
      ALTER TABLE ledger_payment_records ADD COLUMN payer_member_id TEXT;
      ALTER TABLE ledger_payment_records ADD COLUMN authorized_at TEXT;
      ALTER TABLE ledger_payment_records ADD COLUMN bank_fx_rate TEXT;
      ALTER TABLE ledger_payment_records ADD COLUMN source TEXT;
      ALTER TABLE ledger_payment_records ADD COLUMN notes TEXT;
      ALTER TABLE ledger_payment_records ADD COLUMN server_id TEXT;
      ALTER TABLE ledger_payment_records ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE ledger_payment_records ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'SYNCED';
      ALTER TABLE ledger_payment_records ADD COLUMN last_synced_at TEXT;
      CREATE INDEX ledger_payment_records_expense_created
        ON ledger_payment_records (expense_id, created_at ASC);

      ALTER TABLE ledger_valuation_snapshots ADD COLUMN decimal_rate TEXT;
      ALTER TABLE ledger_valuation_snapshots ADD COLUMN server_id TEXT;
      ALTER TABLE ledger_valuation_snapshots ADD COLUMN rounding_mode TEXT NOT NULL DEFAULT 'HALF_UP';
      ALTER TABLE ledger_valuation_snapshots ADD COLUMN effective_at TEXT;
      ALTER TABLE ledger_valuation_snapshots ADD COLUMN supersedes_valuation_id TEXT;
      ALTER TABLE ledger_exchange_rate_snapshots ADD COLUMN server_id TEXT;
    `,
  },
  {
    id: 10,
    name: "ledger_2_stage_5_2_receipt_assets",
    sql: `
      CREATE TABLE ledger_receipt_assets (
        id TEXT PRIMARY KEY NOT NULL,
        server_id TEXT,
        journey_id TEXT NOT NULL,
        expense_id TEXT,
        local_uri TEXT,
        mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
        size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 15728640),
        sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
        object_path TEXT,
        upload_status TEXT NOT NULL CHECK (upload_status IN ('PENDING', 'UPLOADING', 'UPLOADED', 'FAILED')),
        ocr_status TEXT NOT NULL CHECK (ocr_status IN ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED')),
        ocr_suggestion_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX ledger_receipt_assets_journey_expense
        ON ledger_receipt_assets (journey_id, expense_id, created_at DESC);

      CREATE TABLE ledger_asset_operations (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        operation_type TEXT NOT NULL CHECK (operation_type IN ('UPLOAD_RECEIPT', 'OCR_RECEIPT', 'LINK_RECEIPT')),
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'PROCESSING', 'RETRYABLE', 'FAILED', 'COMPLETED')),
        attempt_count INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT,
        last_error_code TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (asset_id, operation_type)
      );
      CREATE INDEX ledger_asset_operations_pending
        ON ledger_asset_operations (status, created_at);
    `,
  },
  {
    id: 11,
    name: "ledger_2_stage_6_reporting",
    sql: `
      ALTER TABLE ledger_journeys ADD COLUMN title TEXT;
      ALTER TABLE ledger_journeys ADD COLUMN start_date TEXT;
      ALTER TABLE ledger_journeys ADD COLUMN end_date TEXT;

      CREATE TABLE ledger_preferences (
        id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
        selected_journey_id TEXT,
        updated_at TEXT NOT NULL
      );

      DROP TABLE ledger_my_journey_summaries;
      CREATE TABLE ledger_my_journey_summaries (
        journey_id TEXT NOT NULL,
        period_key TEXT NOT NULL,
        from_at TEXT,
        to_at TEXT,
        title TEXT NOT NULL,
        start_date TEXT,
        end_date TEXT,
        currency TEXT NOT NULL,
        scale INTEGER NOT NULL,
        my_spend_minor INTEGER NOT NULL,
        paid_minor INTEGER NOT NULL,
        position_minor INTEGER NOT NULL,
        unvalued_count INTEGER NOT NULL,
        conflict_count INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (journey_id, period_key)
      );

      CREATE INDEX ledger_expense_participants_member
        ON ledger_expense_participants (member_id, expense_id);
      CREATE INDEX ledger_receipt_assets_expense
        ON ledger_receipt_assets (expense_id);
    `,
  },
  {
    id: 12,
    name: "ledger_2_stage_7_1_settlement_finalization",
    sql: `
      CREATE TABLE ledger_settlements (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('FINALIZED', 'SUPERSEDED')),
        through_timestamp TEXT NOT NULL,
        settlement_currency TEXT NOT NULL,
        settlement_scale INTEGER NOT NULL,
        settings_revision INTEGER NOT NULL,
        algorithm_version TEXT NOT NULL,
        input_digest TEXT NOT NULL,
        revision INTEGER NOT NULL,
        finalized_by TEXT NOT NULL,
        finalized_at TEXT NOT NULL,
        UNIQUE (journey_id, input_digest)
      );
      CREATE INDEX ledger_settlements_journey_finalized
        ON ledger_settlements (journey_id, finalized_at DESC);

      CREATE TABLE ledger_settlement_inputs (
        settlement_id TEXT NOT NULL,
        expense_id TEXT NOT NULL,
        expense_revision INTEGER NOT NULL,
        normalized_snapshot_json TEXT NOT NULL,
        PRIMARY KEY (settlement_id, expense_id)
      );

      CREATE TABLE ledger_settlement_member_balances (
        settlement_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        display_name_snapshot TEXT NOT NULL,
        paid_minor INTEGER NOT NULL,
        owed_minor INTEGER NOT NULL,
        transferred_minor INTEGER NOT NULL,
        net_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        scale INTEGER NOT NULL,
        PRIMARY KEY (settlement_id, member_id)
      );

      CREATE TABLE ledger_settlement_transfers (
        id TEXT PRIMARY KEY NOT NULL,
        settlement_id TEXT NOT NULL,
        from_member_id TEXT NOT NULL,
        to_member_id TEXT NOT NULL,
        obligation_amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        scale INTEGER NOT NULL,
        status TEXT NOT NULL,
        revision INTEGER NOT NULL
      );
      CREATE INDEX ledger_settlement_transfers_settlement
        ON ledger_settlement_transfers (settlement_id, id);

      CREATE TABLE ledger_settlement_audit_events (
        id TEXT PRIMARY KEY NOT NULL,
        settlement_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        actor_user_id TEXT NOT NULL,
        actor_member_id TEXT NOT NULL,
        reason TEXT,
        settlement_revision INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX ledger_settlement_audit_events_settlement
        ON ledger_settlement_audit_events (settlement_id, settlement_revision, created_at);
    `,
  },
  {
    id: 13,
    name: "ledger_2_stage_7_2a_payment_lifecycle",
    sql: `
      ALTER TABLE ledger_settlements RENAME TO ledger_settlements_v12;
      CREATE TABLE ledger_settlements (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('FINALIZED', 'PARTIALLY_PAID', 'SETTLED', 'SUPERSEDED')
        ),
        through_timestamp TEXT NOT NULL,
        settlement_currency TEXT NOT NULL,
        settlement_scale INTEGER NOT NULL,
        settings_revision INTEGER NOT NULL,
        algorithm_version TEXT NOT NULL,
        input_digest TEXT NOT NULL,
        revision INTEGER NOT NULL,
        finalized_by TEXT NOT NULL,
        finalized_at TEXT NOT NULL,
        UNIQUE (journey_id, input_digest)
      );
      INSERT INTO ledger_settlements SELECT * FROM ledger_settlements_v12;
      DROP TABLE ledger_settlements_v12;
      CREATE INDEX ledger_settlements_journey_finalized
        ON ledger_settlements (journey_id, finalized_at DESC);

      CREATE TABLE ledger_repayment_valuation_snapshots (
        id TEXT PRIMARY KEY NOT NULL,
        transfer_id TEXT NOT NULL,
        decimal_rate TEXT NOT NULL,
        source TEXT NOT NULL,
        source_label TEXT NOT NULL,
        effective_at TEXT NOT NULL,
        reason TEXT
      );

      CREATE TABLE ledger_settlement_payments (
        id TEXT PRIMARY KEY NOT NULL,
        transfer_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN (
          'AWAITING_CONFIRMATION', 'CONFIRMED', 'REJECTED', 'DISPUTED', 'CORRECTED'
        )),
        payment_amount_minor INTEGER NOT NULL,
        payment_currency TEXT NOT NULL,
        payment_scale INTEGER NOT NULL,
        asserted_discharge_minor INTEGER NOT NULL,
        settlement_currency TEXT NOT NULL,
        settlement_scale INTEGER NOT NULL,
        repayment_valuation_snapshot_id TEXT,
        fee_amount_minor INTEGER,
        fee_currency TEXT,
        fee_scale INTEGER,
        fee_borne_by TEXT,
        reported_by_user_id TEXT,
        reported_by_member_id TEXT,
        reporting_authority TEXT NOT NULL,
        reporting_reason TEXT,
        paid_at TEXT NOT NULL,
        evidence_asset_id TEXT,
        notes TEXT,
        supersedes_payment_id TEXT,
        revision INTEGER NOT NULL,
        sync_status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX ledger_settlement_payments_transfer
        ON ledger_settlement_payments (transfer_id, created_at, id);

      CREATE TABLE ledger_settlement_payment_discharges (
        id TEXT PRIMARY KEY NOT NULL,
        payment_id TEXT NOT NULL UNIQUE,
        amount_minor INTEGER NOT NULL,
        settlement_currency TEXT NOT NULL,
        settlement_scale INTEGER NOT NULL,
        confirmation_authority TEXT NOT NULL,
        confirmed_by_user_id TEXT NOT NULL,
        confirmed_by_member_id TEXT NOT NULL,
        reason TEXT,
        confirmed_at TEXT NOT NULL
      );

      ALTER TABLE ledger_settlement_audit_events ADD COLUMN transfer_id TEXT;
      ALTER TABLE ledger_settlement_audit_events ADD COLUMN payment_id TEXT;
      ALTER TABLE ledger_settlement_audit_events ADD COLUMN discharge_id TEXT;
      ALTER TABLE ledger_settlement_audit_events ADD COLUMN authority TEXT;
      ALTER TABLE ledger_actor_context ADD COLUMN user_id TEXT;
    `,
  },
  {
    id: 14,
    name: "ledger_2_stage_7_2b_settlement_adjustments",
    sql: `
      ALTER TABLE ledger_settlements RENAME TO ledger_settlements_v13;
      CREATE TABLE ledger_settlements (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('FINALIZED', 'PARTIALLY_PAID', 'SETTLED', 'SUPERSEDED')
        ),
        through_timestamp TEXT NOT NULL,
        settlement_currency TEXT NOT NULL,
        settlement_scale INTEGER NOT NULL,
        settings_revision INTEGER NOT NULL,
        algorithm_version TEXT NOT NULL,
        input_digest TEXT NOT NULL,
        revision INTEGER NOT NULL,
        finalized_by TEXT NOT NULL,
        finalized_at TEXT NOT NULL,
        settlement_kind TEXT NOT NULL DEFAULT 'ROOT',
        root_settlement_id TEXT,
        parent_adjustment_id TEXT,
        lineage_sequence INTEGER NOT NULL DEFAULT 0,
        prior_input_digest TEXT,
        adjustment_reason TEXT,
        eligibility_version TEXT NOT NULL DEFAULT 'ledger-settlement-eligibility-v1',
        adjustment_state TEXT,
        lineage_head_id TEXT,
        outstanding_balances_json TEXT
      );
      INSERT INTO ledger_settlements (
        id, journey_id, status, through_timestamp, settlement_currency,
        settlement_scale, settings_revision, algorithm_version, input_digest,
        revision, finalized_by, finalized_at
      ) SELECT
        id, journey_id, status, through_timestamp, settlement_currency,
        settlement_scale, settings_revision, algorithm_version, input_digest,
        revision, finalized_by, finalized_at
      FROM ledger_settlements_v13;
      DROP TABLE ledger_settlements_v13;
      CREATE INDEX ledger_settlements_journey_finalized
        ON ledger_settlements (journey_id, finalized_at DESC);
      CREATE UNIQUE INDEX ledger_settlement_root_per_journey
        ON ledger_settlements (journey_id)
        WHERE settlement_kind = 'ROOT' AND status <> 'SUPERSEDED';
      CREATE UNIQUE INDEX ledger_settlement_adjustment_sequence
        ON ledger_settlements (root_settlement_id, lineage_sequence)
        WHERE settlement_kind = 'ADJUSTMENT';

      CREATE TABLE ledger_settlement_adjustment_deltas (
        settlement_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        display_name_snapshot TEXT NOT NULL,
        delta_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        scale INTEGER NOT NULL,
        PRIMARY KEY (settlement_id, member_id)
      );
    `,
  },
  {
    id: 15,
    name: "ledger_2_stage_7_3_export_manifest",
    sql: `
      CREATE TABLE ledger_settlement_exports (
        statement_digest TEXT NOT NULL,
        journey_id TEXT NOT NULL,
        root_settlement_id TEXT NOT NULL,
        head_settlement_id TEXT NOT NULL,
        export_schema_version INTEGER NOT NULL,
        privacy_mode TEXT NOT NULL CHECK (privacy_mode IN ('MEMBER', 'DE_IDENTIFIED')),
        format TEXT NOT NULL CHECK (format IN ('PDF', 'CSV')),
        file_uri TEXT NOT NULL,
        file_sha256 TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        PRIMARY KEY (statement_digest, privacy_mode, format)
      );
      CREATE INDEX ledger_settlement_exports_journey_generated
        ON ledger_settlement_exports (journey_id, generated_at DESC);
    `,
  },
  {
    id: 16,
    name: "ledger_2_stage_8_review_and_operations",
    sql: `
      ALTER TABLE sync_operations ADD COLUMN claim_owner TEXT;
      ALTER TABLE sync_operations ADD COLUMN lease_expires_at TEXT;
      ALTER TABLE ledger_asset_operations ADD COLUMN claim_owner TEXT;
      ALTER TABLE ledger_asset_operations ADD COLUMN lease_expires_at TEXT;

      CREATE TABLE ledger_review_findings (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        expense_id TEXT,
        settlement_id TEXT,
        layer TEXT NOT NULL CHECK (layer IN ('DETERMINISTIC', 'HEURISTIC')),
        finding_type TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'BLOCKING')),
        confidence REAL,
        evidence_codes_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'DISMISSED', 'RESOLVED', 'STALE')),
        ruleset_version TEXT NOT NULL,
        entity_revision INTEGER,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX ledger_review_findings_journey_status
        ON ledger_review_findings (journey_id, status, severity, updated_at DESC);

      CREATE TABLE ledger_review_finding_actions (
        id TEXT PRIMARY KEY NOT NULL,
        finding_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('ACKNOWLEDGED', 'DISMISSED')),
        actor_user_id TEXT NOT NULL,
        actor_member_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        reason TEXT NOT NULL,
        finding_revision INTEGER NOT NULL,
        entity_revision INTEGER,
        ruleset_version TEXT NOT NULL,
        operation_id TEXT NOT NULL UNIQUE,
        sync_status TEXT NOT NULL CHECK (sync_status IN ('PENDING', 'SYNCED', 'FAILED')),
        created_at TEXT NOT NULL
      );
      CREATE INDEX ledger_review_actions_finding
        ON ledger_review_finding_actions (finding_id, created_at);
    `,
  },
  {
    id: 17,
    name: "ledger_2_settlement_participation",
    sql: `
      ALTER TABLE ledger_expenses ADD COLUMN settlement_participation TEXT NOT NULL
        DEFAULT 'INCLUDED' CHECK (settlement_participation IN ('INCLUDED', 'EXCLUDED'));
    `,
  },
  {
    id: 18,
    name: "ledger_ui_preferences",
    sql: `
      ALTER TABLE ledger_preferences ADD COLUMN default_currency TEXT NOT NULL DEFAULT 'NZD';
      ALTER TABLE ledger_preferences ADD COLUMN debug_mode INTEGER NOT NULL DEFAULT 0
        CHECK (debug_mode IN (0, 1));
    `,
  },
  {
    id: 19,
    name: "account_switching_local_isolation",
    sql: `
      ALTER TABLE ledger_actor_context RENAME TO ledger_actor_context_v18;
      CREATE TABLE ledger_actor_context (
        user_id TEXT,
        journey_id TEXT NOT NULL,
        member_id TEXT,
        role TEXT,
        capabilities_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, journey_id)
      );
      INSERT INTO ledger_actor_context (
        user_id, journey_id, member_id, role, capabilities_json, updated_at
      ) SELECT user_id, journey_id, member_id, role, capabilities_json, updated_at
        FROM ledger_actor_context_v18;
      DROP TABLE ledger_actor_context_v18;
      CREATE INDEX ledger_actor_context_journey
        ON ledger_actor_context (journey_id, user_id);

      ALTER TABLE ledger_my_journey_summaries
        RENAME TO ledger_my_journey_summaries_v18;
      CREATE TABLE ledger_my_journey_summaries (
        user_id TEXT,
        journey_id TEXT NOT NULL,
        period_key TEXT NOT NULL,
        from_at TEXT,
        to_at TEXT,
        title TEXT NOT NULL,
        start_date TEXT,
        end_date TEXT,
        currency TEXT NOT NULL,
        scale INTEGER NOT NULL,
        my_spend_minor INTEGER NOT NULL,
        paid_minor INTEGER NOT NULL,
        position_minor INTEGER NOT NULL,
        unvalued_count INTEGER NOT NULL,
        conflict_count INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, journey_id, period_key)
      );
      INSERT INTO ledger_my_journey_summaries (
        user_id, journey_id, period_key, from_at, to_at, title, start_date,
        end_date, currency, scale, my_spend_minor, paid_minor, position_minor,
        unvalued_count, conflict_count, updated_at
      ) SELECT NULL, journey_id, period_key, from_at, to_at, title, start_date,
        end_date, currency, scale, my_spend_minor, paid_minor, position_minor,
        unvalued_count, conflict_count, updated_at
        FROM ledger_my_journey_summaries_v18;
      DROP TABLE ledger_my_journey_summaries_v18;
      CREATE INDEX ledger_my_journey_summaries_user_period
        ON ledger_my_journey_summaries (user_id, period_key, updated_at DESC);

      ALTER TABLE ledger_sync_cursors RENAME TO ledger_sync_cursors_v18;
      CREATE TABLE ledger_sync_cursors (
        user_id TEXT,
        journey_id TEXT NOT NULL,
        cursor TEXT,
        server_time TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, journey_id)
      );
      INSERT INTO ledger_sync_cursors (
        user_id, journey_id, cursor, server_time, updated_at
      ) SELECT NULL, journey_id, cursor, server_time, updated_at
        FROM ledger_sync_cursors_v18;
      DROP TABLE ledger_sync_cursors_v18;

      ALTER TABLE sync_operations ADD COLUMN owner_user_id TEXT;
      CREATE INDEX sync_operations_owner_pending
        ON sync_operations (owner_user_id, status, next_attempt_at, created_at);

      ALTER TABLE ledger_asset_operations ADD COLUMN owner_user_id TEXT;
      CREATE INDEX ledger_asset_operations_owner_pending
        ON ledger_asset_operations (owner_user_id, status, next_attempt_at, created_at);

      CREATE TABLE account_local_state (
        user_id TEXT PRIMARY KEY NOT NULL,
        selected_journey_id TEXT,
        default_currency TEXT NOT NULL DEFAULT 'NZD',
        updated_at TEXT NOT NULL
      );

      ALTER TABLE ledger_expenses ADD COLUMN local_owner_user_id TEXT;
      ALTER TABLE expenses ADD COLUMN local_owner_user_id TEXT;
      ALTER TABLE itinerary_items ADD COLUMN local_owner_user_id TEXT;
      ALTER TABLE ledger_receipt_assets ADD COLUMN local_owner_user_id TEXT;
    `,
  },
  {
    id: 20,
    name: "ledger_review_v2_engine_foundation",
    sql: `
      ALTER TABLE ledger_review_findings ADD COLUMN rule_id TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN rule_version INTEGER;
      ALTER TABLE ledger_review_findings ADD COLUMN rule_category TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN rule_input_fingerprint TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN comparison_fingerprint TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN observation_context_json TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN lifecycle TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN observation_generation INTEGER;
      ALTER TABLE ledger_review_findings ADD COLUMN resolved_at TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN resolution_reason TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN superseded_at TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN superseded_by_finding_id TEXT;
      CREATE INDEX ledger_review_v2_active ON ledger_review_findings
        (journey_id, lifecycle, rule_id);
    `,
  },
  {
    id: 21,
    name: "ledger_review_v2_personal_decisions",
    sql: `
      CREATE TABLE ledger_review_visibility (
        user_id TEXT NOT NULL,
        finding_id TEXT NOT NULL,
        journey_id TEXT NOT NULL,
        PRIMARY KEY (user_id, finding_id)
      );
      CREATE INDEX ledger_review_visibility_journey ON ledger_review_visibility
        (user_id, journey_id);
      CREATE TABLE ledger_review_decisions (
        user_id TEXT NOT NULL,
        finding_id TEXT NOT NULL,
        decision TEXT NOT NULL CHECK (decision IN ('ACKNOWLEDGED', 'DISMISSED')),
        revision INTEGER NOT NULL CHECK (revision >= 0),
        last_action_id TEXT,
        acted_at TEXT,
        PRIMARY KEY (user_id, finding_id)
      );
      INSERT OR IGNORE INTO ledger_review_decisions
        (user_id, finding_id, decision, revision, last_action_id, acted_at)
      SELECT actor_user_id, finding_id, action, 1, id, created_at
      FROM ledger_review_finding_actions
      WHERE sync_status = 'PENDING';
    `,
  },
  {
    id: 22,
    name: "ledger_expense_economic_date",
    sql: `
      ALTER TABLE ledger_expenses ADD COLUMN economic_date TEXT
        CHECK (economic_date IS NULL OR
          (economic_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND
           date(economic_date) = economic_date));
    `,
  },
  {
    id: 23,
    name: "ledger_historical_rate_candidates",
    sql: `
      ALTER TABLE ledger_rate_quotes ADD COLUMN economic_date TEXT;
      ALTER TABLE ledger_rate_quotes ADD COLUMN reference_date TEXT;
      ALTER TABLE ledger_rate_quotes ADD COLUMN policy_version TEXT;
      ALTER TABLE ledger_rate_quotes ADD COLUMN source_reference TEXT;
      CREATE INDEX ledger_rate_quotes_b2_lookup ON ledger_rate_quotes
        (journey_id, economic_date, quote_currency, base_currency, policy_version);
    `,
  },
  {
    id: 24,
    name: "ledger_accepted_reference_provenance",
    sql: `ALTER TABLE ledger_valuation_snapshots ADD COLUMN reference_evidence_json TEXT;`,
  },
  {
    id: 25,
    name: "settlement_2_personal_payment_local_foundation",
    sql: `
      CREATE TABLE ledger_personal_payment_records (
        id TEXT NOT NULL,
        projection_user_id TEXT NOT NULL,
        journey_id TEXT NOT NULL,
        owner_user_id TEXT NOT NULL,
        owner_member_id TEXT NOT NULL,
        counterparty_member_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('PAID', 'RECEIVED')),
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        currency TEXT NOT NULL,
        scale INTEGER NOT NULL CHECK (scale BETWEEN 0 AND 4),
        occurred_at TEXT NOT NULL,
        note TEXT,
        recorded_equivalent_minor INTEGER,
        recorded_equivalent_currency TEXT,
        recorded_equivalent_scale INTEGER,
        reference_rate_decimal TEXT,
        reference_rate_date TEXT,
        reference_source TEXT,
        reference_provenance_json TEXT,
        server_revision INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        sync_status TEXT NOT NULL CHECK (sync_status IN (
          'SYNCED', 'PENDING_CREATE', 'PENDING_UPDATE', 'PENDING_DELETE',
          'SYNCING', 'CONFLICT', 'FAILED'
        )),
        last_synced_at TEXT,
        last_error_code TEXT,
        CHECK (
          (recorded_equivalent_minor IS NULL AND recorded_equivalent_currency IS NULL
            AND recorded_equivalent_scale IS NULL) OR
          (recorded_equivalent_minor > 0 AND recorded_equivalent_currency IS NOT NULL
            AND recorded_equivalent_scale BETWEEN 0 AND 4)
        ),
        PRIMARY KEY (projection_user_id, id)
      );
      CREATE INDEX ledger_personal_payments_owner_journey_occurred
        ON ledger_personal_payment_records
        (projection_user_id, journey_id, occurred_at DESC, id);
      CREATE INDEX ledger_personal_payments_owner_sync
        ON ledger_personal_payment_records
        (projection_user_id, sync_status, updated_at DESC);

      CREATE TABLE ledger_personal_payment_sync_cursors (
        user_id TEXT NOT NULL,
        journey_id TEXT NOT NULL,
        cursor TEXT,
        server_time TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, journey_id)
      );
    `,
  },
  {
    id: 26,
    name: "settlement_2_personal_payment_evidence",
    sql: `
      ALTER TABLE ledger_receipt_assets ADD COLUMN personal_payment_id TEXT;
      ALTER TABLE ledger_receipt_assets ADD COLUMN personal_payment_link_status TEXT
        CHECK (personal_payment_link_status IN ('ACTIVE', 'DELETE_PENDING'));
      CREATE INDEX ledger_receipt_assets_personal_payment
        ON ledger_receipt_assets (personal_payment_id, created_at DESC);
    `,
  },
  {
    id: 27,
    name: "settlement_2_human_review_findings",
    sql: `
      ALTER TABLE ledger_review_findings ADD COLUMN origin TEXT NOT NULL DEFAULT 'SYSTEM';
      ALTER TABLE ledger_review_findings ADD COLUMN author_user_id TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN author_member_id TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN target_type TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN target_member_id TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN personal_payment_id TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN target_source_revision INTEGER;
      ALTER TABLE ledger_review_findings ADD COLUMN human_note TEXT;
      ALTER TABLE ledger_review_findings ADD COLUMN origin_operation_id TEXT;
      CREATE INDEX ledger_review_human_target ON ledger_review_findings
        (journey_id, origin, target_type, expense_id, personal_payment_id);
    `,
  },
  {
    id: 28,
    name: "settlement_2_personal_review_checkpoint",
    sql: `
      CREATE TABLE ledger_personal_settlement_review_state (
        user_id TEXT NOT NULL,
        journey_id TEXT NOT NULL,
        statement_json TEXT NOT NULL,
        statement_fingerprint TEXT NOT NULL,
        checkpoint_json TEXT,
        delta_json TEXT,
        sync_status TEXT NOT NULL CHECK (sync_status IN (
          'SYNCED', 'PENDING', 'SYNCING', 'CONFLICT', 'FAILED'
        )),
        pending_operation_id TEXT,
        last_error_code TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, journey_id)
      );
    `,
  },
  {
    id: 29,
    name: "settlement_2_review_coverage_cache",
    sql: `ALTER TABLE ledger_personal_settlement_review_state
      ADD COLUMN coverage_json TEXT NOT NULL DEFAULT '[]';`,
  },
  {
    id: 30,
    name: "settlement_2_correction_version_lineage",
    sql: `
      ALTER TABLE ledger_settlements ADD COLUMN correction_source_expense_id TEXT;
      ALTER TABLE ledger_settlements ADD COLUMN correction_successor_expense_id TEXT;
    `,
  },
  {
    id: 31,
    name: "settlement_review_three_state",
    sql: `ALTER TABLE ledger_personal_settlement_review_state
      ADD COLUMN pending_review_state TEXT CHECK (
        pending_review_state IN ('LOOKS_GOOD', 'STILL_CHECKING')
      );`,
  },
  {
    id: 32,
    name: "ledger_fx_reference_snapshot_cache",
    sql: `
      CREATE TABLE ledger_fx_reference_snapshots (
        account_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK (provider = 'ECB'),
        policy_version TEXT NOT NULL,
        reference_date TEXT NOT NULL,
        base_currency TEXT NOT NULL CHECK (base_currency = 'EUR'),
        rates_json TEXT NOT NULL,
        source_reference TEXT NOT NULL,
        provider_reference TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        PRIMARY KEY (account_id, provider, policy_version, reference_date)
      );
      CREATE INDEX ledger_fx_reference_snapshots_lookup
        ON ledger_fx_reference_snapshots (
          account_id, provider, policy_version, reference_date DESC
        );
    `,
  },
  {
    id: 33,
    name: "personal_payment_fx_projections",
    sql: `
      ALTER TABLE ledger_personal_payment_records ADD COLUMN economic_date TEXT;
      UPDATE ledger_personal_payment_records
      SET economic_date = date(occurred_at)
      WHERE economic_date IS NULL;
      CREATE TABLE ledger_personal_payment_fx_projections (
        projection_user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        payment_id TEXT NOT NULL,
        journey_id TEXT NOT NULL,
        target_currency TEXT NOT NULL,
        target_scale INTEGER NOT NULL,
        policy_version TEXT NOT NULL,
        source_payment_revision INTEGER NOT NULL,
        input_digest TEXT NOT NULL,
        economic_date TEXT NOT NULL,
        original_amount_minor INTEGER NOT NULL,
        original_currency TEXT NOT NULL,
        original_scale INTEGER NOT NULL,
        state TEXT NOT NULL,
        equivalent_minor INTEGER,
        decimal_rate TEXT,
        rate_quote_id TEXT,
        reference_date TEXT,
        provider TEXT,
        provider_reference TEXT,
        source_reference TEXT,
        failure_category TEXT,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (projection_user_id, id),
        UNIQUE (projection_user_id, payment_id, target_currency, policy_version)
      );
      CREATE INDEX ledger_personal_payment_fx_projection_lookup
        ON ledger_personal_payment_fx_projections
        (projection_user_id, journey_id, payment_id, target_currency, policy_version);
    `,
  },
  {
    id: 34,
    name: "personal_payment_economic_date_provenance",
    sql: `
      ALTER TABLE ledger_personal_payment_records ADD COLUMN economic_date_source TEXT
        CHECK (economic_date_source IS NULL OR economic_date_source IN (
          'EXPLICIT', 'LEGACY_DERIVED_UTC'
        ));
    `,
  },
  {
    id: 35,
    name: "data_health_phase_a_failure_fidelity",
    sql: `
      ALTER TABLE sync_operations ADD COLUMN failure_category TEXT;
      ALTER TABLE sync_operations ADD COLUMN last_attempt_at TEXT;
      ALTER TABLE sync_operations ADD COLUMN first_failed_at TEXT;
      ALTER TABLE sync_operations ADD COLUMN dependency_operation_id TEXT;
      ALTER TABLE sync_operations ADD COLUMN last_request_id TEXT;
      CREATE INDEX sync_operations_owner_due ON sync_operations
        (owner_user_id, status, next_attempt_at, created_at);
      CREATE INDEX sync_operations_entity_causal ON sync_operations
        (owner_user_id, entity_type, entity_id, created_at);
      CREATE INDEX sync_operations_dependency ON sync_operations
        (owner_user_id, dependency_operation_id, status);
      CREATE INDEX sync_operations_long_lived_failure ON sync_operations
        (owner_user_id, failure_category, first_failed_at, status);

      ALTER TABLE ledger_asset_operations ADD COLUMN failure_category TEXT;
      ALTER TABLE ledger_asset_operations ADD COLUMN last_error_message TEXT;
      ALTER TABLE ledger_asset_operations ADD COLUMN last_attempt_at TEXT;
      ALTER TABLE ledger_asset_operations ADD COLUMN first_failed_at TEXT;
      ALTER TABLE ledger_asset_operations ADD COLUMN dependency_operation_id TEXT;
      ALTER TABLE ledger_asset_operations ADD COLUMN last_request_id TEXT;
      CREATE INDEX ledger_asset_operations_dependency ON ledger_asset_operations
        (owner_user_id, dependency_operation_id, status);
      CREATE INDEX ledger_asset_operations_long_lived_failure ON ledger_asset_operations
        (owner_user_id, failure_category, first_failed_at, status);

      UPDATE sync_operations SET next_attempt_at = NULL
      WHERE status = 'RETRYABLE'
        AND failure_category IN ('UNKNOWN', 'RESPONSE_INVALID');
      UPDATE ledger_asset_operations SET next_attempt_at = NULL
      WHERE status = 'RETRYABLE'
        AND failure_category IN ('UNKNOWN', 'RESPONSE_INVALID');
    `,
  },
  {
    id: 36,
    name: "data_health_phase_b_read_only_scanner",
    sql: `
      CREATE TABLE data_health_state (
        account_id TEXT PRIMARY KEY NOT NULL,
        last_cheap_scan_at TEXT,
        last_deep_scan_at TEXT,
        last_manual_scan_at TEXT,
        run_generation INTEGER NOT NULL DEFAULT 0,
        run_state TEXT NOT NULL DEFAULT 'IDLE' CHECK (
          run_state IN ('IDLE', 'RUNNING', 'COMPLETED', 'ABORTED')
        ),
        last_aggregate_outcome TEXT CHECK (
          last_aggregate_outcome IS NULL OR last_aggregate_outcome IN (
            'HEALTHY', 'WAITING', 'NEEDS_ATTENTION'
          )
        ),
        last_report_digest TEXT,
        last_finding_count INTEGER NOT NULL DEFAULT 0,
        last_attention_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE data_health_repair_events (
        id TEXT PRIMARY KEY NOT NULL,
        account_id TEXT NOT NULL,
        journey_id TEXT,
        rule_id TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        input_digest TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('APPLIED', 'VERIFIED', 'NEEDS_ATTENTION')
        ),
        affected_count INTEGER NOT NULL DEFAULT 0,
        safe_error_code TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        verified_at TEXT,
        UNIQUE (
          account_id, rule_id, target_type, target_id, input_digest, action
        )
      );
      CREATE INDEX data_health_repair_events_account_status
        ON data_health_repair_events (account_id, status, updated_at DESC);
      CREATE INDEX data_health_repair_events_scope
        ON data_health_repair_events (account_id, journey_id, rule_id, updated_at DESC);
    `,
  },
  {
    id: 37,
    name: "my_ledger_narrow_spending_facts",
    sql: `
      CREATE TABLE ledger_my_spending_periods (
        user_id TEXT NOT NULL,
        period_key TEXT NOT NULL,
        server_time TEXT NOT NULL,
        PRIMARY KEY (user_id, period_key)
      );
      CREATE TABLE ledger_my_spending_facts (
        user_id TEXT NOT NULL,
        period_key TEXT NOT NULL,
        expense_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        journey_id TEXT NOT NULL,
        category TEXT NOT NULL,
        economic_date TEXT,
        occurred_at TEXT NOT NULL,
        status TEXT NOT NULL,
        has_open_conflict INTEGER NOT NULL,
        original_currency TEXT NOT NULL,
        original_scale INTEGER NOT NULL,
        personal_split_minor INTEGER NOT NULL,
        PRIMARY KEY (user_id, period_key, expense_id)
      );
      CREATE INDEX ledger_my_spending_facts_account_journey
        ON ledger_my_spending_facts (user_id, period_key, journey_id);
    `,
  },
  {
    id: 38,
    name: "expense_receipt_tombstones",
    sql: `
      ALTER TABLE ledger_receipt_assets ADD COLUMN deleted_at TEXT;
      ALTER TABLE ledger_receipt_assets ADD COLUMN local_deleted_by_user_id TEXT;
      CREATE INDEX ledger_receipt_assets_active_expense
        ON ledger_receipt_assets (expense_id, created_at DESC)
        WHERE expense_id IS NOT NULL AND deleted_at IS NULL;

      CREATE TABLE ledger_asset_operations_v38 (
        id TEXT PRIMARY KEY NOT NULL,
        journey_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        operation_type TEXT NOT NULL CHECK (operation_type IN
          ('UPLOAD_RECEIPT', 'OCR_RECEIPT', 'LINK_RECEIPT', 'DELETE_RECEIPT')),
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN
          ('PENDING', 'PROCESSING', 'RETRYABLE', 'FAILED', 'COMPLETED')),
        attempt_count INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT,
        last_error_code TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        claim_owner TEXT,
        lease_expires_at TEXT,
        owner_user_id TEXT,
        failure_category TEXT,
        last_error_message TEXT,
        last_attempt_at TEXT,
        first_failed_at TEXT,
        dependency_operation_id TEXT,
        last_request_id TEXT,
        UNIQUE (asset_id, operation_type)
      );
      INSERT INTO ledger_asset_operations_v38 SELECT * FROM ledger_asset_operations;
      DROP TABLE ledger_asset_operations;
      ALTER TABLE ledger_asset_operations_v38 RENAME TO ledger_asset_operations;
      CREATE INDEX ledger_asset_operations_pending
        ON ledger_asset_operations (status, created_at);
      CREATE INDEX ledger_asset_operations_owner_pending
        ON ledger_asset_operations (owner_user_id, status, next_attempt_at, created_at);
      CREATE INDEX ledger_asset_operations_dependency ON ledger_asset_operations
        (owner_user_id, dependency_operation_id, status);
      CREATE INDEX ledger_asset_operations_long_lived_failure ON ledger_asset_operations
        (owner_user_id, failure_category, first_failed_at, status);
    `,
  },
  {
    id: 39,
    name: "receipt_media_source_metadata",
    sql: `
      ALTER TABLE ledger_receipt_assets ADD COLUMN original_filename TEXT;
      ALTER TABLE ledger_receipt_assets ADD COLUMN original_mime_type TEXT;
      ALTER TABLE ledger_receipt_assets ADD COLUMN original_size_bytes INTEGER;
      ALTER TABLE ledger_receipt_assets ADD COLUMN width INTEGER;
      ALTER TABLE ledger_receipt_assets ADD COLUMN height INTEGER;
    `,
  },
  {
    id: 40,
    name: "expense_causal_commands_and_receipts",
    sql: `
      CREATE TABLE ledger_expense_canonical_baselines (
        account_id TEXT NOT NULL,
        expense_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision > 0),
        canonical_json TEXT NOT NULL CHECK (json_valid(canonical_json)),
        PRIMARY KEY (account_id, expense_id)
      );
      CREATE TABLE ledger_expense_commands (
        account_id TEXT NOT NULL,
        expense_id TEXT NOT NULL,
        operation_id TEXT NOT NULL REFERENCES sync_operations(id),
        intent_sequence INTEGER NOT NULL CHECK (intent_sequence > 0),
        intent_version INTEGER NOT NULL DEFAULT 2 CHECK (intent_version = 2),
        predecessor_operation_id TEXT,
        observed_server_revision INTEGER NOT NULL CHECK (observed_server_revision >= 0),
        observed_base_json TEXT CHECK (observed_base_json IS NULL OR json_valid(observed_base_json)),
        intent_json TEXT NOT NULL CHECK (json_valid(intent_json)),
        projection_json TEXT NOT NULL CHECK (json_valid(projection_json)),
        bound_execution_revision INTEGER,
        bound_request_json TEXT CHECK (bound_request_json IS NULL OR json_valid(bound_request_json)),
        PRIMARY KEY (account_id, operation_id),
        UNIQUE (account_id, expense_id, intent_sequence)
      );
      CREATE INDEX ledger_expense_command_chain ON ledger_expense_commands
        (account_id, expense_id, intent_sequence);
      CREATE TABLE ledger_expense_operation_receipts (
        account_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        expense_id TEXT NOT NULL,
        receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
        canonical_json TEXT NOT NULL CHECK (json_valid(canonical_json)),
        PRIMARY KEY (account_id, operation_id),
        FOREIGN KEY (account_id, operation_id) REFERENCES ledger_expense_commands(account_id, operation_id)
      );
      CREATE TRIGGER ledger_expense_receipt_immutable_update BEFORE UPDATE ON ledger_expense_operation_receipts
        BEGIN SELECT RAISE(ABORT, 'Expense receipt is immutable'); END;
      CREATE TRIGGER ledger_expense_receipt_immutable_delete BEFORE DELETE ON ledger_expense_operation_receipts
        BEGIN SELECT RAISE(ABORT, 'Expense receipt is immutable'); END;
    `,
  },
  {
    id: 41,
    name: "expense_authoritative_conflict_chains",
    sql: `
      CREATE TABLE ledger_expense_conflict_chains (
        account_id TEXT NOT NULL, expense_id TEXT NOT NULL, journey_id TEXT NOT NULL,
        metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
        chain_json TEXT CHECK (chain_json IS NULL OR json_valid(chain_json)),
        PRIMARY KEY (account_id, expense_id)
      );
      CREATE TABLE ledger_expense_resolution_receipts (
        account_id TEXT NOT NULL,
        operation_id TEXT NOT NULL REFERENCES sync_operations(id),
        response_json TEXT NOT NULL CHECK (json_valid(response_json)),
        PRIMARY KEY (account_id, operation_id)
      );
      CREATE TRIGGER ledger_expense_resolution_no_update BEFORE UPDATE ON ledger_expense_resolution_receipts
        BEGIN SELECT RAISE(ABORT, 'Expense resolution receipt is immutable'); END;
      CREATE TRIGGER ledger_expense_resolution_no_delete BEFORE DELETE ON ledger_expense_resolution_receipts
        BEGIN SELECT RAISE(ABORT, 'Expense resolution receipt is immutable'); END;
    `,
  },
  {
    id: 42,
    name: "trip_person_participation_observation",
    sql: `
      ALTER TABLE ledger_members ADD COLUMN participation_active INTEGER DEFAULT NULL;
      ALTER TABLE ledger_members ADD COLUMN participation_revision INTEGER DEFAULT NULL
        CHECK (
          (participation_active IS NULL AND participation_revision IS NULL)
          OR (
            participation_active IS NOT NULL AND participation_revision IS NOT NULL
            AND typeof(participation_active) = 'integer' AND participation_active IN (0, 1)
            AND typeof(participation_revision) = 'integer'
            AND participation_revision BETWEEN 0 AND 9007199254740991
          )
        );
    `,
  },
  {
    id: 43,
    name: "trip_person_snapshot_certificate",
    sql: `
      ALTER TABLE ledger_sync_cursors ADD COLUMN participation_snapshot_contract_version INTEGER;
      ALTER TABLE ledger_sync_cursors ADD COLUMN participation_fingerprint_version INTEGER;
      ALTER TABLE ledger_sync_cursors ADD COLUMN participation_fingerprint TEXT;
      ALTER TABLE ledger_sync_cursors ADD COLUMN participation_person_ids_json TEXT;
      ALTER TABLE ledger_sync_cursors ADD COLUMN participation_observed_at TEXT;
      ALTER TABLE ledger_sync_cursors ADD COLUMN participation_verified_at TEXT;
      ALTER TABLE ledger_sync_cursors ADD COLUMN participation_bound_cursor TEXT
        CHECK (
          (participation_snapshot_contract_version IS NULL AND participation_fingerprint_version IS NULL
           AND participation_fingerprint IS NULL AND participation_person_ids_json IS NULL
           AND participation_observed_at IS NULL AND participation_verified_at IS NULL
           AND participation_bound_cursor IS NULL)
          OR (user_id IS NOT NULL AND typeof(participation_snapshot_contract_version)='integer'
           AND participation_snapshot_contract_version=1 AND typeof(participation_fingerprint_version)='integer'
           AND participation_fingerprint_version=1 AND typeof(participation_fingerprint)='text'
           AND length(participation_fingerprint)=64 AND participation_fingerprint NOT GLOB '*[^0-9a-f]*'
           AND typeof(participation_person_ids_json)='text' AND json_valid(participation_person_ids_json)
           AND json_type(participation_person_ids_json)='array'
           AND typeof(participation_observed_at)='text' AND typeof(participation_verified_at)='text'
           AND typeof(participation_bound_cursor)='text' AND length(participation_bound_cursor) BETWEEN 1 AND 1024)
        );
    `,
  },
  {
    id: 44,
    name: "trip_canonical_event_read_only_mirror",
    sql: `
      CREATE TABLE trip_canonical_events (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        read_version INTEGER NOT NULL CHECK (typeof(read_version)='integer' AND read_version>0),
        read_disposition TEXT NOT NULL CHECK (read_disposition='READ_ONLY'),
        legacy_compatible INTEGER NOT NULL CHECK (typeof(legacy_compatible)='integer' AND legacy_compatible=0),
        observation_sequence INTEGER NOT NULL CHECK (typeof(observation_sequence)='integer' AND observation_sequence BETWEEN 1 AND 9007199254740991),
        observed_generation INTEGER NOT NULL CHECK (typeof(observed_generation)='integer' AND observed_generation>=0),
        temporal_contract_version INTEGER NOT NULL,
        temporal_shape TEXT NOT NULL,
        semantic_revision INTEGER NOT NULL CHECK (semantic_revision IS NULL OR (typeof(semantic_revision)='integer' AND semantic_revision BETWEEN 1 AND 9007199254740991)),
        title TEXT NOT NULL,
        description TEXT,
        event_type TEXT NOT NULL,
        status TEXT NOT NULL,
        order_index INTEGER,
        trip_day_id TEXT,
        reservation_id TEXT,
        participant_scope TEXT NOT NULL,
        timing_label TEXT,
        timing_provenance_ref TEXT,
        planned_start TEXT,
        planned_end TEXT,
        is_estimated_time INTEGER NOT NULL CHECK (is_estimated_time IS NULL OR (typeof(is_estimated_time)='integer' AND is_estimated_time IN (0,1))),
        legacy_planned_start TEXT,
        legacy_planned_end TEXT,
        legacy_is_estimated_time INTEGER CHECK (legacy_is_estimated_time IS NULL OR (typeof(legacy_is_estimated_time)='integer' AND legacy_is_estimated_time IN (0,1))),
        legacy_snapshot_at TEXT,
        start_local_date TEXT,
        start_local_time TEXT,
        start_clock_precision INTEGER,
        start_quality TEXT,
        start_basis TEXT,
        start_zone_id TEXT,
        start_supplied_offset_seconds INTEGER,
        start_source_instant TEXT,
        start_source_instant_precision INTEGER,
        start_civil_resolution TEXT,
        start_resolution_offset_seconds INTEGER,
        start_interpretation_key TEXT,
        start_interpretation_input_sha256 TEXT,
        start_provenance_refs TEXT CHECK (start_provenance_refs IS NULL OR (json_valid(start_provenance_refs) AND json_type(start_provenance_refs)='object')),
        end_local_date TEXT,
        end_local_time TEXT,
        end_clock_precision INTEGER,
        end_quality TEXT,
        end_basis TEXT,
        end_zone_id TEXT,
        end_supplied_offset_seconds INTEGER,
        end_source_instant TEXT,
        end_source_instant_precision INTEGER,
        end_civil_resolution TEXT,
        end_resolution_offset_seconds INTEGER,
        end_interpretation_key TEXT,
        end_interpretation_input_sha256 TEXT,
        end_provenance_refs TEXT CHECK (end_provenance_refs IS NULL OR (json_valid(end_provenance_refs) AND json_type(end_provenance_refs)='object')),
        authored_label TEXT,
        authored_text TEXT,
        authored_address TEXT,
        accepted_address TEXT,
        accepted_latitude REAL,
        accepted_longitude REAL,
        accepted_place_id TEXT,
        spatial_provenance_refs TEXT CHECK (spatial_provenance_refs IS NULL OR (json_valid(spatial_provenance_refs) AND json_type(spatial_provenance_refs)='object')),
        location_input_revision INTEGER CHECK (location_input_revision IS NULL OR (typeof(location_input_revision)='integer' AND location_input_revision BETWEEN 1 AND 9007199254740991)),
        authored_address_line1 TEXT,
        authored_address_line2 TEXT,
        authored_address_locality TEXT,
        authored_address_region TEXT,
        authored_address_postal_code TEXT,
        authored_address_country TEXT,
        accepted_address_line1 TEXT,
        accepted_address_line2 TEXT,
        accepted_address_locality TEXT,
        accepted_address_region TEXT,
        accepted_address_postal_code TEXT,
        accepted_address_country TEXT,
        PRIMARY KEY (account_id, trip_id, event_id)
      );
      CREATE TABLE trip_canonical_transport_endpoints (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('ORIGIN','DESTINATION')),
        instant TEXT,
        local_date TEXT,
        local_time TEXT,
        clock_precision INTEGER,
        quality TEXT,
        basis TEXT,
        zone_id TEXT,
        supplied_offset_seconds INTEGER,
        source_instant TEXT,
        source_instant_precision INTEGER,
        civil_resolution TEXT,
        resolution_offset_seconds INTEGER,
        interpretation_key TEXT,
        interpretation_input_sha256 TEXT,
        provenance_refs TEXT CHECK (provenance_refs IS NULL OR (json_valid(provenance_refs) AND json_type(provenance_refs)='object')),
        authored_label TEXT,
        authored_text TEXT,
        authored_address TEXT,
        accepted_address TEXT,
        accepted_latitude REAL,
        accepted_longitude REAL,
        accepted_place_id TEXT,
        spatial_provenance_refs TEXT CHECK (spatial_provenance_refs IS NULL OR (json_valid(spatial_provenance_refs) AND json_type(spatial_provenance_refs)='object')),
        location_input_revision INTEGER CHECK (location_input_revision IS NULL OR (typeof(location_input_revision)='integer' AND location_input_revision BETWEEN 1 AND 9007199254740991)),
        authored_address_line1 TEXT,
        authored_address_line2 TEXT,
        authored_address_locality TEXT,
        authored_address_region TEXT,
        authored_address_postal_code TEXT,
        authored_address_country TEXT,
        accepted_address_line1 TEXT,
        accepted_address_line2 TEXT,
        accepted_address_locality TEXT,
        accepted_address_region TEXT,
        accepted_address_postal_code TEXT,
        accepted_address_country TEXT,
        PRIMARY KEY (account_id, trip_id, event_id, role),
        FOREIGN KEY (account_id, trip_id, event_id)
          REFERENCES trip_canonical_events(account_id, trip_id, event_id)
      );
    `,
  },
  {
    id: 45,
    name: "trip_person_participation_results",
    sql: `
      CREATE TABLE trip_person_participation_results (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        person_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        receipt_id TEXT NOT NULL UNIQUE,
        result_digest TEXT NOT NULL,
        receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json)),
        PRIMARY KEY (account_id, operation_id)
      );
      CREATE TRIGGER trip_person_result_immutable_update BEFORE UPDATE ON trip_person_participation_results
        BEGIN SELECT RAISE(ABORT, 'PARTICIPATION_RECEIPT_IMMUTABLE'); END;
      CREATE TRIGGER trip_person_result_immutable_delete BEFORE DELETE ON trip_person_participation_results
        BEGIN SELECT RAISE(ABORT, 'PARTICIPATION_RECEIPT_IMMUTABLE'); END;
    `,
  },
  {
    id: 46,
    name: "trip_canonical_event_collection_certificate",
    sql: `
      CREATE TABLE trip_canonical_event_collection_generations (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        refresh_generation BLOB NOT NULL CHECK (typeof(refresh_generation)='integer' AND refresh_generation BETWEEN 1 AND 9007199254740991),
        PRIMARY KEY (account_id, trip_id)
      );
      CREATE TABLE trip_canonical_event_collections (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        snapshot_epoch_id TEXT NOT NULL,
        snapshot_revision TEXT NOT NULL CHECK (length(snapshot_revision) BETWEEN 1 AND 16 AND snapshot_revision NOT GLOB '*[^0-9]*' AND substr(snapshot_revision,1,1) BETWEEN '1' AND '9' AND (length(snapshot_revision)<16 OR snapshot_revision<='9007199254740991')),
        contract_version INTEGER NOT NULL CHECK (contract_version=1),
        read_version INTEGER NOT NULL CHECK (read_version=1),
        temporal_version INTEGER NOT NULL CHECK (temporal_version=1),
        fingerprint_version INTEGER NOT NULL CHECK (fingerprint_version=1),
        event_count INTEGER NOT NULL CHECK (event_count BETWEEN 0 AND 10000),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
        complete INTEGER NOT NULL CHECK (complete=1),
        applied_generation BLOB NOT NULL CHECK (typeof(applied_generation)='integer' AND applied_generation BETWEEN 1 AND 9007199254740991),
        PRIMARY KEY (account_id, trip_id),
        FOREIGN KEY (account_id, trip_id) REFERENCES trip_canonical_event_collection_generations(account_id, trip_id)
      );
      CREATE TRIGGER trip_event_collection_generation_insert BEFORE INSERT ON trip_canonical_event_collections
        WHEN NOT EXISTS (
          SELECT 1 FROM trip_canonical_event_collection_generations
          WHERE account_id=NEW.account_id AND trip_id=NEW.trip_id
            AND typeof(refresh_generation)='integer'
            AND typeof(NEW.applied_generation)='integer'
            AND refresh_generation>=NEW.applied_generation
        )
        BEGIN SELECT RAISE(ABORT, 'CANONICAL_EVENT_MIRROR_INTEGRITY'); END;
      CREATE TRIGGER trip_event_collection_generation_update BEFORE UPDATE ON trip_canonical_event_collections
        WHEN NOT EXISTS (
          SELECT 1 FROM trip_canonical_event_collection_generations
          WHERE account_id=NEW.account_id AND trip_id=NEW.trip_id
            AND typeof(refresh_generation)='integer'
            AND typeof(NEW.applied_generation)='integer'
            AND refresh_generation>=NEW.applied_generation
        )
        BEGIN SELECT RAISE(ABORT, 'CANONICAL_EVENT_MIRROR_INTEGRITY'); END;
      CREATE TABLE trip_canonical_event_collection_ids (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        PRIMARY KEY (account_id, trip_id, event_id),
        FOREIGN KEY (account_id, trip_id) REFERENCES trip_canonical_event_collections(account_id, trip_id) ON DELETE CASCADE
      );
    `,
  },
  tripDayReadModelMigration,
  localCaptureInboxMigration,
  tripImportAdmissionMigration,
  intelligenceContinuationsMigration,
  captureSubmissionsMigration,
  captureBatchAssessmentObservationsMigration,
  tripSourcePublicationMembershipMigration,
  tripCoreV2Migration,
  captureFlightNativeMigration,
  capturePdfSourceHandoffMigration,
  coreOrdinaryOrderMigration,
  localTripContainersMigration,
  tripCreateAcceptanceMigration,
  tripCoverChoiceMigration,
  tripDiscoverySnapshotMigration,
  tripLocalPhotosMigration,
  updatesInboxMigration,
  captureCameraInputsMigration,
  requiredDateDecisionsMigration,
  captureProcessingMigration,
  captureLocalInterpretationMigration,
  localTripLedgerMigration,
  localCoreAuthorityMigration,
  personalTripCoverPreferencesMigration,
  localTripDestinationsMigration,
  tripMetadataConfirmationsMigration,
  captureMixedInputsMigration,
  tripPersonCloudCreateMigration,
  { ...capturePhotoImportDecisionsDefinition, id: 75 },
  { ...captureFilePngPhotoDecisionsDefinition, id: 76 },
  tripCoreLocalDocumentMigration,
  captureV3PhotoDecisionsMigration,
  { id: 79, name: "server_parent_metadata_confirmations", sql: serverParentMetadataConfirmationsSql },
  privateAccountProfileMigration,
  tripCoreTransportIdentityMigration,
  coreFlightJourneyMigration,
  manualFormDocumentsMigration,
  {
    id: 84,
    name: "personal_payment_dispatch",
    sql: `
      ALTER TABLE sync_operations ADD COLUMN personal_payment_wire_json TEXT;
      UPDATE sync_operations SET personal_payment_wire_json = 'null'
        WHERE entity_type = 'ledger_personal_payment'
          AND status IN ('PENDING', 'DEPENDENCY_BLOCKED') AND attempt_count = 0
          AND last_attempt_at IS NULL AND claim_owner IS NULL
          AND lease_expires_at IS NULL AND first_failed_at IS NULL
          AND last_request_id IS NULL;
    `,
  },
  tripInvitationCacheMigration,
  tripInvitationManagementCacheMigration,
  tripPersonManagementMigration,
  tripCoreDocumentDependencyMigration,
  tripInvitationReviewsMigration,
  {
    id: 90,
    name: "trip_deletion_tombstones",
    sql: `
      ALTER TABLE sync_operations ADD COLUMN trip_delete_dispatched_at TEXT;
      CREATE TABLE trip_deletion_tombstones (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        deleted_at TEXT NOT NULL,
        PRIMARY KEY(account_id, trip_id)
      );
    `,
  },
  privateAccountProfileOperationMigration,
  {
    id: 92,
    name: "ledger_household_share_authority",
    sql: `
      ALTER TABLE ledger_household_members ADD COLUMN share_units_verified INTEGER NOT NULL
        DEFAULT 0 CHECK (share_units_verified IN (0, 1));
      UPDATE ledger_sync_cursors SET cursor = NULL
      WHERE EXISTS (
        SELECT 1 FROM ledger_household_members member
        WHERE member.journey_id = ledger_sync_cursors.journey_id
      );
    `,
  },
  {
    id: 93,
    name: "trip_actor_role_observations",
    sql: `
      CREATE TABLE trip_core_actor_role_observations (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        epoch TEXT NOT NULL,
        access_revision INTEGER NOT NULL,
        person_id TEXT,
        role TEXT NOT NULL CHECK(role IN ('OWNER', 'ORGANIZER', 'MEMBER')),
        PRIMARY KEY(account_id, trip_id),
        FOREIGN KEY(account_id, trip_id)
          REFERENCES trip_core_read_certificates(account_id, trip_id) ON DELETE CASCADE
      );
    `,
  },
  {
    id: 94,
    name: "trip_discovery_structured_destinations",
    sql: `
      ALTER TABLE trip_discovery_summaries ADD COLUMN destinations_json TEXT;
      ALTER TABLE trip_discovery_summaries ADD COLUMN metadata_revision INTEGER;
    `,
  },
  {
    id: 95,
    name: "ledger_settlement_member_name_sources",
    sql: `ALTER TABLE ledger_settlements ADD COLUMN member_name_sources_json TEXT;`,
  },
  {
    id: 96,
    name: "local_journey_recap",
    sql: `
      CREATE TABLE local_journey_recaps (
        account_id TEXT NOT NULL,
        trip_id TEXT NOT NULL,
        source_stamp TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        PRIMARY KEY(account_id, trip_id)
      );
      CREATE TRIGGER local_journey_recap_trip_deleted
      AFTER INSERT ON trip_deletion_tombstones
      BEGIN
        DELETE FROM local_journey_recaps WHERE account_id=NEW.account_id AND trip_id=NEW.trip_id;
      END;
      CREATE TRIGGER local_journey_recap_scope_revoked
      AFTER UPDATE OF revoked ON trip_core_scopes WHEN NEW.revoked=1
      BEGIN
        DELETE FROM local_journey_recaps WHERE account_id=NEW.account_id AND trip_id=NEW.trip_id;
      END;
    `,
  },
  {
    id: 97,
    name: "document_managed_copies",
    sql: `
      CREATE TABLE document_managed_copies (
        account_id TEXT NOT NULL, trip_id TEXT NOT NULL, document_id TEXT NOT NULL,
        file_id TEXT NOT NULL UNIQUE, receipt_id TEXT NOT NULL,
        content_version INTEGER NOT NULL, revision INTEGER NOT NULL,
        access_revision INTEGER NOT NULL, byte_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL, verified_at INTEGER NOT NULL,
        pinned INTEGER NOT NULL CHECK(pinned IN (0,1)),
        invalid INTEGER NOT NULL DEFAULT 0 CHECK(invalid IN (0,1)),
        PRIMARY KEY(account_id,trip_id,document_id)
      );
      CREATE TRIGGER document_cache_access_change
      AFTER UPDATE OF revoked,access_revision ON trip_core_scopes
      WHEN NEW.revoked=1 OR NEW.access_revision<>OLD.access_revision
      BEGIN
        UPDATE document_managed_copies SET invalid=1 WHERE account_id=NEW.account_id AND trip_id=NEW.trip_id;
      END;
      CREATE TRIGGER document_cache_trip_deleted
      AFTER INSERT ON trip_deletion_tombstones
      BEGIN
        UPDATE document_managed_copies SET invalid=1 WHERE account_id=NEW.account_id AND trip_id=NEW.trip_id;
      END;
    `,
  },
  {
    id: 98,
    name: "personal_document_directory",
    sql: `
      CREATE TABLE personal_document_directory (
        account_id TEXT NOT NULL, document_id TEXT NOT NULL,
        created_at TEXT NOT NULL, descriptor TEXT NOT NULL,
        PRIMARY KEY(account_id,document_id)
      );
      CREATE INDEX personal_document_order ON personal_document_directory(account_id,created_at DESC,document_id DESC);
    `,
  },
];
