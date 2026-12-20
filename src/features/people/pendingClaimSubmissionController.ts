import type { z } from "zod";
import { ApiClientError } from "@/data/api/client";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import { directedInvitationDetailSchema } from "@/domain/auth/directedInviteReadContracts";
import { claimGeneralInitialPersonsSchema } from "@/domain/auth/claimOriginContracts";
import { pendingClaimPreviewSchema } from "@/domain/auth/claimResolutionContracts";
import type { createDirectedInviteReadRepository } from "@/data/repositories/directedInviteReadRepository";
import type { createClaimResolutionRepository } from "@/data/repositories/claimResolutionRepository";
import { resolutionReceiptForCommand } from "@/data/repositories/claimResolutionRepository";
import type { createMemberClaimAttemptRepository } from "@/data/repositories/memberClaimAttemptRepository";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { createUuid } from "@/domain/localId";
import {
  createPeopleFlowView,
  type DirectedClaimPeopleReadback,
  verifiesDirectedClaimPerson,
} from "./directedInviteControllers";

type Attempts = ReturnType<typeof createMemberClaimAttemptRepository>;
type Detail = z.infer<typeof directedInvitationDetailSchema>;
type Preview = z.infer<typeof pendingClaimPreviewSchema>;
export type PendingClaimSubmissionPorts = Readonly<{
  account(): Promise<string>;
  invitations: Pick<ReturnType<typeof createDirectedInviteReadRepository>, "invitation">;
  reader: Pick<ReturnType<typeof createClaimResolutionRepository>, "preview">;
  attempts: Pick<Attempts, "readResolution" | "executeResolutionOnce" | "recoverResolution" | "clearResolvedResolution">;
  refreshAndReadPeople(context: AccountRequestContext): Promise<DirectedClaimPeopleReadback>;
  retainDirectedSelection(context: AccountRequestContext, inviteId: string): Promise<void>;
}>;
type GeneralPersons = z.infer<typeof claimGeneralInitialPersonsSchema>;
type GeneralClaimSource = Readonly<{
  requestId: string;
  verify(context: AccountRequestContext, original: { requestId: string; inviteId: string }): Promise<{
    accountId: string; tripId: string; requestId: string; inviteId: string; expiresAt: string;
  } | null>;
  reference?(context: AccountRequestContext): Promise<{ tripId: string; inviteId: string; requestId: string }>;
  assertRequestWithinGate?(scope: AccountRequestContext, requestId: string): Promise<void>;
  release?(context: AccountRequestContext, requestId: string): Promise<void>;
  people: ReturnType<typeof createClaimResolutionRepository>["initialPersons"];
}>;

export type PendingClaimSubmissionState = Readonly<{
  phase: "LOADING" | "CHOOSE_PERSON" | "READY" | "BUSY" | "RECORDED" | "UNKNOWN" | "READBACK" | "JOINED" | "ALREADY_JOINED" | "UNAVAILABLE" | "NOT_VISIBLE" | "ACCOUNT_UNAVAILABLE" | "EXPIRED" | "CLAIMED" | "REVOKED";
  generalPersons?: GeneralPersons | null;
  selectedGeneralPersonId?: string;
  invitation: Detail["invitation"] | null;
  preview: Preview | null;
  requestId: string | null;
  operationId: string | null;
}>;

