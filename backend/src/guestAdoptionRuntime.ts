import { z } from "zod";
import { coreHash, coreUuid } from "../../src/domain/trip/tripCoreV2";
import {
  createGuestAdoptionHttpPorts,
  type GuestAdoptionHttpPorts,
  type GuestAdoptionReleasePorts,
} from "./guestAdoptionHttp";
import { canonicalGuestCapture, guestCaptureDigest } from "../../src/data/auth/guestCapturePartition";
import type { GuestAdoptionPrepublishPorts } from "./guestAdoptionCompositePlan";
import type { CorePgConnection } from "./tripCoreV2PgStorage";

const scopeSchema = z.strictObject({
  accountId: coreUuid,
  sourceGuestLocalId: coreUuid,
  expiresAt: z.iso.datetime({ offset: true }),
  // Root2 supplies a pin from independently verified frozen QA material.
  // Never accept these digests from a request header, grant or client body.
  v2: z.strictObject({
    adoptionId: coreUuid,
    inventorySha256: coreHash,
    preparationSha256: coreHash,
    projectionSha256: coreHash,
    registrySha256: coreHash,
  }).optional(),
});
export type GuestAdoptionDevRuntime = {
  readonly scope: Readonly<z.infer<typeof scopeSchema>>;
  readonly ports: GuestAdoptionHttpPorts;
};

export type GuestAdoptionRuntime = GuestAdoptionDevRuntime | Readonly<{
  scope?: never;
  ports: GuestAdoptionReleasePorts;
}>;

// Normal local imports use the existing v2 owner and server-side plan validation.
export function createGuestAdoptionRuntime(connection: CorePgConnection): GuestAdoptionRuntime {
  const { v2, readStatus, readReceipt, cancel } = createGuestAdoptionHttpPorts(connection, { mode: "SUBMITTED_LOCAL" });
  if (!v2) throw Error("GUEST_ADOPTION_RUNTIME_UNAVAILABLE");
  return Object.freeze({ ports: Object.freeze({ v2, readStatus, readReceipt, cancel }) });
}

// One explicit QA principal and Guest, existing primary connection, no SQL policy changes.
export function loadDevGuestAdoptionRuntime(
  environment: Record<string, string | undefined>,
  connection?: CorePgConnection,
): GuestAdoptionDevRuntime | undefined {
  const selected = environment.OTR_DEV_AUTH_GUEST_ADOPTION;
  if (selected === undefined || selected === "0") return undefined;
  let scope: GuestAdoptionDevRuntime["scope"], deadline: number;
  try {
    if (
      selected !== "1" ||
      environment.OTR_DEV_BACKEND_NETWORK_MODE !== "host" ||
      environment.OTR_DEV_SUPABASE_URL !== "https://tuqigdxrvrerfewsxqgm.supabase.co" ||
      !connection ||
      !environment.OTR_DEV_AUTH_GUEST_ADOPTION_SCOPE ||
      environment.OTR_DEV_AUTH_GUEST_ADOPTION_SCOPE.length > 1024
    )
      throw Error();
    scope = Object.freeze(
      scopeSchema.parse(JSON.parse(environment.OTR_DEV_AUTH_GUEST_ADOPTION_SCOPE)),
    );
    deadline = Date.parse(scope.expiresAt);
    if (deadline - Date.now() > 30 * 60_000) throw Error();
  } catch {
    throw Error("GUEST_ADOPTION_RUNTIME_UNAVAILABLE");
  }
  const pin = scope.v2;
  const pinnedPrepublish: GuestAdoptionPrepublishPorts | undefined = pin && {
    async qualifyPartition(input) {
      if (
        input.preparation.targetAccountId !== scope.accountId ||
        input.preparation.sourceGuestLocalId !== scope.sourceGuestLocalId ||
        input.preparation.adoptionId !== pin.adoptionId ||
        input.preparation.inventorySha256 !== pin.inventorySha256 ||
        input.partition.serverProjection.sha256 !== pin.projectionSha256 ||
        await guestCaptureDigest(canonicalGuestCapture(input.preparation)) !== pin.preparationSha256
      )
        throw Error("GUEST_ADOPTION_FROZEN_PARTITION_MISMATCH");
      return input.expected;
    },
    async qualifyRegistry(source) {
      if (
        source.targetAccountId !== scope.accountId ||
        source.sourceGuestLocalId !== scope.sourceGuestLocalId ||
        source.adoptionId !== pin.adoptionId ||
        source.inventorySha256 !== pin.inventorySha256 ||
        source.registrySha256 !== pin.registrySha256 ||
        await guestCaptureDigest(canonicalGuestCapture(source)) !== pin.projectionSha256
      )
        throw Error("GUEST_ADOPTION_FROZEN_PARTITION_MISMATCH");
      return {
        targetAccountId: source.targetAccountId,
        sourceGuestLocalId: source.sourceGuestLocalId,
        adoptionId: source.adoptionId,
        inventorySha256: source.inventorySha256,
        sqliteVersion: source.sqliteVersion,
        registrySha256: source.registrySha256,
        projectionSha256: pin.projectionSha256,
      };
    },
  };
  const qualification = pinnedPrepublish;
  const base = qualification
    ? createGuestAdoptionHttpPorts(connection!, qualification)
    : createGuestAdoptionHttpPorts(connection!);
  const bound = (
    actor: string,
    request: { targetAccountId: string; sourceGuestLocalId: string },
  ) => {
    if (
      actor !== scope.accountId ||
      request.targetAccountId !== scope.accountId ||
      request.sourceGuestLocalId !== scope.sourceGuestLocalId
    )
      throw Error("GUEST_ADOPTION_RUNTIME_SCOPE_CLOSED");
  };
  const mutationSignal = (signal: AbortSignal) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw Error("GUEST_ADOPTION_RUNTIME_SCOPE_CLOSED");
    return AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
  };
  const versionedPort = base.v2;
  return Object.freeze({
    scope,
    ports: {
      ...(versionedPort && {
        async v2(...[user, route, raw, signal]: Parameters<NonNullable<GuestAdoptionHttpPorts["v2"]>>) {
          const candidate = z.object({
            targetAccountId: coreUuid, sourceGuestLocalId: coreUuid, adoptionId: coreUuid, inventorySha256: coreHash,
          });
          const binding = route === "stage"
            ? z.object({ grant: candidate }).parse(raw).grant
            : candidate.parse(raw);
          bound(user.id, binding);
          if (!pin || binding.adoptionId !== pin.adoptionId || binding.inventorySha256 !== pin.inventorySha256)
            throw Error("GUEST_ADOPTION_RUNTIME_SCOPE_CLOSED");
          return versionedPort(user, route, raw,
            route === "status" || route === "receipt" || route === "cancel" ? signal : mutationSignal(signal));
        },
      }),
      preflight(actor, request, signal) {
        bound(actor, request);
        return base.preflight(actor, request, mutationSignal(signal));
      },
      stage(user, request, signal) {
        bound(user.id, request.grant);
        return base.stage(user, request, mutationSignal(signal));
      },
      publish(user, request, signal) {
        bound(user.id, request);
        return base.publish(user, request, mutationSignal(signal));
      },
      // Existing bound recovery remains possible after the mutation window expires.
      readStatus(actor, request, signal) {
        bound(actor, request);
        return base.readStatus(actor, request, signal);
      },
      readReceipt(actor, request, signal) {
        bound(actor, request);
        return base.readReceipt(actor, request, signal);
      },
      cancel(actor, request, signal) {
        bound(actor, request);
        return base.cancel(actor, request, signal);
      },
    },
  });
}
