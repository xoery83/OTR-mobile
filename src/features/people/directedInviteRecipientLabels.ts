import type { z } from "zod";
import type { directedInviteRecipientsSchema } from "@/domain/auth/directedInviteReadContracts";

type Recipient = z.infer<typeof directedInviteRecipientsSchema>["recipients"][number];

export function identifiableDirectedRecipients(recipients: readonly Recipient[]) {
  const labels = new Map<string, { accountId: string; displayName: string }>();
  const ambiguous = new Set<string>();
  for (const { accountId, displayName } of recipients) {
    const name = displayName?.trim();
    if (!name) continue;
    const key = name.normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();
    if (labels.has(key)) ambiguous.add(key);
    else labels.set(key, { accountId, displayName: name });
  }
  return [...labels].filter(([key]) => !ambiguous.has(key)).map(([, recipient]) => recipient);
}
