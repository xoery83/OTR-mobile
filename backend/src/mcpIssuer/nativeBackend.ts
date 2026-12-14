import { createHash } from "node:crypto";
import type { ImportHash } from "../../../src/domain/trip/flightImportReview";
import { createIsolatedAccountProfileBootstrapPort } from "../accountProfileBootstrap";
import { createDevBackendHandler, type BackendDependencies } from "../app";
import { isIsolatedSupabaseUserBearer, protectedSupabaseHosts, type IsolatedSupabasePin } from "../isolatedSupabase";
import { createSupabaseMcpCandidateGateway, type SupabaseDevConfig } from "../supabaseGateway";
import { createCorePgConnection, type CorePgConfig } from "../tripCoreV2PgConnection";
import { createCorePgHttpConnection } from "../tripCoreV2PgHttpConnection";
import { probeCorePgGraphShape } from "../tripCoreV2PgStorage";

export async function createMcpIssuerNativeBackend(options: {
  supabase: Pick<SupabaseDevConfig, "url" | "publishableKey" | "secretKey" | "recoverMcpJourneyCurrencyFollowup" | "atomicLedgerReview" | "onRateDemand">;
  pin: IsolatedSupabasePin & { approvedCoreDatabase: Pick<CorePgConfig, "host" | "port" | "database"> };
  corePg: CorePgConfig;
  owningPorts?: Pick<BackendDependencies, "tripCreatePort" | "tripMetadataV2Port" | "log">;
  colocateMcpCore?: true;
}) {
  const { supabase, pin, corePg, owningPorts } = options;
  const protectedHosts = protectedSupabaseHosts(pin.protectedSupabaseOrigins);
  const coreHost = corePg.host.toLowerCase().replace(/\.$/, "");
  const approved = pin.approvedCoreDatabase;
  if (corePg.host !== approved.host || corePg.port !== approved.port ||
      corePg.database !== approved.database ||
      protectedHosts.some((host) => coreHost === host || coreHost === `db.${host}`))
    throw new TypeError("The Native companion requires the approved isolated Core database.");

  const allowsFirstParty = (bearer: string) =>
    isIsolatedSupabaseUserBearer(bearer, pin.approvedIsolatedAuthIssuer);
  const ordinary = createSupabaseMcpCandidateGateway(supabase, pin);
  const gateway = {
    ...ordinary,
    async validateAccessToken(bearer: string) {
      return allowsFirstParty(bearer) ? ordinary.validateAccessToken(bearer) : null;
    },
    ...(ordinary.validatePublicationAccessToken && {
      validatePublicationAccessToken: async (bearer: string, signal: AbortSignal) =>
        allowsFirstParty(bearer)
          ? ordinary.validatePublicationAccessToken!(bearer, signal)
          : { disposition: "REJECTED" as const },
    }),
  };
  const accountProfileBootstrapPort = createIsolatedAccountProfileBootstrapPort(supabase, pin);
  const connection = createCorePgConnection(corePg, true);
  try {
    await connection.withLease(async (lease) => {
      try {
        await lease.query("BEGIN READ ONLY");
        const { rows } = await lease.query(
          `SELECT session_user = 'otr_trip_core_v2_gateway'
              AND current_user = session_user
              AND current_database() = $1
              AND has_table_privilege('public.trip_core_read_state', 'SELECT')
              AND has_function_privilege('public.trip_sustained_core_read_scope_allowed(uuid,uuid)', 'EXECUTE')
              AND has_function_privilege('public.trip_core_lock_actor_scope(uuid,uuid)', 'EXECUTE')
              AND has_function_privilege('public.trip_core_read_person_bindings(uuid,uuid)', 'EXECUTE')
              AND coalesce(has_function_privilege(
                to_regprocedure('public.trip_core_member_access(uuid,uuid,text,jsonb)'), 'EXECUTE'
              ), false) AS ready`,
          [corePg.database],
        );
        if (rows.length !== 1 || rows[0].ready !== true)
          throw Error("NATIVE_CANDIDATE_CORE_READER_UNAVAILABLE");
        if (options.colocateMcpCore) {
          const writer = await lease.query(
            `SELECT has_schema_privilege('mcp_oauth_state', 'USAGE')
                AND coalesce(has_function_privilege(to_regprocedure(
                  'mcp_oauth_state.mcp_issuer_lock_write_binding(text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint)'
                ), 'EXECUTE'), false)
                AND coalesce(has_function_privilege(to_regprocedure(
                  'mcp_oauth_state.mcp_issuer_lock_write_consent(text,uuid,text,uuid,uuid,text,text,text)'
                ), 'EXECUTE'), false)
                AND coalesce(has_function_privilege(to_regprocedure(
                  'public.trip_sustained_core_capabilities(uuid,uuid)'
                ), 'EXECUTE'), false) AS ready`,
          );
          if (writer.rows.length !== 1 || writer.rows[0].ready !== true)
            throw Error("MCP_CANDIDATE_CORE_AUTHORITY_UNAVAILABLE");
        }
        await lease.query("SELECT trip_id,epoch,revision,access_revision FROM public.trip_core_read_state LIMIT 0");
        await lease.query("SET LOCAL ROLE otr_trip_core_v2_writer");
        await probeCorePgGraphShape(lease);
        await lease.query("COMMIT");
      } catch (error) {
        try {
          await lease.query("ROLLBACK");
        } catch {
          lease.retire();
        }
        throw error;
      }
    });
    const hash: ImportHash = async (bytes) => createHash("sha256").update(bytes).digest("hex");
    const coreConnection = createCorePgHttpConnection(
      connection,
      hash,
      undefined,
      { sustainedDev: true, ...(options.colocateMcpCore && { candidateNativeManual: true }) },
      undefined,
      { memberAccess: true },
    );
    const handle = createDevBackendHandler({
      gateway,
      accountProfileBootstrapPort,
      coreConnection,
      tripCreatePort: owningPorts?.tripCreatePort,
      tripMetadataV2Port: owningPorts?.tripMetadataV2Port,
      log: owningPorts?.log,
    });
    const mcpCoreConnection = options.colocateMcpCore
      ? createCorePgHttpConnection(connection, hash, undefined, { sustainedDev: true, betaLifecycle: true })
      : undefined;
    return { handle, mcpCoreConnection, close: () => connection.close() };
  } catch (error) {
    await connection.close();
    throw error;
  }
}
