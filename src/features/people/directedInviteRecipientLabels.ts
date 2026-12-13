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

export function matchingDirectedRecipients(recipients: readonly Recipient[], query: string, aliases: ReadonlyMap<string, number> = new Map()) {
  const normalize = (value: string) => value.trim().normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();
  const term = normalize(query);
  if (!term) return [];
  return identifiableDirectedRecipients(recipients)
    .flatMap(recipient => {
      const name = normalize(recipient.displayName);
      const rank = Math.min(aliases.get(recipient.accountId) ?? 3, name === term ? 0 : name.startsWith(term) ? 1 : name.includes(term) ? 2 : 3);
      return rank === 3 ? [] : [{ recipient, rank }];
    })
    .sort((a, b) => a.rank - b.rank || a.recipient.displayName.localeCompare(b.recipient.displayName))
    .map(({ recipient }) => recipient);
}
