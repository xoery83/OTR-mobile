import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Clipboard, View } from "react-native";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import { useIsFocused } from "expo-router/react-navigation";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { visual } from "@/ui/visual";
import { encodeTripInvitationQr } from "./encodeTripInvitationQr";
import {
  hydrateOutgoingPersonInvitations,
  readObservedOutgoingPersonInvitations,
  subscribeOutgoingPersonInvitations,
} from "./outgoingPersonInvitationProjection";
import {
  accountBoundPersonInvitationUrl,
  executeOutgoingPersonInvitation,
} from "./useOutgoingPersonInvitations";
import { TripInvitationQr } from "./TripInvitationQr";

export function AccountBoundInviteLink({
  context,
  personId,
  issuedInviteId,
}: {
  context?: AccountRequestContext;
  personId: string;
  issuedInviteId?: string;
}) {
  const focused = useIsFocused();
  const active = useRef(false);
  const focus = useRef(false);
  useLayoutEffect(() => {
    focus.current = focused;
    return () => {
      focus.current = false;
    };
  }, [focused]);
  const [copied, setCopied] = useState<{ inviteId: string }>();
  const [clock, setClock] = useState(() => Date.now());
  const [qrInviteId, setQrInviteId] = useState<string>();
  const [failedInviteId, setFailedInviteId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const { accountId, tripId, generation } = context ?? {};
  const read = () => readObservedOutgoingPersonInvitations(context);
  const existing = useSyncExternalStore(subscribeOutgoingPersonInvitations, read, read);
  const refresh = useCallback(
    (force = false) => {
      if (!accountId || !tripId || generation === undefined) return;
      void hydrateOutgoingPersonInvitations(
        { accountId, tripId, generation },
        () => active.current,
        force,
      ).catch(() => {});
    },
    [accountId, tripId, generation],
  );
  useEffect(() => {
    active.current = true;
    refresh(Boolean(issuedInviteId));
    return () => {
      active.current = false;
    };
  }, [issuedInviteId, refresh]);

  const pending = existing?.filter(
    (row) =>
      row.personId === personId &&
      row.status === "PENDING" &&
      Date.parse(row.expiresAt) > clock,
  );
  const invite = issuedInviteId
    ? pending?.find((row) => row.inviteId === issuedInviteId)
    : pending?.length === 1
      ? pending[0]
      : undefined;
  const inviteKey = invite?.inviteId;
  const expiry = invite?.expiresAt;
  useEffect(() => {
    if (!expiry) return;
    const updateClock = () => setClock(Date.now());
    const timer = setTimeout(
      updateClock,
      Math.min(
        Math.max(1, new Date(expiry).getTime() - new Date().getTime()),
        2_147_483_647,
      ),
    );
    return () => clearTimeout(timer);
  }, [clock, expiry]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(undefined), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  const showQr = qrInviteId !== undefined && qrInviteId === inviteKey;
  const current = () =>
    active.current && focus.current && generation === getAccountGeneration();
  const currentInvite = () =>
    current() &&
    invite &&
    readObservedOutgoingPersonInvitations(context)?.some(
      (row) =>
        row.inviteId === invite.inviteId &&
        row.personId === personId &&
        row.status === "PENDING" &&
        Date.parse(row.expiresAt) > Date.now(),
    );
  const url =
    tripId && invite ? accountBoundPersonInvitationUrl(tripId, invite.inviteId) : null;

  if (!url && !issuedInviteId) return null;
  return (
    <UiSection title={t("people.targetedInvite.accountBoundTitle")}>
      {url && invite && tripId ? (
        <View style={{ gap: visual.space.heading }}>
          <UiText>{t("people.targetedInvite.accountBoundHelp")}</UiText>
          <UiButton
            label={t(
              copied?.inviteId === invite.inviteId
                ? "people.tripLink.copied"
                : "people.tripLink.copy",
            )}
            disabled={busy}
            onPress={() => {
              if (!currentInvite()) return;
              Clipboard.setString(url);
              setCopied({ inviteId: invite.inviteId });
            }}
          />
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", gap: visual.space.heading }}
          >
            <UiButton
              label={t("people.tripLink.share")}
              variant="text"
              disabled={busy}
              onPress={() => {
                if (!currentInvite()) return;
                void executeOutgoingPersonInvitation(
                  tripId,
                  invite,
                  "SHARE",
                  current,
                  t("people.targetedInvite.shareHelp"),
                ).catch(() => {
                  if (current()) setFailedInviteId(invite.inviteId);
                });
              }}
            />
            <UiButton
              label={t(showQr ? "people.tripLink.hideQr" : "people.tripLink.showQr")}
              variant="text"
              disabled={busy}
              onPress={() => {
                if (currentInvite()) setQrInviteId(showQr ? undefined : invite.inviteId);
              }}
            />
          </View>
          {showQr ? <TripInvitationQr code={encodeTripInvitationQr(url)} /> : null}
          <UiText>
            {t("people.tripLink.expiry", {
              date: formatUiDate(new Date(invite.expiresAt), {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </UiText>
          {failedInviteId === invite.inviteId ? (
            <UiText accessibilityRole="alert">
              {t("people.targetedInvite.actionFailed")}
            </UiText>
          ) : null}
          {invite.canCancel ? (
            <UiButton
              label={t("people.targetedInvite.revoke")}
              disabled={busy}
              variant="text"
              onPress={() => {
                if (!currentInvite() || running.current) return;
                running.current = true;
                setFailedInviteId(undefined);
                setBusy(true);
                void executeOutgoingPersonInvitation(tripId, invite, "CANCEL", current)
                  .then(() => {
                    if (current()) {
                      setCopied(undefined);
                      setQrInviteId(undefined);
                      refresh();
                    }
                  })
                  .catch(() => {
                    if (current()) setFailedInviteId(invite.inviteId);
                  })
                  .finally(() => {
                    running.current = false;
                    if (active.current) setBusy(false);
                  });
              }}
            />
          ) : null}
        </View>
      ) : (
        <UiText>{t("people.targetedInvite.accountBoundOnly")}</UiText>
      )}
      {issuedInviteId && !url ? (
        <UiButton
          label={t("people.directedInvite.reload")}
          variant="text"
          onPress={() => refresh(true)}
        />
      ) : null}
    </UiSection>
  );
}
