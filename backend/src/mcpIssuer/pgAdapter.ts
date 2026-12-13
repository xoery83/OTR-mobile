import { AsyncLocalStorage } from "node:async_hooks";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";

import { createMcpIssuerPgGrantBindings, type McpIssuerGrantKey } from "./pgGrantBinding";

const grantModels = new Set([
  "AccessToken",
  "AuthorizationCode",
  "RefreshToken",
  "DeviceCode",
  "BackchannelAuthenticationRequest",
  "PreAuthorizedCode",
]);
const artifacts = "mcp_oauth_state.artifacts";
const bindings = "mcp_oauth_state.grant_bindings";
const connectionRevocations = "mcp_oauth_state.connection_revocations";
type ConnectionTuple = Omit<McpIssuerGrantKey, "grantId">;
const models = new Set([
  "Grant",
  "Session",
  "Interaction",
  "McpBrowserSession",
  "AccessToken",
  "AuthorizationCode",
  "RefreshToken",
  "DeviceCode",
  "BackchannelAuthenticationRequest",
  "PreAuthorizedCode",
  "Client",
  "PushedAuthorizationRequest",
  "RegistrationAccessToken",
  "InitialAccessToken",
  "ReplayDetection",
  "ClientCredentials",
]);
type ArtifactRow = {
  lookup_key: string;
  grant_key: string | null;
  ciphertext: Buffer;
  key_id: string;
  consumed_at: Date | null;
};
type Payload = Record<string, unknown>;

export type McpIssuerPgAdapterOptions = {
  pool: Pool;
  issuer: string;
  indexKey: Buffer;
  dataKeys: ReadonlyMap<string, Buffer>;
  activeDataKeyId: string;
};

