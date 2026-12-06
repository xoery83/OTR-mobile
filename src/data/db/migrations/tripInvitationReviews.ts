export const tripInvitationReviewsMigration = {
  id: 89,
  name: "trip_invitation_review_summary",
  sql: `
    CREATE TABLE trip_invitation_review_summary (
      account_id TEXT NOT NULL,
      trip_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL CHECK (typeof(expires_at)='integer' AND expires_at>0),
      PRIMARY KEY (account_id, trip_id, request_id)
    );
  `,
};
