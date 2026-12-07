// Appended after existing Import/Parent migrations; their historical IDs remain unchanged.
export const privateAccountProfileMigration = {
  id: 80,
  name: "account_private_profile_local",
  sql: `
CREATE TABLE account_private_profile_local (
 account_id TEXT PRIMARY KEY NOT NULL,
 accepted_snapshot_json TEXT CHECK(accepted_snapshot_json IS NULL OR json_valid(accepted_snapshot_json)),
 draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),
 updated_at TEXT NOT NULL
);
`,
};

// Existing private drafts stay local until an explicit Profile save stages an operation.
export const privateAccountProfileOperationMigration = {
  id: 91,
  name: "account_private_profile_operation",
  sql: `
ALTER TABLE account_private_profile_local ADD COLUMN pending_operation_json TEXT
 CHECK(pending_operation_json IS NULL OR json_valid(pending_operation_json));
`,
};
