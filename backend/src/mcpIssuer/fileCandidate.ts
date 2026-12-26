import { z } from "zod";
import type { IssuerFileGrant } from "../attachments/managed";
import { createPrivateAttachmentRuntime } from "../attachments/runtime";
import type { CorePgConnection } from "../tripCoreV2PgStorage";
import { createLockedGrantDeadline } from "./l3Authority";

type Options = {
  authority: Parameters<typeof createLockedGrantDeadline>[0];
  clientId?: string;
  core: CorePgConnection;
  config: string;
  state: { query(sql: string, args: string[]): Promise<{ rows: unknown[] }> };
};
const link = z.strictObject({ session: z.uuid(), evidence: z.uuid() });
const resource = "https://api-dev.xoery.art/mcp";

// The state pool locates, but never authorizes, the grant. Reuse both
// existing writer locks and Auth continuity in the Core transaction.
export function issuerFileGrant({
  authority,
  clientId,
  state,
}: Pick<Options, "authority" | "clientId" | "state">): IssuerFileGrant {
  const { issuer, pin } = authority;
  if (
    issuer !== "https://mcp-issuer-dev.xoery.art" ||
    authority.authIssuer !== "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1" ||
    pin.policy.resource !== resource ||
    !clientId ||
    !authority.clientIds.includes(clientId)
  )
    throw Error("PRIVATE_FILES_CLOSED");
  const verify = createLockedGrantDeadline(authority);
  return async (db, signal, subject) => {
    signal.throwIfAborted();
    if (subject.clientId !== clientId || subject.policyHash !== pin.policyHash)
      throw Error("PRIVATE_FILES_CLOSED");
    const { rows } = await state.query(
      `select b.session_id as session,b.consent_evidence_id as evidence
      from mcp_oauth_state.grant_bindings b join mcp_oauth_state.artifacts g
      on g.issuer=b.issuer and g.model=b.grant_model and g.lookup_key=b.grant_key
      where b.issuer=$1 and b.resource=$2 and b.client_id=$3 and b.account_id=$4::uuid
      and b.policy_hash=$5 and g.revoked_at is null and g.expires_at>clock_timestamp()
      and g.model='Grant' and (g.issued_at is not null or exists(
       select 1 from mcp_oauth_state.artifacts token
       where token.issuer=g.issuer and token.grant_key=g.lookup_key
       and token.model in ('AccessToken','RefreshToken')))
      and least(b.expires_at_ms,b.identity_expires_at_ms)>extract(epoch from clock_timestamp())*1000 limit 2`,
      [issuer, resource, clientId, subject.accountId, subject.policyHash],
    );
    if (rows.length !== 1) throw Error("PRIVATE_FILES_CLOSED");
    const { session, evidence } = link.parse(rows[0]);
    const expires = await verify(
      {
        accountId: subject.accountId,
        clientId,
        resource,
        managedConsent: {
          sessionId: session,
          evidenceId: evidence,
          policyHash: pin.policyHash,
        },
      },
      signal,
      db,
    );
    if (expires === false) throw Error("PRIVATE_FILES_CLOSED");
    return { session, evidence, expires };
  };
}
export function createIssuerFileCandidate(options: Options) {
  const grant = issuerFileGrant(options);
  const { core, config, clientId, authority } = options;
  if (typeof core?.withLease !== "function" || typeof options.state?.query !== "function")
    throw Error("PRIVATE_FILES_CLOSED");
  const managed = JSON.parse(config)?.managed;
  if (
    !managed ||
    managed.clientId !== clientId ||
    managed.policyHash !== authority.pin.policyHash
  )
    throw Error("PRIVATE_FILES_CLOSED");
  const files = createPrivateAttachmentRuntime(
    core,
    config,
    grant,
  ).privateAttachmentCandidate;
  if (!files) throw Error("PRIVATE_FILES_CLOSED");
  return files;
}