// A server-qualified Account invitation can link in the same Claim submit.
export function createPendingClaimSubmissionController(context: AccountRequestContext, inviteId: string, ports: PendingClaimSubmissionPorts, general?: GeneralClaimSource) {
  coreUuid.parse(inviteId);
  if (general) coreUuid.parse(general.requestId);
  const model = createPeopleFlowView<PendingClaimSubmissionState>(context, ports.account, {
    phase: "LOADING", invitation: null, preview: null, requestId: null, operationId: null,
  });
  context = model.context;
  let running = false;
  async function retained() {
    const saved = await ports.attempts.readResolution(context);
    await model.guard();
    if (saved && (saved.original.kind !== "SUBMIT_PENDING_CLAIM" || saved.original.inviteId !== inviteId ||
        (general && saved.original.requestId !== general.requestId)))
      throw Error("PENDING_CLAIM_OTHER_ORIGINAL_REQUIRED");
    return saved;
  }
  async function restore() {
    const saved = await retained();
    if (!saved || saved.original.kind !== "SUBMIT_PENDING_CLAIM") return false;
    model.update({ requestId: saved.original.requestId, operationId: saved.original.operationId, invitation: null, preview: null });
    if (saved.receipt) {
      const receipt = resolutionReceiptForCommand(context, saved.original, saved.receipt);
      if (!general && saved.original.acceptDirectedAccount === true) {
        const personId = saved.original.requestedPersonId;
        if (receipt.outcome !== "LINKED" || receipt.effects.linkedPersonId !== personId) {
          model.update({ phase: "UNAVAILABLE" });
          return true;
        }
        // The receipt proves the mutation. The scoped roster read proves access now.
        model.update({ phase: "BUSY" });
        const read = await ports.refreshAndReadPeople(context).catch(() => null);
        await model.guard();
        if (!read || !verifiesDirectedClaimPerson(read, context, personId)) {
          model.update({ phase: "READBACK" });
          return true;
        }
        try {
          await ports.attempts.clearResolvedResolution(context, saved.original.operationId);
        } catch { /* Keep the exact verified receipt recoverable if local cleanup fails. */ }
        await model.guard();
        model.update({ phase: "JOINED" });
        return true;
      }
      if (general?.release && receipt.outcome === "PENDING_REVIEW") {
        // Release the link only after a verified receipt. Keep the original until the link is released.
        try {
          await general.release(context, receipt.requestId);
          await ports.attempts.clearResolvedResolution(context, saved.original.operationId);
        } catch { /* The original receipt remains recoverable if cleanup fails. */ }
        await model.guard();
      }
      model.update({ phase: receipt.outcome === "PENDING_REVIEW" ? "RECORDED" : "NOT_VISIBLE" });
    } else if (saved.rejection && saved.rejectionSource === "INITIAL_EXECUTION") {
      await ports.attempts.clearResolvedResolution(context, saved.original.operationId);
      await model.guard();
      model.update({ phase: "UNAVAILABLE" });
    } else model.update({ phase: "UNKNOWN" });
    return true;
  }
  async function fail() {
    try { await model.guard(); if (await restore()) return; }
    catch { /* A different or unreadable original must remain untouched. */ }
    await model.fail({ phase: "UNAVAILABLE", invitation: null, preview: null });
  }
  async function readPreview(requestId: string, personId: string) {
    const selection = {
      requestId, inviteId, requestedPersonId: personId,
      ...(!general ? { acceptDirectedAccount: true as const } : {}),
    };
    const result = await ports.reader.preview(context, selection).catch(async error => {
      if (!(error instanceof ApiClientError) || error.status !== 503 ||
          error.code !== "CLAIM_RESOLUTION_UNAVAILABLE") throw error;
      // This read has no operation ID and cannot create an application.
      await model.guard();
      return ports.reader.preview(context, selection);
    });
    const preview = pendingClaimPreviewSchema.nullable().parse(result);
    await model.guard();
    if (!preview) return null;
    if (preview.claimantAccountId !== context.accountId || preview.tripId !== context.tripId ||
        preview.requestId !== requestId || preview.inviteId !== inviteId ||
        preview.requestedPersonId !== personId || (general && preview.acceptDirectedAccount))
      throw Error("PENDING_CLAIM_PREVIEW_SCOPE_MISMATCH");
    return preview;
  }

  async function showConfirmedMember() {
    if (!general?.reference || !general.release) return false;
    const original = await general.reference(context);
    await model.guard();
    if (original.tripId !== context.tripId || original.inviteId !== inviteId ||
        original.requestId !== general.requestId)
      throw Error("PENDING_CLAIM_GENERAL_SCOPE_MISMATCH");

    // A general link never grants access. Only a new authorized roster read can
    // establish that this account already has an active Person on the trip.
    const read = await ports.refreshAndReadPeople(context).catch(() => null);
    await model.guard();
    const own = read?.status === "EXECUTED" &&
      read.accepted?.people.find(person => person.isCurrentActor);
    if (!read || !own || !verifiesDirectedClaimPerson(read, context, own.personId))
      return false;
    await general.release(context, original.requestId);
    await model.guard();
    model.update({ phase: "ALREADY_JOINED", requestId: original.requestId });
    return true;
  }

  async function readGeneralPage(afterPersonId: string | null, previous?: GeneralPersons) {
    if (!general) return;
    const page = claimGeneralInitialPersonsSchema.nullable().parse(await general.people(context, {
      requestId: general.requestId, inviteId, afterPersonId,
    }));
    await model.guard();
    if (!page) { model.update({ phase: "NOT_VISIBLE" }); return; }
    if (page.accountId !== context.accountId || page.tripId !== context.tripId ||
        page.inviteId !== inviteId || page.requestId !== general.requestId ||
        (previous && (page.expiresAt !== previous.expiresAt ||
          page.persons.some(person => person.personId <= afterPersonId!))))
      throw Error("PENDING_CLAIM_GENERAL_SCOPE_MISMATCH");
    model.update({ phase: "CHOOSE_PERSON", requestId: general.requestId, generalPersons: {
      ...page, persons: [...(previous?.persons ?? []), ...page.persons],
    } });
  }
  return {
    context, getSnapshot: model.getSnapshot, subscribe: model.subscribe, dispose: model.dispose,
    async load() {
      if (running) return;
      running = true;
      try {
        await model.guard();
        model.update({ phase: "LOADING", invitation: null, preview: null });
        if (await restore()) return;
        if (general) {
          if (await showConfirmedMember()) return;
          const verified = await general.verify(context, { requestId: general.requestId, inviteId });
          await model.guard();
          if (verified && (verified.accountId !== context.accountId || verified.tripId !== context.tripId ||
              verified.inviteId !== inviteId || verified.requestId !== general.requestId))
            throw Error("PENDING_CLAIM_GENERAL_SCOPE_MISMATCH");
          await readGeneralPage(null);
          return;
        }
        const detail = await ports.invitations.invitation(context, inviteId).catch(error => {
          if (error instanceof ApiClientError && error.status === 404 &&
              error.code === "DIRECTED_INVITE_NOT_VISIBLE") return null;
          throw error;
        });
        await model.guard();
        if (!detail) { model.update({ phase: "ACCOUNT_UNAVAILABLE" }); return; }
        const { invitation, accountId } = directedInvitationDetailSchema.parse(detail);
        if (accountId !== context.accountId || invitation.tripId !== context.tripId || invitation.inviteId !== inviteId)
          throw Error("PENDING_CLAIM_INVITATION_SCOPE_MISMATCH");
        if (invitation.status !== "PENDING") { model.update({ phase: invitation.status }); return; }
        const requestId = createUuid();
        const preview = await readPreview(requestId, invitation.personId);
        model.update(preview ? { phase: "READY", invitation, preview, requestId, operationId: null }
          : { phase: "NOT_VISIBLE" });
      } catch { await fail(); }
      finally { running = false; }
    },
    async loadMorePeople() {
      const { phase, generalPersons } = model.getSnapshot();
      if (running || phase !== "CHOOSE_PERSON" || !generalPersons?.nextPersonId) return;
      running = true;
      try {
        await model.guard();
        await readGeneralPage(generalPersons.nextPersonId, generalPersons);
      } catch { await fail(); }
      finally { running = false; }
    },
    choosePerson(personId: string) {
      const { phase, generalPersons } = model.getSnapshot();
      const person = generalPersons?.persons.find(candidate => candidate.personId === personId);
      if (running || phase !== "CHOOSE_PERSON" || !generalPersons || !person) return;
      model.update({ phase: "READY", selectedGeneralPersonId: personId });
    },
    async submit() {
      if (running || model.getSnapshot().phase !== "READY") return;
      running = true;
      try {
        await model.guard();
        const state = model.getSnapshot();
        model.update({ phase: "BUSY" });
        const preview = general && state.selectedGeneralPersonId
          ? await readPreview(general.requestId, state.selectedGeneralPersonId)
          : state.preview;
        if (!preview || (general && preview.proposedAccess !== "READ")) {
          model.update({ phase: "NOT_VISIBLE" });
          return;
        }
        const acceptDirectedAccount = !general && preview.acceptDirectedAccount === true;
        if (acceptDirectedAccount) {
          await ports.retainDirectedSelection(context, inviteId);
          await model.guard();
        }
        const operationId = createUuid();
        model.update({ phase: "BUSY", operationId });
        // Existing repository checkpoints before POST; no automatic retry on response loss.
        await ports.attempts.executeResolutionOnce(context, { kind: "SUBMIT_PENDING_CLAIM", operationId,
          requestId: preview.requestId, inviteId, requestedPersonId: preview.requestedPersonId,
          expectedRevision: null, expectedPreviewDigest: preview.previewDigest, explicitConsent: true,
          ...(acceptDirectedAccount ? { acceptDirectedAccount: true as const } : {}),
        },
          general?.assertRequestWithinGate
            ? scope => general.assertRequestWithinGate!(scope, preview.requestId)
            : undefined);
        await model.guard();
        if (!await restore()) throw Error("PENDING_CLAIM_ORIGINAL_REQUIRED");
      } catch { await fail(); }
      finally { running = false; }
    },
    async checkOriginal() {
      if (running) return;
      running = true;
      try {
        await model.guard();
        const saved = await retained();
        if (!saved) throw Error("PENDING_CLAIM_ORIGINAL_REQUIRED");
        model.update({ phase: "BUSY" });
        if (!saved.receipt && !(saved.rejection && saved.rejectionSource === "INITIAL_EXECUTION")) await ports.attempts.recoverResolution(context);
        await model.guard();
        await restore();
      } catch { await fail(); }
      finally { running = false; }
    },
  };
}
