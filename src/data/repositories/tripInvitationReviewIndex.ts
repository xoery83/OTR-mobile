import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { createClaimResolutionRepository } from "./claimResolutionRepository";

type Reader = Pick<ReturnType<typeof createClaimResolutionRepository>, "pending" | "readView">;
type View = NonNullable<Awaited<ReturnType<Reader["readView"]>>>;
export type TripInvitationReview = Readonly<{ requestId: string; expiresAt: number }>;

export async function readTripInvitationReviewIndex(
  reader: Reader,
  context: AccountRequestContext,
  current: () => boolean,
  unresolvedRequestId?: string,
) {
  const requests = new Map<string, View>();
  const reviews: TripInvitationReview[] = [];
  let after: string | null = null;
  let complete = true;
  do {
    if (!current()) return null;
    const page: Awaited<ReturnType<Reader["pending"]>> | null =
      await reader.pending(context, after).catch(() => null);
    if (!page) return { requests, reviews: [] };
    for (const { requestId } of page.entries) {
      if (requestId === unresolvedRequestId) continue;
      if (!current()) return null;
      const view = await reader.readView(context, requestId).catch(() => null);
      if (!view || view.accountId !== context.accountId || view.tripId !== context.tripId ||
          view.requestId !== requestId) {
        complete = false;
        continue;
      }
      requests.set(requestId, view);
      const expiresAt = Date.parse(view.snapshot.expiresAt);
      if (view.snapshot.state === "PENDING_REVIEW" && view.eligibleActions.length && expiresAt > Date.now())
        reviews.push({ requestId, expiresAt });
    }
    const next: string | null = page.nextRequestId;
    if (next && after && next <= after) return { requests, reviews: [] };
    after = next;
  } while (after);
  return current() ? { requests, reviews: complete ? reviews : [] } : null;
}


export async function readDirectedAccountJoinIndex(
  reader: Pick<ReturnType<typeof createClaimResolutionRepository>, "directedAccountJoins">,
  context: AccountRequestContext,
  current: () => boolean,
) {
  type Page = Awaited<ReturnType<typeof reader.directedAccountJoins>>;
  const joined: Page["requests"] = [];
  let after: string | null = null;
  do {
    if (!current()) return [];
    const page: Page | null = await reader.directedAccountJoins?.(context, after).catch(() => null) ?? null;
    if (!page || (page.nextRequestId && after && page.nextRequestId <= after)) return joined;
    joined.push(...page.requests);
    after = page.nextRequestId;
  } while (after);
  return current() ? joined : [];
}
