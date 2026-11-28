import type { Migration } from "../migrations";
export const coreFlightJourneyMigration: Migration = {
  id: 82,
  name: "core_flight_journey",
  sql: `
CREATE TABLE trip_core_trip_flight_journeys (
 cache_account_id TEXT NOT NULL, mirror_key TEXT NOT NULL,
 id TEXT NOT NULL, trip_id TEXT NOT NULL, revision INTEGER NOT NULL,
 owner_account_id TEXT NOT NULL, visibility TEXT NOT NULL, hidden_at TEXT,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, field_state TEXT NOT NULL,
 member_item_ids TEXT NOT NULL,
 PRIMARY KEY(cache_account_id,trip_id,mirror_key)
);
ALTER TABLE trip_core_read_certificates ADD COLUMN flight_journey_version INTEGER NOT NULL DEFAULT 0;
`,
};
