import { useEffect, useState, useSyncExternalStore } from "react";
import { useNavigation } from "expo-router";
import { AccessibilityInfo, AppState, Clipboard, View, StyleSheet } from "react-native";
import { requireAdoptedUserId, readNativeDirectedInvitePorts } from "@/data/auth/authRepository";
import {
  captureAccountRequestContext,
  assertAccountRequestContext,
} from "@/data/auth/accountRequestContext";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { createDirectedInviteController } from "./directedInviteControllers";
import { copyGeneralTripInvitation, createGeneralTripInvitationController } from "./generalTripInvitationController";
import { DirectedInviteScreen } from "./DirectedInviteScreens";
import { UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

type Controller = ReturnType<typeof createDirectedInviteController>;
type CopyState = "COPYING" | "COPIED" | "FAILED";
// The authorized recipient Reader, not the route or roster label, qualifies each invitation.
export function DirectedInviteFlow(params: { tripId?: string; personId?: string; onShareTripLink?(): void }) {
  const navigation = useNavigation();
  const [copyFeedback, setCopyFeedback] = useState<{ key: string; state: CopyState } | null>(null);
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
    getAccountGeneration,
  );
  const tripId =
    typeof params.tripId === "string" && coreUuid.safeParse(params.tripId).success
      ? params.tripId
      : null;
  const personId =
    typeof params.personId === "string" && coreUuid.safeParse(params.personId).success
      ? params.personId
      : null;
  const key = JSON.stringify([tripId, personId, generation]);
  const [entry, setEntry] = useState<{
    key: string;
    controller: Controller;
    copyLink(isPickerCurrent: () => boolean): Promise<void>;
  } | null>(
    null,
  );
  const [failure, setFailure] = useState<string | null>(null);
  const styles = useThemedStyles(createStyles);
  useEffect(() => {
    if (!tripId || !personId) return;
    let alive = true, copying = false;
    let controller: Controller | undefined;
    void (async () => {
      try {
        const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
        if (!alive || context.generation !== generation) return;
        const ports = await readNativeDirectedInvitePorts();
        await assertAccountRequestContext(context, requireAdoptedUserId);
        if (!alive || getAccountGeneration() !== generation) return;
        controller = createDirectedInviteController(context, personId, ports);
        setEntry({
          key,
          controller,
          async copyLink(isPickerCurrent) {
            let abandoned = false;
            const isCurrent = () => !abandoned && alive && navigation.isFocused() &&
              getAccountGeneration() === generation && AppState.currentState === "active" && isPickerCurrent();
            if (copying || !isCurrent()) return;
            copying = true;
            const removeBlur = navigation.addListener("blur", () => { abandoned = true; });
            const appState = AppState.addEventListener("change", state => {
              if (state !== "active") abandoned = true;
            });
            setCopyFeedback({ key, state: "COPYING" });
            let invitation: ReturnType<typeof createGeneralTripInvitationController> | undefined;
            let copied = false;
            try {
              const stable = await ports.stableTripInvitation(context);
              if (isCurrent()) {
                invitation = createGeneralTripInvitationController(context, {
                  account: ports.account, attempts: ports.attempts, delivery: ports.generalInviteDelivery, stable,
                });
                copied = await copyGeneralTripInvitation(invitation, isCurrent, url => Clipboard.setString(url));
              }
            } catch {
              // Keep link management available when the original cannot be retrieved here.
            } finally {
              invitation?.dispose();
              removeBlur();
              appState.remove();
              copying = false;
              if (alive && getAccountGeneration() === generation) {
                setCopyFeedback(isCurrent() ? { key, state: copied ? "COPIED" : "FAILED" } : null);
                if (copied && isCurrent()) AccessibilityInfo.announceForAccessibility(t("people.tripLink.copied"));
              }
            }
          },
        });
        void controller.load();
      } catch {
        if (alive && getAccountGeneration() === generation) setFailure(key);
      }
    })();
    return () => {
      alive = false;
      controller?.dispose();
    };
  }, [tripId, personId, generation, key, navigation]);
  return (
    <View style={styles.screen}>
      {entry?.key === key ? (
        <DirectedInviteScreen
          controller={entry.controller}
          onShareTripLink={params.onShareTripLink}
          onCopyTripLink={entry.copyLink}
          copyState={copyFeedback?.key === key ? copyFeedback.state : undefined}
          copy={{
            unnamed: t("people.directedInvite.unnamed"),
            send: t("people.directedInvite.send"),
            check: t("people.directedInvite.check"),
            busy: t("people.directedInvite.busy"),
            unknown: t("people.directedInvite.unknown"),
            pending: t("people.directedInvite.pending"),
            unavailable: t("people.directedInvite.unavailable"),
            loading: t("people.directedInvite.loading"),
            reload: t("people.directedInvite.reload"),
          }}
        />
      ) : (
        <UiSection>
          <UiText>
            {t(
              !tripId || !personId || failure === key
                ? "people.claimResolution.unavailable"
                : "people.claimResolution.loading",
            )}
          </UiText>
        </UiSection>
      )}
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, padding: visual.space.page },
  });
