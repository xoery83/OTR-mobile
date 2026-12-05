export const hasNoCoreRevocation = (account: string, journey: string) => `NOT EXISTS (
  SELECT 1 FROM trip_core_scopes core
  WHERE core.account_id = ${account} AND core.trip_id = ${journey} AND core.revoked = 1
)`;