export function createMcpIssuerPgAdapter(options: McpIssuerPgAdapterOptions) {
  const { pool, issuer, activeDataKeyId } = options;
  const indexKey = Buffer.from(options.indexKey);
  const dataKeys = new Map(
    [...options.dataKeys].map(([id, key]) => [id, Buffer.from(key)]),
  );
  const activeKey = dataKeys.get(activeDataKeyId);
  if (
    indexKey.length !== 32 ||
    !activeKey ||
    !issuer.startsWith("https://") ||
    [...dataKeys.values()].some(
      (key) => key.length !== 32 || key.equals(indexKey),
    )
  ) {
    throw Error("MCP_ISSUER_STATE_CONFIGURATION_INVALID");
  }
  const connection = new AsyncLocalStorage<{
    client: PoolClient;
    open: boolean;
    exchangeGrantKeys: Set<string>;
  }>();
  async function transaction<T>(work: () => Promise<T>): Promise<T> {
    const current = connection.getStore();
    if (current) {
      if (!current.open) throw Error("MCP_ISSUER_STATE_TRANSACTION_CLOSED");
      return work();
    }
    const client = await pool.connect();
    const lease = { client, open: true, exchangeGrantKeys: new Set<string>() };
    let broken = false;
    try {
      // A waiting exchange must see its predecessor's commit in its next statement.
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query("SET LOCAL statement_timeout = '3000ms'");
      await client.query("SET LOCAL lock_timeout = '2000ms'");
      await client.query(
        "SET LOCAL idle_in_transaction_session_timeout = '5000ms'",
      );
      const value = await connection.run(lease, work);
      lease.open = false;
      try {
        await client.query("COMMIT");
      } catch (error) {
        broken = true;
        throw error;
      }
      return value;
    } catch (error) {
      lease.open = false;
      try {
        await client.query("ROLLBACK");
      } catch {
        broken = true;
      }
      throw error;
    } finally {
      client.release(broken);
    }
  }
  function query<T extends QueryResultRow>(sql: string, values: unknown[]) {
    const current = connection.getStore();
    if (current && !current.open)
      throw Error("MCP_ISSUER_STATE_TRANSACTION_CLOSED");
    return (current?.client ?? pool).query<T>(sql, values);
  }
  function digest(model: string, index: string, id: string) {
    return createHmac("sha256", indexKey)
      .update(JSON.stringify([issuer, model, index, id]))
      .digest("hex");
  }
  function aad(model: string, lookupKey: string, keyId: string) {
    return Buffer.from(JSON.stringify([issuer, model, lookupKey, keyId]));
  }
  function seal(model: string, lookupKey: string, payload: Payload) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", activeKey!, nonce);
    cipher.setAAD(aad(model, lookupKey, activeDataKeyId));
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(payload), "utf8"),
      cipher.final(),
    ]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
  }
  function unseal(model: string, row: ArtifactRow): Payload {
    const key = dataKeys.get(row.key_id);
    if (!key) throw Error("MCP_ISSUER_STATE_KEY_UNAVAILABLE");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      row.ciphertext.subarray(0, 12),
    );
    decipher.setAAD(aad(model, row.lookup_key, row.key_id));
    decipher.setAuthTag(row.ciphertext.subarray(12, 28));
    const json = Buffer.concat([
      decipher.update(row.ciphertext.subarray(28)),
      decipher.final(),
    ]);
    const payload = JSON.parse(json.toString("utf8")) as Payload;
    if (row.consumed_at)
      payload.consumed = Math.floor(row.consumed_at.getTime() / 1000);
    return payload;
  }
  async function lockGrant(grantKey: string) {
    return (
      (
        await query(
          `SELECT 1 FROM ${artifacts} WHERE issuer = $1 AND model = 'Grant' AND lookup_key = $2
        AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR UPDATE`,
          [issuer, grantKey],
        )
      ).rowCount === 1
    );
  }
  async function lockCodeExchange(grantKey: string) {
    const lease = connection.getStore();
    if (!lease?.open)
      throw Error("MCP_ISSUER_STATE_TRANSACTION_REQUIRED");
    if (lease.exchangeGrantKeys.has(grantKey)) return;

    // Serialize exchanges for the exact binding before taking a Grant row lock.
    // Refresh and revoke take only the Grant lock, and never request this lock.
    const result = await query(
      `SELECT pg_advisory_xact_lock(hashtextextended(
         jsonb_build_array('mcp-code-exchange', issuer, account_id, client_id, resource)::text, 0))
       FROM ${bindings} WHERE issuer = $1 AND grant_key = $2`,
      [issuer, grantKey],
    );
    if (result.rowCount === 1) lease.exchangeGrantKeys.add(grantKey);
  }

  async function lockConnectionGeneration({ accountId, clientId, resource }: ConnectionTuple) {
    if (!connection.getStore()?.open)
      throw Error("MCP_ISSUER_STATE_TRANSACTION_REQUIRED");
    const tuple = [issuer, accountId, clientId, resource];
    await query(
      `SELECT pg_advisory_xact_lock(hashtextextended(
         jsonb_build_array('mcp-code-exchange', $1::text, $2::uuid, $3::text, $4::text)::text, 0))`,
      tuple,
    );
    const result = await query<{ generation: string }>(
      `SELECT generation::text FROM ${connectionRevocations}
       WHERE issuer = $1 AND account_id = $2::uuid AND client_id = $3 AND resource = $4`,
      tuple,
    );
    return result.rows[0]?.generation ?? "0";
  }

  async function revokeConnection(
    { accountId, clientId, resource, policyHash }: ConnectionTuple & { policyHash: string },
    signal: AbortSignal,
  ) {
    await transaction(async () => {
      signal.throwIfAborted();
      await query("SELECT mcp_oauth_state.mcp_revoke_connection($1,$2::uuid,$3,$4,$5)", [
        issuer, accountId, clientId, resource, policyHash,
      ]);
      signal.throwIfAborted();
    });
  }

  async function completeCodeExchange({ grantId, accountId, clientId, resource }: McpIssuerGrantKey) {
    const grantKey = digest("Grant", "id", grantId);
    const lease = connection.getStore();
    if (!lease?.open || !lease.exchangeGrantKeys.has(grantKey))
      throw Error("MCP_ISSUER_CODE_EXCHANGE_LOCK_REQUIRED");

    const tuple = [issuer, accountId, clientId, resource, grantKey];
    const issued = await query(
      `UPDATE ${artifacts} AS g SET issued_at = COALESCE(g.issued_at, clock_timestamp())
       FROM ${bindings} AS b
       WHERE b.issuer = $1 AND b.account_id = $2::uuid AND b.client_id = $3
         AND b.resource = $4 AND b.grant_key = $5
         AND g.issuer = b.issuer AND g.model = 'Grant' AND g.lookup_key = b.grant_key
         AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
         AND b.expires_at_ms > extract(epoch FROM clock_timestamp()) * 1000
         AND EXISTS (SELECT 1 FROM ${artifacts} AS token
           WHERE token.issuer = g.issuer AND token.grant_key = g.lookup_key
             AND token.model = 'AccessToken' AND token.revoked_at IS NULL
             AND token.expires_at > clock_timestamp())`,
      tuple,
    );
    if (issued.rowCount !== 1) throw Error("MCP_ISSUER_CODE_EXCHANGE_NOT_ISSUED");

    // A pre-upgrade Grant with an Access or Refresh Token was already issued.
    // A sibling with only an authorization code is still pending.
    await query(
      `WITH retired AS (
        UPDATE ${artifacts} AS g SET revoked_at = clock_timestamp()
        FROM ${bindings} AS b
        WHERE b.issuer = $1 AND b.account_id = $2::uuid AND b.client_id = $3
          AND b.resource = $4 AND b.grant_key <> $5
          AND g.issuer = b.issuer AND g.model = 'Grant' AND g.lookup_key = b.grant_key
          AND g.revoked_at IS NULL AND (
            g.issued_at IS NOT NULL OR EXISTS (
              SELECT 1 FROM ${artifacts} AS token
              WHERE token.issuer = g.issuer AND token.grant_key = g.lookup_key
                AND token.model IN ('AccessToken', 'RefreshToken')
            )
          )
        RETURNING g.lookup_key
      )
      DELETE FROM ${artifacts} AS child USING retired
        WHERE child.issuer = $1 AND child.grant_key = retired.lookup_key`,
      tuple,
    );
  }

  class Adapter {
    constructor(readonly model: string) {
      if (!models.has(model)) throw Error("MCP_ISSUER_STATE_UNKNOWN_MODEL");
    }
    private key(id: string) {
      return digest(this.model, "id", id);
    }
    async upsert(id: string, payload: Payload, expiresIn: number) {
      if (
        !Number.isSafeInteger(expiresIn) ||
        expiresIn < 0 ||
        expiresIn > 90 * 86400
      ) {
        throw Error("MCP_ISSUER_STATE_INVALID_EXPIRY");
      }
      const lookupKey = this.key(id);
      const grantKey =
        grantModels.has(this.model) && typeof payload.grantId === "string"
          ? digest("Grant", "id", payload.grantId)
          : null;
      if (grantModels.has(this.model) && !grantKey)
        throw Error("MCP_ISSUER_STATE_GRANT_REQUIRED");
      await transaction(async () => {
        if (grantKey && !(await lockGrant(grantKey)))
          throw Error("MCP_ISSUER_STATE_GRANT_INACTIVE");
        const uid =
          typeof payload.uid === "string" && this.model === "Session"
            ? digest(this.model, "uid", payload.uid)
            : null;
        const userCode =
          typeof payload.userCode === "string"
            ? digest(this.model, "user_code", payload.userCode)
            : null;
        const result = await query(
          `INSERT INTO ${artifacts} AS stored
            (issuer, model, lookup_key, grant_key, uid_key, user_code_key, key_id, ciphertext, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, clock_timestamp() + $9 * interval '1 second')
           ON CONFLICT (issuer, model, lookup_key) DO UPDATE SET
             uid_key = EXCLUDED.uid_key, user_code_key = EXCLUDED.user_code_key,
             key_id = EXCLUDED.key_id, ciphertext = EXCLUDED.ciphertext, expires_at = EXCLUDED.expires_at
           WHERE stored.grant_key IS NOT DISTINCT FROM EXCLUDED.grant_key
             AND stored.consumed_at IS NULL AND stored.revoked_at IS NULL`,
          [
            issuer,
            this.model,
            lookupKey,
            grantKey,
            uid,
            userCode,
            activeDataKeyId,
            seal(this.model, lookupKey, payload),
            expiresIn,
          ],
        );
        if (result.rowCount !== 1)
          throw Error("MCP_ISSUER_STATE_ARTIFACT_INACTIVE");
      });
    }
    async find(id: string) {
      return this.findBy("lookup_key", this.key(id));
    }
    async findByUid(uid: string) {
      return this.findBy("uid_key", digest(this.model, "uid", uid));
    }
    async findByUserCode(userCode: string) {
      return this.findBy(
        "user_code_key",
        digest(this.model, "user_code", userCode),
      );
    }
    private async findBy(
      index: "lookup_key" | "uid_key" | "user_code_key",
      value: string,
    ) {
      const where = `a.issuer = $1 AND a.model = $2 AND a.${index} = $3`;
      const args = [issuer, this.model, value];
      if (connection.getStore() && grantModels.has(this.model)) {
        const {
          rows: [row],
        } = await query<Pick<ArtifactRow, "grant_key">>(
          `SELECT a.grant_key FROM ${artifacts} a WHERE ${where}`,
          args,
        );
        if (!row?.grant_key) return undefined;
        if (this.model === "AuthorizationCode")
          await lockCodeExchange(row.grant_key);
        if (!(await lockGrant(row.grant_key))) return undefined;
      }
      const {
        rows: [row],
      } = await query<ArtifactRow>(
        `SELECT a.lookup_key, a.grant_key, a.ciphertext, a.key_id, a.consumed_at
           FROM ${artifacts} a
          WHERE ${where} AND a.revoked_at IS NULL AND a.expires_at > clock_timestamp()
            AND (a.grant_key IS NULL OR EXISTS (
              SELECT 1 FROM ${artifacts} g
               WHERE g.issuer = a.issuer AND g.model = 'Grant' AND g.lookup_key = a.grant_key
                 AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
            ))`,
        args,
      );
      return row && unseal(this.model, row);
    }
    async consume(id: string) {
      if (!connection.getStore())
        throw Error("MCP_ISSUER_STATE_TRANSACTION_REQUIRED");
      const result = await query(
        `UPDATE ${artifacts} SET consumed_at = clock_timestamp()
          WHERE issuer = $1 AND model = $2 AND lookup_key = $3 AND consumed_at IS NULL
            AND revoked_at IS NULL AND expires_at > clock_timestamp()`,
        [issuer, this.model, this.key(id)],
      );
      if (result.rowCount !== 1)
        throw Error("MCP_ISSUER_STATE_ARTIFACT_INACTIVE");
    }
    async destroy(id: string) {
      if (this.model === "Grant") {
        return this.revokeByGrantId(id);
      }
      await query(
        `DELETE FROM ${artifacts} WHERE issuer = $1 AND model = $2 AND lookup_key = $3`,
        [issuer, this.model, this.key(id)],
      );
    }
    async revokeByGrantId(grantId: string) {
      const grantKey = digest("Grant", "id", grantId);
      await transaction(async () => {
        await query(
          `UPDATE ${artifacts} SET revoked_at = COALESCE(revoked_at, clock_timestamp())
            WHERE issuer = $1 AND model = 'Grant' AND lookup_key = $2`,
          [issuer, grantKey],
        );
        await query(
          `DELETE FROM ${artifacts} WHERE issuer = $1 AND grant_key = $2`,
          [issuer, grantKey],
        );
      });
    }
  }
  const grantBindings = createMcpIssuerPgGrantBindings({
    issuer,
    grantKey: (grantId) => digest("Grant", "id", grantId),
    query,
    transactionOpen: () => connection.getStore()?.open === true,
    lockGrant,
    async resourceForGrant(grantId, resource, accountId, clientId) {
      const grant = await new Adapter("Grant").find(grantId);
      const resources = grant?.resources as Record<string, unknown> | undefined;
      return (
        !!resources &&
        grant?.accountId === accountId &&
        grant?.clientId === clientId &&
        Object.keys(resources).length === 1 &&
        Object.hasOwn(resources, resource)
      );
    },
  });
  async function pruneExpired(limit = 200) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw Error("MCP_ISSUER_STATE_PRUNE_LIMIT_INVALID");
    }
    return transaction(async () => {
      const result = await query(
        `WITH expired AS (
           SELECT issuer, model, lookup_key FROM ${artifacts}
            WHERE issuer = $1 AND expires_at <= clock_timestamp()
              AND (model <> 'Grant' OR revoked_at IS NULL OR revoked_at <= clock_timestamp() - interval '1 day')
            ORDER BY expires_at
            FOR UPDATE SKIP LOCKED LIMIT $2
         )
         DELETE FROM ${artifacts} a USING expired
          WHERE (a.issuer, a.model, a.lookup_key) = (expired.issuer, expired.model, expired.lookup_key)`,
        [issuer, limit],
      );
      return result.rowCount ?? 0;
    });
  }
  async function lockInteraction(uid: string) {
    if (!connection.getStore()?.open)
      throw Error("MCP_ISSUER_STATE_TRANSACTION_REQUIRED");
    if (!uid) return false;
    const {
      rows: [row],
    } = await query<ArtifactRow>(
      `SELECT lookup_key, grant_key, ciphertext, key_id, consumed_at
         FROM ${artifacts} WHERE issuer = $1 AND model = 'Interaction' AND lookup_key = $2
         AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR UPDATE`,
      [issuer, digest("Interaction", "id", uid)],
    );
    return !!row && unseal("Interaction", row).result === undefined;
  }
  // Run only with issuance and resource access stopped after a snapshot restore.
  async function revokeRestoredIssuerState() {
    return transaction(async () => {
      const result = await query(
        `UPDATE ${artifacts}
            SET revoked_at = clock_timestamp()
          WHERE issuer = $1 AND revoked_at IS NULL`,
        [issuer],
      );
      return result.rowCount ?? 0;
    });
  }
  return {
    Adapter,
    transaction,
    grantBindings,
    completeCodeExchange,
    lockConnectionGeneration,
    revokeConnection,
    async checkIssuanceSchema() {
      await query(`SELECT issued_at FROM ${artifacts} WHERE false`, []);
      await query(`SELECT generation FROM ${connectionRevocations} WHERE false`, []);
      const result = await query<{ allowed: boolean }>(
        `SELECT has_function_privilege(current_user,
           'mcp_oauth_state.mcp_revoke_connection(text,uuid,text,text,text)', 'EXECUTE') AS allowed`,
        [],
      );
      if (result.rows[0]?.allowed !== true) throw Error("MCP_ISSUER_CONNECTION_REVOKE_UNAVAILABLE");
    },
    pruneExpired,
    revokeRestoredIssuerState,
    lockInteraction,
    accessTokenKey: (tokenId: string) => digest("AccessToken", "id", tokenId),
    publicCoreAccountReference(resource: string, tripId: string, readerAccountId: string, accountId: string) {
      // The issuer index key stays in the adapter. This domain cannot match a token or grant index.
      const hex = digest("PublicCoreAccountReferenceV1", "scope",
        JSON.stringify([resource, tripId, readerAccountId, accountId]));
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
    },
  };
}
