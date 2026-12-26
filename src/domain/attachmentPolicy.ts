import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
export type AttachmentScope = { environment: string; kind: "TRIP" | "INBOX"; id: string };
export type FileRef = AttachmentScope & {
  domain: string;
  resource: string;
  version: number;
  role: string;
  spec: string;
};
export type FileGrant = {
  objectId: string;
  sha256: string;
  subject: string;
  file: FileRef;
  action: string;
  generation: number;
  accountGeneration: number;
  expires: number;
};

export function logicalKey(r: FileRef) {
  return JSON.stringify([
    r.environment,
    r.kind,
    r.id,
    r.domain,
    r.resource,
    r.version,
    r.role,
    r.spec,
  ]);
}
export function requireRegistered(r: FileRef) {
  if (
    !["TRIP", "INBOX"].includes(r.kind) ||
    !["DOCUMENT", "RECEIPT"].includes(r.domain) ||
    (r.domain === "RECEIPT" && r.kind !== "TRIP") ||
    r.role !== "ORIGINAL" ||
    r.spec !== "original" ||
    !Number.isSafeInteger(r.version) ||
    r.version < 1 ||
    ![r.environment, r.id, r.resource].every((v) => typeof v === "string" && v.length)
  )
    throw Error("UNREGISTERED_ATTACHMENT");
}
export function placement(
  r: FileRef,
  policy: {
    default: string;
    domains: Record<string, { default?: string; roles?: Record<string, string> }>;
  },
) {
  const domain = policy.domains[r.domain];
  return domain?.roles?.[r.role] ?? domain?.default ?? policy.default;
}
export function cacheKey(g: FileGrant) {
  return JSON.stringify([
    g.subject,
    g.objectId,
    g.sha256,
    logicalKey(g.file),
    g.action,
    g.generation,
    g.accountGeneration,
  ]);
}
export async function authorizeDelivery(
  request: FileGrant,
  current: () => FileGrant | null | Promise<FileGrant | null>,
  now: () => number,
  read: (
    file: FileRef,
    objectId: string,
  ) => Promise<{ file: FileRef; objectId: string; bytes: Uint8Array } | null>,
) {
  const key = cacheKey(request);
  async function check() {
    const g = await current();
    const time = now();
    if (
      !g ||
      cacheKey(g) !== key ||
      !Number.isFinite(time) ||
      !(g.expires > time && request.expires > time)
    )
      throw Error("ATTACHMENT_UNAVAILABLE");
  }
  await check();
  const result = await read({ ...request.file }, request.objectId);
  await check();
  if (
    !result ||
    logicalKey(result.file) !== logicalKey(request.file) ||
    request.objectId !== result.objectId ||
    bytesToHex(sha256(result.bytes)) !== request.sha256
  )
    throw Error("ATTACHMENT_UNAVAILABLE");
  return result.bytes;
}
export function cacheDisposition(
  kind: "PINNED" | "SOURCE" | "CACHE",
  grant: FileGrant | null,
  now: number,
  pressure: boolean,
) {
  if (kind === "SOURCE") return "KEEP";
  if (!grant || !(grant.expires > now) || (pressure && kind === "CACHE")) return "PURGE";
  return "KEEP";
}
export function canFetch(
  mode: "AUTO" | "ON_DEMAND" | "WIFI" | "PAUSED",
  network: "wifi" | "cellular" | "offline",
  explicit: boolean,
) {
  return (
    network !== "offline" &&
    mode !== "PAUSED" &&
    (explicit || mode === "AUTO" || (mode === "WIFI" && network === "wifi"))
  );
}
export function sourceState(size: number | null, bound: boolean) {
  return bound
    ? "BOUND"
    : size && size > 0 && Number.isSafeInteger(size)
      ? "READY"
      : "UNAVAILABLE";
}
export type StoredAsset = {
  file: FileRef;
  location: { store: string; scope: string; id: string; size: number };
  owner: string;
  actor: string;
  via: string | null;
  billingSubject: string | null;
};
export function usage(rows: readonly StoredAsset[]) {
  const logical = new Map<string, number>(),
    physical = new Map<string, number>();
  for (const { file, location } of rows) {
    logical.set(logicalKey(file), location.size);
    physical.set(
      JSON.stringify([location.store, location.scope, location.id]),
      location.size,
    );
  }
  const sum = (set: Map<string, number>) => [...set.values()].reduce((a, b) => a + b, 0);
  return { logical: sum(logical), physical: sum(physical), objects: physical.size };
}
