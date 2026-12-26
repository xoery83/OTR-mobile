import {
  createRequestBoundary,
  readBoundedBytes,
} from "../../../src/data/api/requestBoundary";
import { z } from "zod";
import type { McpAuthorization } from "../../../mcp/server";
import type { ManagedFiles } from "../../../mcp/managedAttachmentConsent";
import type { CorePgLease } from "../tripCoreV2PgStorage";
import { intentDigest, type Transaction } from "./catalog";
import type { createFileTools } from "./archive";
import { createPlatformDownload } from "./platform";

const issuer = "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1";
const resource = "https://api-dev.xoery.art/mcp";
const version = "otr.mcp.attachments/2.1";
const sha = z.string().regex(/^[0-9a-f]{64}$/);
const uuid = z.uuid();
const permission = z.enum(["otr.files.read", "otr.files.write"]);
const scopes = z
  .array(permission)
  .max(2)
  .refine((a) => new Set(a).size === a.length);
const decision = z.strictObject({
  version: z.literal(version),
  operationId: uuid,
  tripId: uuid,
  clientId: uuid,
  evidenceId: uuid,
  expectedGeneration: z.number().int().nonnegative().safe(),
  scopes,
});
export const managedFileConfig = z.strictObject({
  accountId: uuid,
  tripId: uuid,
  clientId: uuid,
  policyHash: sha,
  expiresAt: z.number().int().positive().safe(),
  windowUnits: z.number().int().positive().safe(),
  origins: z
    .array(
      z.strictObject({
        host: z.string().regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/),
        pins: z.array(z.ipv4()).min(1).max(64),
      }),
    )
    .min(1)
    .max(8),
});
type Config = z.infer<typeof managedFileConfig>;
type Evidence = Parameters<ManagedFiles["readDecision"]>[0];
const binding = z.object({
  evidence: uuid,
  session: uuid,
  expires: z.coerce.number().int().positive().safe(),
});
const effectBase = z.strictObject({
  actor: z.strictObject({
    account: uuid,
    client: uuid,
    consent: z.number().int().positive().safe(),
  }),
  file: z.strictObject({
    environment: z.literal("shared-dev"),
    kind: z.literal("TRIP"),
    id: uuid,
    domain: z.literal("DOCUMENT"),
    resource: uuid,
    version: z.literal(1),
    role: z.literal("ORIGINAL"),
    spec: z.literal("original"),
  }),
  operation: uuid,
  max: z.literal(12582912),
  mediaType: z.literal("application/pdf"),
});
const staged = effectBase.extend({
  stage: sha,
  purpose: z.literal("ARCHIVE_SYNTHETIC_HOTEL_PDF"),
});
const saved = effectBase.extend({
  stagedRef: uuid,
  sha256: sha,
  byteSize: z.number().int().positive().max(10485760),
  dest: z.strictObject({
    title: z.string().min(1).max(200),
    links: z
      .array(
        z.strictObject({
          itemId: uuid,
          revision: z.number().int().positive().safe(),
        }),
      )
      .max(6)
      .refine((a) => new Set(a.map((l) => l.itemId)).size === a.length),
  }),
  visibility: z.literal("PRIVATE"),
});
function deny(): never {
  throw Error("FILE_ADMISSION_CLOSED");
}
export type IssuerFileGrant = (
  db: CorePgLease,
  signal: AbortSignal,
  subject: Pick<Config, "accountId" | "clientId" | "policyHash">,
) => Promise<z.infer<typeof binding>>;
export function managedFileAuthority(
  transaction: Transaction,
  config: Config,
  issuerGrant?: IssuerFileGrant,
) {
  const { accountId, tripId, clientId, policyHash } = managedFileConfig.parse(config);
  const keys = [accountId, clientId, tripId];
  // Serialize decisions and commits for one QA subject. Hold the same session and
  // approval rows used by managed Consent through the committing transaction.
  async function current(db: CorePgLease, signal: AbortSignal) {
    signal.throwIfAborted();
    if (config.expiresAt <= Date.now()) deny();
    await db.query("select pg_advisory_xact_lock(hashtextextended($1,21))", [
      keys.join(":"),
    ]);
    await db.query("SET LOCAL ROLE otr_trip_core_v2_gateway");
    const { rows } = issuerGrant
      ? { rows: [await issuerGrant(db, signal, { accountId, clientId, policyHash })] }
      : await db.query(
          `select a.id evidence,a.oauth_session->>'sessionId' as session,
      floor(extract(epoch from a.consent_expires_at)*1000)::bigint as expires
      from public.otr_mcp_managed_consents a
      join public.otr_mcp_managed_consents s on s.session_key=$1||':'||(a.oauth_session->>'sessionId')
      and s.state='SESSION_OPEN' and s.oauth_session->>'issuer' is null
      where a.state='APPROVED' and a.consent_expires_at>clock_timestamp()
      and a.oauth_session->>'accountId'=$1 and a.oauth_session->>'clientId'=$2
      and a.policy->>'policyHash'=$3 and a.oauth_session->>'issuer'=$4 limit 2 for share of a,s`,
          [accountId, clientId, policyHash, issuer],
        );
    await db.query("SET LOCAL ROLE otr_trip_core_v2_writer");
    if (rows.length !== 1) deny();
    const auth = binding.parse(rows[0]);
    const last = (
      await db.query(
        `select generation,scopes,evidence_id,policy_hash,operation_id,
      floor(extract(epoch from valid_until)*1000)::bigint as deadline,
      valid_until>clock_timestamp() as live from otr_attachment.file_decisions
      where account_id=$1 and client_id=$2 and trip_id=$3 order by generation desc limit 1`,
        keys,
      )
    ).rows[0];
    const allowed =
      last?.evidence_id === auth.evidence &&
      last?.policy_hash === policyHash &&
      last.live === true &&
      Number(last.deadline) > Date.now()
        ? scopes.parse(last.scopes)
        : [];
    const generation = z.coerce
      .number()
      .int()
      .nonnegative()
      .safe()
      .parse(last?.generation ?? 0);
    signal.throwIfAborted();
    const issuanceLimit = Math.min(config.expiresAt, auth.expires);
    const expiresAt = allowed.length
      ? Math.min(issuanceLimit, Number(last.deadline))
      : issuanceLimit;
    if (expiresAt <= Date.now()) deny();
    return {
      generation,
      issuanceLimit,
      scopes: allowed,
      evidenceId: auth.evidence,
      sessionId: auth.session,
      expiresAt,
      lastOperation: last?.operation_id ?? null,
    };
  }
  const firstParty: NonNullable<ManagedFiles["firstParty"]> = async (request, actor) => {
    const headers = {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    };
    try {
      if (
        !actor ||
        actor.accountId !== accountId ||
        !actor.clientIds.includes(clientId) ||
        new URL(request.url).search ||
        request.headers.has("origin") ||
        !["GET", "POST"].includes(request.method)
      )
        deny();
      const cutoff = z.number().int().positive().safe().parse(actor.loginExpiresAt);
      const checkLogin = () => {
        request.signal.throwIfAborted();
        if (Date.now() >= cutoff) deny();
      };
      checkLogin();
      let change: z.infer<typeof decision> | null = null;
      if (request.method === "POST") {
        if (
          request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
          request.headers.has("content-encoding")
        )
          deny();
        const boundary = createRequestBoundary(
          Math.min(5000, cutoff - Date.now()),
          request.signal,
          checkLogin,
        );
        try {
          const bytes = await readBoundedBytes(request, 2048, boundary);
          change = decision.parse(
            JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
          );
        } finally {
          boundary.close();
        }
      }
      const result = await transaction(async (db) => {
        const before = await current(db, request.signal);
        checkLogin();
        if (change) {
          if (
            change.clientId !== clientId ||
            change.tripId !== tripId ||
            change.evidenceId !== before.evidenceId
          )
            deny();
          if (change.scopes.length && !issuerGrant) {
            const grantedAt = z.iso.datetime({ offset: true }).parse(actor.grantedAt);
            await db.query("SET LOCAL ROLE otr_trip_core_v2_gateway");
            const active = await db.query(
              `select public.mcp_managed_connection_is_current(
              $1::uuid,$2::uuid,$3::text,$4::text,$5::timestamptz) as ok`,
              [accountId, clientId, issuer, policyHash, grantedAt],
            );
            await db.query("SET LOCAL ROLE otr_trip_core_v2_writer");
            if (active.rows[0]?.ok !== true) deny();
          }
          const args = [
            ...keys,
            before.evidenceId,
            policyHash,
            change.operationId,
            change.expectedGeneration,
            [...change.scopes].sort(),
          ];
          const prior = await db.query(
            `select generation from otr_attachment.file_decisions where
            account_id=$1 and client_id=$2 and trip_id=$3 and evidence_id=$4 and policy_hash=$5
            and operation_id=$6 and previous_generation=$7 and scopes=$8::text[]`,
            args,
          );
          if (!prior.rows.length) {
            checkLogin();
            if (before.generation !== change.expectedGeneration) deny();
            await db.query(
              `insert into otr_attachment.file_decisions
              (account_id,client_id,trip_id,evidence_id,policy_hash,operation_id,previous_generation,scopes,valid_until)
              values($1,$2,$3,$4,$5,$6,$7,$8::text[],to_timestamp($9::bigint/1000.0))`,
              [...args, before.issuanceLimit],
            );
          }
        }
        const state = change ? await current(db, request.signal) : before;
        checkLogin();
        const {
          evidenceId,
          expiresAt,
          generation,
          lastOperation,
          scopes: effective,
        } = state;
        return {
          version,
          clientId,
          tripId,
          evidenceId,
          expiresAt,
          generation,
          lastOperation,
          scopes: effective,
          ...(change && { acknowledged: change.operationId }),
        };
      });
      checkLogin();
      return Response.json(result, { headers });
    } catch {
      return new Response(null, { status: 403, headers });
    }
  };
  async function proof(db: CorePgLease, subject: Evidence, signal: AbortSignal) {
    const active = await current(db, signal);
    if (
      subject.resource !== resource ||
      subject.accountId !== accountId ||
      subject.clientId !== clientId ||
      subject.managedConsent?.evidenceId !== active.evidenceId ||
      subject.managedConsent.sessionId !== active.sessionId ||
      subject.managedConsent.policyHash !== policyHash ||
      !active.scopes.length
    )
      deny();
    const { generation, scopes: granted, expiresAt } = active;
    return {
      version,
      resource,
      accountId,
      clientId,
      ...subject.managedConsent,
      generation,
      scopes: granted,
      explicit: true,
      expiresAt,
    };
  }
  async function authorize(
    auth: McpAuthorization,
    step: string,
    signal: AbortSignal,
    db?: CorePgLease,
  ): Promise<number> {
    if (!db) return transaction((tx) => authorize(auth, step, signal, tx));
    const result = await proof(db, auth, signal);
    const scope = step === "STATUS" ? "otr.files.read" : "otr.files.write";
    if (
      !auth.scopes.includes(scope) ||
      !result.scopes.includes(scope) ||
      !auth.scopes.includes(step === "STATUS" ? "otr.trips.read" : "otr.trips.write") ||
      auth.fileConsentGeneration !== result.generation ||
      auth.expiresAt <= Date.now()
    )
      deny();
    return result.generation;
  }
  // Only metadata survives a write downgrade, and only within one uninterrupted grant.
  async function statusGeneration(
    auth: McpAuthorization,
    operation: string,
    signal: AbortSignal,
  ) {
    return transaction(async (db) => {
      const generation = await authorize(auth, "STATUS", signal, db);
      const { rows } = await db.query(
        `select d.generation from otr_attachment.file_decisions d
       join otr_attachment.file_admissions a on a.generation=d.generation and a.actor=d.account_id
       where d.account_id=$1 and d.client_id=$2 and d.trip_id=$3 and a.operation_id=$4 and a.phase='STAGE'
       and d.generation<=$5 and not exists(
        select 1 from (
          select h.*, lead(h.decided_at,1,clock_timestamp()) over(order by h.generation) as needed_until
          from otr_attachment.file_decisions h where h.account_id=d.account_id and h.client_id=d.client_id and h.trip_id=d.trip_id
          and h.generation between d.generation and $5
        ) chain where chain.valid_until<=chain.needed_until or chain.evidence_id<>$6
        or chain.policy_hash<>$7 or not ('otr.files.read'=any(chain.scopes)))`,
        [...keys, operation, generation, auth.managedConsent?.evidenceId, policyHash],
      );
      return rows.length
        ? z.coerce.number().int().positive().safe().parse(rows[0].generation)
        : generation;
    });
  }
  // The private increment permits only additive single-document L1 actions.
  // No destructive target, batch, permission change or expense can enter here.
  const admit: Parameters<typeof createFileTools>[2]["admit"] = async (
    auth,
    phase,
    raw,
    digest,
    signal,
    tx,
  ) => {
    if (phase === "APPLY" && !tx) deny();
    const effect = phase === "STAGE" ? staged.parse(raw) : saved.parse(raw);
    if (
      intentDigest(effect) !== digest ||
      effect.file.id !== tripId ||
      effect.actor.account !== accountId ||
      effect.actor.client !== clientId
    )
      deny();
    const run = async (db: CorePgLease) => {
      const generation = await authorize(auth, phase, signal, db);
      if (generation !== effect.actor.consent) deny();
      const keys = [accountId, effect.operation, generation];
      if (phase !== "STAGE") {
        const prior = await db.query(
          `select phase,digest from otr_attachment.file_admissions
          where actor=$1 and operation_id=$2 and generation=$3`,
          keys,
        );
        if (
          !prior.rows.some((r) => r.phase === "STAGE") ||
          (phase === "APPLY" &&
            !prior.rows.some((r) => r.phase === "PREVIEW" && r.digest === digest))
        )
          deny();
      }
      const units =
        phase === "STAGE"
          ? 1
          : phase === "PREVIEW" && "dest" in effect
            ? 1 + effect.dest.links.length
            : 0;
      await db.query("select pg_advisory_xact_lock(hashtextextended($1,22))", [
        accountId,
      ]);
      if (units) {
        const used = await db.query(
          `select coalesce(sum(units),0) as used from otr_attachment.file_admissions
         where actor=$1 and created_at>clock_timestamp()-interval '900 seconds'
         and not(operation_id=$2 and phase=$3)`,
          [accountId, effect.operation, phase],
        );
        if (
          z.coerce.number().nonnegative().int().safe().parse(used.rows[0]?.used) + units >
          config.windowUnits
        )
          throw Error("FILE_WINDOW_EXHAUSTED");
      }
      const args = [...keys, phase, digest];
      await db.query(
        `insert into otr_attachment.file_admissions(actor,operation_id,generation,phase,digest,units)
        values($1,$2,$3,$4,$5,$6) on conflict do nothing`,
        [...args, units],
      );
      if (
        !(
          await db.query(
            `select 1 from otr_attachment.file_admissions
        where actor=$1 and operation_id=$2 and generation=$3 and phase=$4 and digest=$5`,
            args,
          )
        ).rows.length
      )
        deny();
      signal.throwIfAborted();
    };
    return tx ? run(tx) : transaction(run);
  };
  const readDecision: ManagedFiles["readDecision"] = (subject, signal) =>
    transaction((db) => proof(db, subject, signal));
  const download = createPlatformDownload(
    new Map(config.origins.map((o) => [o.host, o.pins])),
  );
  return { firstParty, readDecision, authorize, admit, download, statusGeneration };
}
