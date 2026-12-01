import { randomUUID } from "node:crypto";
import { createClosedPersistenceGateway, protectedCommands } from "./externalIntegrationPersistence";
import type { CorePgConnection, CorePgLease } from "./tripCoreV2PgStorage";

export function isAiCostGuardEnabled(environment: (key: string) => string | undefined) {
  return (
    environment("AI_COST_GUARD_ENABLED") !== "false" ||
    environment("OTR_DEV_SUPABASE_URL") !== "https://tuqigdxrvrerfewsxqgm.supabase.co"
  );
}

export type UniversalAccountScope = Readonly<{ accountId: string; tripId: string }>;

// The setting is transaction-local and only set by the trusted DEV provider process.
export function universalProviderPgTransaction<T>(
  connection: CorePgConnection,
  costGuardEnabled: boolean,
  work: (lease: CorePgLease) => Promise<T>,
  accountScope?: UniversalAccountScope,
) {
  return universalPgTransaction(connection, async (lease) => {
    if (accountScope) {
      if (!costGuardEnabled) throw Error("UNIVERSAL_FORM_REQUIRES_METERING");
      await lease.query(
        "SELECT pg_catalog.set_config('otr.universal_v3_account_scope', $1, true), pg_catalog.set_config('otr.ai_cost_guard', 'on', true)",
        [`${accountScope.accountId}/${accountScope.tripId}`],
      );
    }
    if (!costGuardEnabled)
      await lease.query(
        "SELECT pg_catalog.set_config('otr.ai_cost_guard', 'off', true)",
        [],
      );
    return work(lease);
  });
}

export function createUniversalTaskPersistenceGateway(
  connection: CorePgConnection,
  accountId: string,
  assertCurrent: () => Promise<void>,
  options: { costGuardEnabled: boolean; assertOpen(): void; accountScope?: UniversalAccountScope },
) {
  return createClosedPersistenceGateway({
    gatewayIdentity: "otr_external_integration_call_gateway",
    now: () => new Date().toISOString(),
    async verify(request) {
      await assertCurrent();
      const stamp = new Date();
      return {
        version: 1,
        principal_kind: "TRUSTED_WORKLOAD",
        verified_actor_id: accountId,
        verified_account_id: accountId,
        verified_client_identity: null,
        verified_external_subject: null,
        verified_environment: "DEV",
        auth_source: "SUPABASE_DEV_USER",
        auth_config_version: 1,
        auth_session_reference: `vault:otr/dev/auth-request/${randomUUID()}`,
        verified_at: stamp.toISOString(),
        expires_at: new Date(stamp.getTime() + 60000).toISOString(),
        revoked: false,
        request_id: request.requestId,
        request_sha256: request.requestSha256,
        command_kind: request.command,
        gateway_identity: "otr_external_integration_call_gateway",
      };
    },
    async execute(kind, context, command) {
      options.assertOpen();
      if (!protectedCommands.includes(kind)) throw Error("UNIVERSAL_COMMAND_FORBIDDEN");
      return universalProviderPgTransaction(connection, options.costGuardEnabled, async (lease) => {
        options.assertOpen();
        return (await lease.query(`SELECT public.${kind}($1::jsonb,$2::jsonb) AS value`, [
          JSON.stringify(context), JSON.stringify(command),
        ])).rows[0]?.value;
      }, options.accountScope);
    },
  });
}

// Reuse the owning connector's mandatory transaction lifecycle. Scope reads take
// FOR SHARE locks in their owning SQL and therefore cannot use READ ONLY.
export function universalPgTransaction<T>(
  connection: CorePgConnection,
  work: (lease: CorePgLease) => Promise<T>,
  readOnly = false,
  assertCurrent?: () => void,
) {
  return connection.withLease(async (lease) => {
    let began = false;
    try {
      assertCurrent?.();
      await lease.query(
        `BEGIN ISOLATION LEVEL READ COMMITTED${readOnly ? " READ ONLY" : ""}`,
      );
      began = true;
      const value = await work(lease);
      assertCurrent?.();
      await lease.query("COMMIT");
      began = false;
      return value;
    } catch (error) {
      if (began)
        try {
          await lease.query("ROLLBACK");
        } catch {
          lease.retire();
        }
      throw error;
    }
  });
}
