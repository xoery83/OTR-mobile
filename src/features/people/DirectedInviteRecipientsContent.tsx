import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet } from "react-native";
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

export type DirectedInviteCopy = Readonly<
  Record<
    | "unnamed"
    | "send"
    | "check"
    | "busy"
    | "unknown"
    | "pending"
    | "unavailable",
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
  onCopyTripLink,
  copyState,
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
  onCopyTripLink?(isCurrent: () => boolean): Promise<void>;
  copyState?: "COPYING" | "COPIED" | "FAILED";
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
    onCopyTripLink,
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
  const selected = recipients.recipients.some((p) => p.accountId === selectedAccountId);
  const message =
    state === "ISSUED"
      ? copy.pending
      : state === "UNKNOWN"
        ? copy.unknown
        : state === "BUSY"
          ? copy.busy
          : state === "UNAVAILABLE"
            ? copy.unavailable
            : null;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.screen}
      contentContainerStyle={styles.content}
    >
      <UiSection>
        {recipients.recipients
          .filter((person) => editable || person.accountId === selectedAccountId)
          .map((person) =>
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
        {editable && recipients.recipients.length === 0 ? (
          <>
            {onCopyTripLink ? (
              <UiButton label={t(copyState === "COPIED" ? "people.tripLink.copied" : "people.directedInvite.copyTripLink")}
                disabled={copyState === "COPYING"} onPress={() => {
                  if (!current()) return;
                  void onCopyTripLink(() => {
                    const active = latest.current;
                    return active?.context === context && active.onCopyTripLink === onCopyTripLink &&
                      active.state === "READY" && active.recipients.recipients.length === 0;
                  });
                }} />
            ) : null}
            <UiText style={styles.text}>{t("people.tripLink.description")}</UiText>
            {copyState === "FAILED" ? (
              <UiText accessibilityLiveRegion="polite" style={styles.text}>{t("people.tripLink.copyFailed")}</UiText>
            ) : null}
            {onShareTripLink && (!onCopyTripLink || copyState === "FAILED") ? (
              <UiButton label={t("people.directedInvite.shareTripLink")} variant="text" onPress={() => {
                if (current()) onShareTripLink();
              }} />
            ) : null}
          </>
        ) : null}
        {editable && recipients.recipients.length > 0 ? (
          <UiButton
            label={copy.send}
            disabled={!selected}
            onPress={() => {
              if (current() && editable && selected) onSend();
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
      </UiSection>
    </ScrollView>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.background },
    content: { paddingBottom: visual.space.page },
    text: { ...visual.type.row, color: c.textPrimary },
  });
