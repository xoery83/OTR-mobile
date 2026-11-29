import { guestAdoptionPreflightV2RequestSchema } from "@/domain/auth/guestAdoptionPreflight";
import type { createGuestCaptureAdoptionCheckpoint } from "./guestCaptureAdoptionCheckpoint";
import type { createGuestAdoptionTransport } from "./guestAdoptionTransport";
import { canonicalGuestCapture, guestCaptureDigest } from "./guestCapturePartition";

type Checkpoint = ReturnType<typeof createGuestCaptureAdoptionCheckpoint>;
type Transport = Pick<ReturnType<typeof createGuestAdoptionTransport>["v2"],
  "preflight" | "stage" | "publish" | "status" | "receipt">;

// Reuse the owning immutable checkpoint and the original finite in-app transport.
// The caller freezes the Guest source and owns current Session verification.
export function createGuestAdoptionV2Publication(
  checkpoint: Pick<Checkpoint, "read" | "publicationRequest" | "beginPublication" | "beginPreflight">,
  transport: Transport,
  assertCurrent: () => Promise<void>,
  assertFrozenBeforePublication: () => Promise<void> = assertCurrent,
) {
  async function recover() {
    await assertCurrent();
    const saved = await checkpoint.publicationRequest();
    if (!saved) throw Error("GUEST_ADOPTION_ORIGINAL_PUBLICATION_REQUIRED");
    const { planSha256, ...expected } = saved;
    const status = await transport.status(expected);
    await assertCurrent();
    if (status.status !== "PUBLISHED")
      throw Error("GUEST_ADOPTION_PUBLICATION_OUTCOME_UNKNOWN");
    const receipt = await transport.receipt({ ...expected, ...status.receipt });
    await assertCurrent();
    if (receipt.outcome !== "PUBLISHED" || receipt.planSha256 !== planSha256)
      throw Error("GUEST_ADOPTION_PUBLICATION_UNVERIFIED");
    return receipt;
  }

  return {
    recover,
    async publish(rawPreflight: unknown, confirmedTargetAccountId: string) {
      const preflight = guestAdoptionPreflightV2RequestSchema.parse(rawPreflight);
      if (preflight.targetAccountId !== confirmedTargetAccountId)
        throw Error("GUEST_ADOPTION_TARGET_CONFIRMATION_REQUIRED");
      await assertCurrent();
      const original = await checkpoint.publicationRequest();
      if (original) {
        const { resources: _resources, ...expected } = preflight;
        const { planSha256: _plan, ...saved } = original;
        if (canonicalGuestCapture(saved) !== canonicalGuestCapture(expected))
          throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
        return recover();
      }
      const { preparation, mapped } = await checkpoint.read();
      if (mapped) throw Error("GUEST_CAPTURE_ALREADY_PUBLISHED");
      if (
        preparation.adoptionId !== preflight.adoptionId ||
        preparation.sourceGuestLocalId !== preflight.sourceGuestLocalId ||
        preparation.targetAccountId !== preflight.targetAccountId ||
        preparation.inventorySha256 !== preflight.inventorySha256
      )
        throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
      const canonicalText = canonicalGuestCapture(preparation);
      const sha256 = await guestCaptureDigest(canonicalText);
      await checkpoint.beginPreflight(assertFrozenBeforePublication);
      await assertCurrent();
      const grant = await transport.preflight(preflight, confirmedTargetAccountId);
      await assertFrozenBeforePublication();
      const { planSha256 } = await transport.stage({
        grant,
        preparation: {
          canonicalText,
          sha256,
          bytes: new TextEncoder().encode(canonicalText).byteLength,
        },
      });
      const { resources: _resources, ...expected } = preflight;
      const request = { ...expected, planSha256 };
      await assertCurrent();
      if (!(await checkpoint.beginPublication(request, sha256, assertFrozenBeforePublication))) return recover();
      await assertCurrent();
      const receipt = await transport.publish(request);
      await assertCurrent();
      return receipt;
    },
  };
}
