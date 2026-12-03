export const tripInvitationCacheMigration = {
  id: 85,
  name: "trip_invitation_sharing_cache",
  sql: `
    CREATE TABLE trip_invitation_sharing_cache (
      account_id TEXT NOT NULL,
      trip_id TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991),
      status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED', 'EXPIRED')),
      invite_id TEXT NOT NULL,
      issue_operation_id TEXT NOT NULL,
      expires_at TEXT,
      max_uses INTEGER CHECK (max_uses BETWEEN 1 AND 2147483647),
      url TEXT,
      retired_invite_id TEXT,
      needs_refresh INTEGER NOT NULL DEFAULT 0 CHECK (needs_refresh IN (0,1)),
      CHECK (needs_refresh=1 AND url IS NULL OR
        needs_refresh=0 AND (status='OPEN' AND url IS NOT NULL OR status<>'OPEN' AND url IS NULL)),
      PRIMARY KEY (account_id, trip_id)
    );
  `,
};

export const tripInvitationManagementCacheMigration = {
  id: 86,
  name: "trip_invitation_management_cache",
  sql: `
    CREATE TABLE trip_invitation_sharing_cache_next (
      account_id TEXT NOT NULL,
      trip_id TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991),
      status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED', 'EXPIRED')),
      invite_id TEXT NOT NULL,
      issue_operation_id TEXT NOT NULL,
      expires_at TEXT,
      max_uses INTEGER CHECK (max_uses BETWEEN 1 AND 2147483647),
      url TEXT,
      retired_invite_id TEXT,
      needs_refresh INTEGER NOT NULL DEFAULT 0 CHECK (needs_refresh IN (0,1)),
      CHECK (url IS NULL OR (status='OPEN' AND needs_refresh=0)),
      PRIMARY KEY (account_id, trip_id)
    );
    INSERT INTO trip_invitation_sharing_cache_next (
      account_id, trip_id, revision, status, invite_id, issue_operation_id,
      expires_at, max_uses, url, retired_invite_id, needs_refresh
    )
    SELECT account_id, trip_id, revision, status, invite_id, issue_operation_id,
      expires_at, max_uses, url, retired_invite_id, needs_refresh
      FROM trip_invitation_sharing_cache;
    DROP TABLE trip_invitation_sharing_cache;
    ALTER TABLE trip_invitation_sharing_cache_next RENAME TO trip_invitation_sharing_cache;
  `,
};
