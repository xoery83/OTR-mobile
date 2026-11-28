import type { Migration } from "../migrations";

export const manualFormDocumentsMigration: Migration = {
  id: 83,
  name: "manual_form_local_documents",
  sql: `
CREATE TABLE manual_form_item_documents (
  account_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  title TEXT NOT NULL,
  media_type TEXT NOT NULL,
  byte_count INTEGER NOT NULL,
  PRIMARY KEY(account_id, trip_id, item_id, sha256)
);`,
};
