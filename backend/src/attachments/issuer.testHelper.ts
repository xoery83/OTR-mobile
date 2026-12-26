import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { createMcpIssuerPgGrantBindings } from "../mcpIssuer/pgGrantBinding";
import type { createIssuerFileCandidate } from "../mcpIssuer/fileCandidate";

export async function seedFileIssuer(
  pool: Pool,
  input: {
    accountId: string;
    clientId: string;
    sessionId: string;
    evidenceId: string;
    policyHash: string;
    expiresAt: number;
  },
): Promise<Parameters<typeof createIssuerFileCandidate>[0]["authority"]> {
  const { accountId, clientId, sessionId, evidenceId, policyHash, expiresAt } = input;
  const issuer = "https://mcp-issuer-dev.xoery.art",
    resource = "https://api-dev.xoery.art/mcp",
    authIssuer = "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1";
  const policy = {
    id: "otr.beta",
    version: "risk-1.1",
    resource,
    permissions: ["otr.trip.delete"],
    business_scopes: ["otr.trips.read", "otr.trips.write"] as [
      "otr.trips.read",
      "otr.trips.write",
    ],
    allow_reuse: false,
    grant_ttl_seconds: 60,
  };
  await pool.query(`
 do $$begin if current_database()<>'otr_attachment_fixture_v21' or inet_server_addr() is not null then raise exception 'ISOLATED_ONLY'; end if; end$$;
 create schema mcp_oauth_state;
 create table mcp_oauth_state.grant_bindings(
 issuer text,resource text,client_id text,account_id uuid,session_id uuid,consent_evidence_id uuid,
 grant_key text,grant_model text,policy_hash text,scope text,auth_issuer text,auth_session_id uuid,
 authenticated_at_ms bigint,login_expires_at_ms bigint,identity_expires_at_ms bigint,expires_at_ms bigint);
 create table mcp_oauth_state.artifacts(issuer text,lookup_key text,model text,expires_at timestamptz,revoked_at timestamptz,issued_at timestamptz,grant_key text);
 alter table public.otr_mcp_managed_consents add column native_snapshot jsonb;
 `);
  const locks = await readFile("backend/src/mcpIssuer/writeAuthority.sql", "utf8");
  await pool.query(
    locks.replaceAll(
      ", otr_trip_metadata_gateway, otr_trip_create_gateway, otr_mcp_operation_approval_gateway;",
      ";",
    ),
  );
  const snapshot = { accountId, issuer, clientId, sessionId };
  await pool.query(
    `insert into public.otr_mcp_managed_consents(id,session_key,oauth_session,policy,state,consent_expires_at,native_snapshot) values
 ($1,$2,$3,'{}','SESSION_OPEN',to_timestamp($4/1000.0),null),
 ($5,null,$3,$6,'APPROVED',to_timestamp($4/1000.0),$3)`,
    [
      randomUUID(),
      accountId + ":" + sessionId,
      snapshot,
      expiresAt,
      evidenceId,
      { policyId: policy.id, policyVersion: policy.version, policyHash },
    ],
  );
  await pool.query(
    `insert into mcp_oauth_state.artifacts values($1,repeat('c',64),'Grant',to_timestamp($2/1000.0),null)`,
    [issuer, expiresAt],
  );
  await pool.query(
    `insert into mcp_oauth_state.grant_bindings values($1,$2,$3,$4,$5,$6,repeat('c',64),'Grant',$7,'openid offline_access',$8,$9,$10,$11,$11,$11)`,
    [
      issuer,
      resource,
      clientId,
      accountId,
      sessionId,
      evidenceId,
      policyHash,
      authIssuer,
      randomUUID(),
      Date.now() - 5000,
      expiresAt,
    ],
  );
  const grants = createMcpIssuerPgGrantBindings({
    issuer,
    query: (sql, args) => pool.query(sql, args),
    grantKey: () => {
      throw Error("unexpected raw grant");
    },
    transactionOpen: () => false,
    lockGrant: async () => false,
    resourceForGrant: async () => false,
  });
  return {
    issuer,
    authIssuer,
    clientIds: [clientId],
    pin: {
      contractVersion: 1,
      policy,
      policyHash,
      identityScopes: ["openid", "offline_access"],
    },
    readGrant: grants.readByConsent,
    readConsent: async () => ({
      ...snapshot,
      evidenceId,
      policyHash,
      policyId: policy.id,
      policyVersion: policy.version,
      expiresAt,
    }),
    checkIdentity: async () => "ACTIVE",
  };
}
