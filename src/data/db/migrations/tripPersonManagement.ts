export const tripPersonManagementMigration = {
  id: 87,
  name: "trip_person_management_context",
  sql: `
    CREATE TABLE trip_person_management_context (
      account_id TEXT NOT NULL,
      trip_id TEXT NOT NULL,
      person_id TEXT NOT NULL,
      context_json TEXT NOT NULL CHECK (json_valid(context_json)),
      PRIMARY KEY (account_id, trip_id, person_id)
    );
  `,
};
