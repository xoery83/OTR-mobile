import type { MigrationDatabase } from "../db/migrationRunner";

// Layout compatibility only. Callers still require their existing row/file inventory.
export function isKnownGuestSqliteSchema(
  database: Pick<MigrationDatabase, "getFirstAsync">,
  version: number,
) {
  return isKnownGuestSqliteLayout(database, version, [91, 92, 93, 94, 95, 96, 97, 98].includes(version));
}

async function isKnownGuestSqliteLayout(
  database: Pick<MigrationDatabase, "getFirstAsync">,
  version: number,
  hasPrivateProfileOperation: boolean,
): Promise<boolean> {
  if (version === 98) {
    if (!(await isKnownGuestSqliteLayout(database, 97, hasPrivateProfileOperation))) return false;
    const marker = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM pragma_table_info('personal_document_directory')
      WHERE EXISTS (SELECT 1 FROM schema_migrations WHERE id=98 AND name='personal_document_directory')
        AND "notnull"=1 AND type='TEXT' AND (
          (name='account_id' AND pk=1) OR (name='document_id' AND pk=2)
          OR (name IN ('descriptor','created_at') AND pk=0))
    `);
    return marker?.n === 4;
  }
  if (version === 97) {
    if (!(await isKnownGuestSqliteLayout(database, 96, hasPrivateProfileOperation))) return false;
    const marker = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM pragma_table_info('document_managed_copies')
      WHERE EXISTS (SELECT 1 FROM schema_migrations WHERE id=97 AND name='document_managed_copies')
        AND "notnull"=1 AND (
          (type='TEXT' AND ((name='account_id' AND pk=1) OR (name='trip_id' AND pk=2)
            OR (name='document_id' AND pk=3) OR (name IN ('file_id','receipt_id','sha256') AND pk=0)))
          OR (type='INTEGER' AND pk=0 AND name IN
            ('content_version','revision','access_revision','byte_size','verified_at','pinned','invalid')))
    `);
    return marker?.n === 13;
  }
  if (version === 96) {
    if (!(await isKnownGuestSqliteLayout(database, 95, hasPrivateProfileOperation))) return false;
    const marker = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM pragma_table_info('local_journey_recaps')
      WHERE EXISTS (
        SELECT 1 FROM schema_migrations WHERE id=96 AND name='local_journey_recap'
      )
        AND type='TEXT' AND "notnull"=1
        AND ((name='account_id' AND pk=1) OR (name='trip_id' AND pk=2)
          OR (name IN ('source_stamp','snapshot_json') AND pk=0))
    `);
    return marker?.n === 4;
  }
  if (version === 95) {
    if (!(await isKnownGuestSqliteLayout(database, 94, hasPrivateProfileOperation))) return false;
    const marker = await database.getFirstAsync<{ valid: number }>(`
      SELECT 1 AS valid FROM schema_migrations
      WHERE id=95 AND name='ledger_settlement_member_name_sources'
        AND EXISTS (
          SELECT 1 FROM pragma_table_info('ledger_settlements')
          WHERE name='member_name_sources_json' AND type='TEXT' AND "notnull"=0
            AND pk=0 AND dflt_value IS NULL
        )
    `);
    return marker?.valid === 1 && !(await database.getFirstAsync(
      "SELECT 1 FROM ledger_settlements WHERE member_name_sources_json IS NOT NULL LIMIT 1",
    ));
  }
  if (version === 94) {
    if (!(await isKnownGuestSqliteLayout(database, 93, hasPrivateProfileOperation))) return false;
    const marker = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM pragma_table_info('trip_discovery_summaries')
      WHERE EXISTS (
        SELECT 1 FROM schema_migrations WHERE id=94 AND name='trip_discovery_structured_destinations'
      )
        AND "notnull"=0 AND pk=0 AND dflt_value IS NULL
        AND ((name='destinations_json' AND type='TEXT')
          OR (name='metadata_revision' AND type='INTEGER'))
    `);
    return marker?.n === 2 && !(await database.getFirstAsync(
      "SELECT 1 FROM trip_discovery_summaries LIMIT 1",
    ));
  }
  if (version === 93) {
    if (!(await isKnownGuestSqliteLayout(database, 92, hasPrivateProfileOperation))) return false;
    const marker = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM pragma_table_info('trip_core_actor_role_observations')
      WHERE EXISTS (SELECT 1 FROM schema_migrations WHERE id=93 AND name='trip_actor_role_observations')
        AND (SELECT COUNT(*) FROM pragma_table_info('trip_core_actor_role_observations'))=6
        AND ((name='account_id' AND type='TEXT' AND "notnull"=1 AND pk=1)
          OR (name='trip_id' AND type='TEXT' AND "notnull"=1 AND pk=2)
          OR (name IN ('epoch','role') AND type='TEXT' AND "notnull"=1 AND pk=0)
          OR (name='access_revision' AND type='INTEGER' AND "notnull"=1 AND pk=0)
          OR (name='person_id' AND type='TEXT' AND "notnull"=0 AND pk=0))
    `);
    return marker?.n === 6 && !(await database.getFirstAsync(
      "SELECT 1 FROM trip_core_actor_role_observations LIMIT 1",
    ));
  }
  if (version === 92) {
    if (!(await isKnownGuestSqliteLayout(database, 91, hasPrivateProfileOperation))) return false;
    const marker = await database.getFirstAsync<{ valid: number }>(`
      SELECT 1 AS valid FROM schema_migrations WHERE id=92 AND name='ledger_household_share_authority'
      AND EXISTS (
        SELECT 1 FROM pragma_table_info('ledger_household_members')
        WHERE name='share_units_verified' AND type='INTEGER' AND "notnull"=1 AND dflt_value='0'
      )
    `);
    return marker?.valid === 1;
  }
  if (version === 91) {
    const marker = await database.getFirstAsync<{ present: number }>(`
      SELECT 1 AS present FROM schema_migrations
      WHERE id=91 AND name='account_private_profile_operation'
    `);
    return marker?.present === 1 &&
      isKnownGuestSqliteLayout(database, 90, hasPrivateProfileOperation);
  }
  if (version === 90) {
    if (!(await isKnownGuestSqliteLayout(database, 84, hasPrivateProfileOperation))) return false;
    const marker = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM pragma_table_info('trip_deletion_tombstones')
      WHERE EXISTS (SELECT 1 FROM schema_migrations WHERE id=90 AND name='trip_deletion_tombstones')
        AND EXISTS (
          SELECT 1 FROM schema_migrations WHERE id=89 AND name='trip_invitation_review_summary'
        )
        AND ((name='account_id' AND type='TEXT' AND "notnull"=1 AND pk=1)
          OR (name='trip_id' AND type='TEXT' AND "notnull"=1 AND pk=2)
          OR (name='deleted_at' AND type='TEXT' AND "notnull"=1 AND pk=0))
    `);
    return marker?.n === 3;
  }
  if (version === 84) {
    if (!(await isKnownGuestSqliteLayout(database, 83, hasPrivateProfileOperation))) return false;
    const registered = await database.getFirstAsync<{ valid: number }>(`
      SELECT 1 AS valid FROM schema_migrations WHERE id=84 AND name='personal_payment_dispatch'
      AND EXISTS (
        SELECT 1 FROM pragma_table_info('sync_operations')
        WHERE name='personal_payment_wire_json' AND type='TEXT' AND "notnull"=0 AND pk=0
      )`);
    return registered?.valid === 1;
  }
  if (version === 83) {
    if (!(await isKnownGuestSqliteLayout(database, 82, hasPrivateProfileOperation))) return false;
    const registered = await database.getFirstAsync<{ valid: number }>(`
      SELECT 1 AS valid FROM schema_migrations WHERE id=83 AND name='manual_form_local_documents'
      AND EXISTS (
        SELECT 1 FROM pragma_table_info('manual_form_item_documents')
        WHERE name='sha256' AND type='TEXT' AND "notnull"=1 AND pk=4
      )`);
    return registered?.valid === 1;
  }
  if (version === 82) {
    if (!(await isKnownGuestSqliteLayout(database, 81, hasPrivateProfileOperation))) return false;
    const registered = await database.getFirstAsync<{ valid: number }>(`
      SELECT 1 AS valid FROM schema_migrations WHERE id=82 AND name='core_flight_journey'
      AND EXISTS (
        SELECT 1 FROM pragma_table_info('trip_core_read_certificates')
        WHERE name='flight_journey_version' AND type='INTEGER' AND "notnull"=1 AND dflt_value='0'
      )
      AND EXISTS (
        SELECT 1 FROM pragma_table_info('trip_core_trip_flight_journeys')
        WHERE name='member_item_ids' AND type='TEXT' AND "notnull"=1
      )`);
    return registered?.valid === 1;
  }
  if (version === 81) {
    if (!(await isKnownGuestSqliteLayout(database, 80, hasPrivateProfileOperation))) return false;
    const registration = await database.getFirstAsync<{ name: string }>(
      "SELECT name FROM schema_migrations WHERE id=81",
    );
    if (registration?.name !== "trip_core_transport_identity") return false;
    const layout = await database.getFirstAsync<{ n: number }>(`
      WITH expected(name,type,required,pk) AS (VALUES
        ('cache_account_id','TEXT',1,1),('mirror_key','TEXT',1,3),
        ('event_id','TEXT',1,0),('trip_id','TEXT',1,2),
        ('service_key','TEXT',1,0),('transport_subtype','TEXT',1,0),('attribution','TEXT',1,0),
        ('operator_namespace','TEXT',0,0),('operator_issuer','TEXT',0,0),
        ('operator_value','TEXT',0,0),('operator_literal','TEXT',0,0),
        ('service_number','TEXT',0,0),('service_literal','TEXT',0,0),
        ('codeshare_operating_key','TEXT',0,0),('identity_state','TEXT',0,0))
      SELECT COUNT(*) AS n FROM pragma_table_info('trip_core_itinerary_transport_services') AS actual
      JOIN expected ON actual.name=expected.name AND actual.type=expected.type
        AND actual."notnull"=expected.required AND actual.pk=expected.pk
      WHERE (SELECT COUNT(*) FROM pragma_table_info('trip_core_itinerary_transport_services'))=15`);
    return layout?.n === 15;
  }
  if (version === 80) {
    if (!(await isKnownGuestSqliteLayout(database, 79, hasPrivateProfileOperation))) return false;
    const registration = await database.getFirstAsync<{ name: string }>(
      "SELECT name FROM schema_migrations WHERE id=80",
    );
    if (registration?.name !== "account_private_profile_local") return false;
    const table = await database.getFirstAsync<{ present: number }>(
      "SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='account_private_profile_local'",
    );
    if (table?.present !== 1) return false;
    const columnCount = hasPrivateProfileOperation ? 5 : 4;
    const columns = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM pragma_table_info('account_private_profile_local')
      WHERE (SELECT COUNT(*) FROM pragma_table_info('account_private_profile_local'))=${columnCount} AND (
        (cid=0 AND name='account_id' AND type='TEXT' AND "notnull"=1 AND pk=1) OR
        (cid=1 AND name='accepted_snapshot_json' AND type='TEXT' AND "notnull"=0 AND pk=0) OR
        (cid=2 AND name='draft_json' AND type='TEXT' AND "notnull"=1 AND pk=0) OR
        (cid=3 AND name='updated_at' AND type='TEXT' AND "notnull"=1 AND pk=0) OR
        (cid=4 AND name='pending_operation_json' AND type='TEXT' AND "notnull"=0 AND pk=0 AND dflt_value IS NULL))`);
    return columns?.n === columnCount;
  }
  if (version === 74) return true;
  if (version === 79) {
    const registered = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM schema_migrations WHERE
      (id=75 AND name='capture_photo_import_decisions') OR
      (id=76 AND name IN ('capture_file_png_photo_decisions','server_parent_metadata_confirmations')) OR
      (id=77 AND name='trip_core_local_document_metadata') OR
      (id=78 AND name='capture_v3_photo_decisions') OR
      (id=79 AND name='server_parent_metadata_confirmations')`);
    const tables = await database.getFirstAsync<{ n: number }>(`
      SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN
      ('capture_photo_import_decisions','local_trip_metadata_confirmations','trip_core_trip_operational_documents')`);
    return registered?.n === 5 && tables?.n === 3;
  }
  if (version !== 75) return false;
  return (
    (
      await database.getFirstAsync<{ name: string }>(
        "SELECT name FROM schema_migrations WHERE id=75",
      )
    )?.name === "capture_photo_import_decisions" &&
    (
      await database.getFirstAsync<{ present: number }>(
        "SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='capture_photo_import_decisions'",
      )
    )?.present === 1
  );
}
