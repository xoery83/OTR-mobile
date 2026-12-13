import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { z } from "zod";
import type { directedInviteRecipientsSchema } from "@/domain/auth/directedInviteReadContracts";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiChoiceChip } from "@/ui/forms";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { t } from "@/ui/locale";
import { visual } from "@/ui/visual";
import {
  identifiableDirectedRecipients,
  matchingDirectedRecipients,
} from "./directedInviteRecipientLabels";

export type DirectedInviteCopy = Readonly<
  Record<
    | "unnamed"
    | "send"
    | "check"
    | "busy"
    | "unknown"
    | "pending"
    | "unavailable"
    | "empty",
    string
  >
>;

// Authorized known-recipient presentation only. Caller translates copy via the canonical catalog.
export function DirectedInviteRecipientsContent({
  context,
  recipients,
  selectedAccountId,
  state,
  copy,
  onSelect,
  onSend,
  onCheckOriginal,
  onShareTripLink,
  query,
  aliases,
  embedded,
  suppressEmpty,
}: {
  context: AccountRequestContext;
  recipients: z.infer<typeof directedInviteRecipientsSchema>;
  selectedAccountId: string | null;
  state: "READY" | "BUSY" | "UNKNOWN" | "ISSUED" | "UNAVAILABLE";
  copy: DirectedInviteCopy;
  onSelect(accountId: string): void;
  onSend(): void;
  onCheckOriginal(): void;
  onShareTripLink?(): void;
  query?: string;
  aliases?: ReadonlyMap<string, number>;
  embedded?: boolean;
  suppressEmpty?: boolean;
}) {
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
    getAccountGeneration,
  );
  const styles = useThemedStyles(createStyles);
  const view = {
    context,
    recipients,
    selectedAccountId,
    state,
    onSelect,
    onSend,
    onCheckOriginal,
    onShareTripLink,
  };
  const latest = useRef<typeof view | null>(view);
  useLayoutEffect(() => {
    latest.current = view;
    return () => {
      latest.current = null;
    };
  });
  const current = () =>
    latest.current === view && getAccountGeneration() === context.generation;
  if (
    generation !== context.generation ||
    recipients.accountId !== context.accountId ||
    recipients.tripId !== context.tripId
  )
    return null;
  const editable = state === "READY";
  const choices = editable
    ? query === undefined
      ? identifiableDirectedRecipients(recipients.recipients)
      : matchingDirectedRecipients(recipients.recipients, query, aliases)
    : [];
  const selected = choices.some((p) => p.accountId === selectedAccountId);
  const displayed = editable
    ? choices
    : recipients.recipients.filter((p) => p.accountId === selectedAccountId);
  const message =
    state === "ISSUED"
      ? copy.pending
      : state === "UNKNOWN"
        ? copy.unknown
        : state === "BUSY"
          ? copy.busy
          : state === "UNAVAILABLE"
            ? copy.unavailable
            : !suppressEmpty &&
                choices.length === 0 &&
                (query === undefined || query.trim())
              ? copy.empty
              : null;
  const content = (
    <>
      {query !== undefined && choices.length ? (
        <UiText accessibilityRole="header" style={styles.heading}>
          {t("people.targetedInvite.pastTravelers")}
        </UiText>
      ) : null}
      {displayed.map((person) =>
        editable ? (
          <UiChoiceChip
            key={person.accountId}
            label={person.displayName?.trim() || copy.unnamed}
            selected={person.accountId === selectedAccountId}
            onPress={() => {
              if (current() && editable) onSelect(person.accountId);
            }}
          />
        ) : (
          <UiText key={person.accountId} style={styles.text}>
            {person.displayName?.trim() || copy.unnamed}
          </UiText>
        ),
      )}
      {message ? (
        <UiText accessibilityLiveRegion="polite" style={styles.text}>
          {message}
        </UiText>
      ) : null}
      {choices.length > 0 ? (
        <UiButton
          label={copy.send}
          disabled={!selected}
          onPress={() => {
            if (current() && selected) onSend();
          }}
        />
      ) : null}
      {editable && onShareTripLink ? (
        <UiButton
          label={t("people.directedInvite.shareTripLink")}
          variant={choices.length ? "secondary" : "primary"}
          onPress={() => {
            if (current()) onShareTripLink();
          }}
        />
      ) : null}
      {state === "UNKNOWN" ? (
        <UiButton
          label={copy.check}
          onPress={() => {
            if (current()) onCheckOriginal();
          }}
        />
      ) : null}
    </>
  );
  if (embedded) return <View>{content}</View>;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.screen}
      contentContainerStyle={styles.content}
    >
      <UiSection>{content}</UiSection>
    </ScrollView>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.background },
    content: { paddingBottom: visual.space.page },
    text: { ...visual.type.row, color: c.textPrimary },
    heading: { ...visual.type.meta, color: c.textSecondary },
  });
