import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActionSheetIOS,
  Alert,
  Clipboard,
  findNodeHandle,
  Platform,
  Share,
  StyleSheet,
  View,
} from "react-native";
import { useFocusEffect } from "expo-router";
import { createTargetedMemberLinkRepository } from "@/data/repositories/targetedMemberLinkRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import {
  compactDevTripInvitationUrl,
  shareTripInvitationUrl,
} from "@/domain/trip/tripInvitationLink";
import { createUuid } from "@/domain/localId";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { AppIcon } from "@/components/AppIcon";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { encodeTripInvitationQr } from "./encodeTripInvitationQr";
import { TripInvitationQr } from "./TripInvitationQr";

const links = createTargetedMemberLinkRepository(requireAdoptedUserId);
type Link = NonNullable<Awaited<ReturnType<typeof links.current>>>;
enum LinkAction {
  Copy,
  Share,
  Qr,
  Revoke,
  Replace,
}
type Operation =
  | { action: LinkAction.Copy | LinkAction.Share | LinkAction.Qr }
  | { action: LinkAction.Revoke | LinkAction.Replace; inviteId: string };

function url(link: Link) {
  return compactDevTripInvitationUrl(
    shareTripInvitationUrl(
      {
        tripId: link.tripId,
        inviteId: link.inviteId,
        token: `tml1_${link.token}`,
      },
      process.env.EXPO_PUBLIC_OTR_API_BASE_URL,
      process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT,
    ),
  );
}

export function TargetedMemberLinkCard({
  context,
  personId,
}: {
  context?: AccountRequestContext;
  personId: string;
}) {
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const menuAnchor = useRef<View>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState<string>();
  const active = useRef(0);
  const revision = useRef(0);
  const busy = useRef(false);
  const operationId = useRef<string | null>(null);
  const replacement = useRef<{ predecessor: string; operationId: string } | undefined>(
    undefined,
  );
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const accountId = context?.accountId;
  const tripId = context?.tripId;
  const generation = context?.generation;
  useFocusEffect(
    useCallback(() => {
      const ticket = ++active.current;
      const started = revision.current;
      setCopied(false);
      if (accountId && tripId && generation !== undefined) {
        void links
          .current({ accountId, tripId, generation }, personId)
          .then((value) => {
            if (
              ticket === active.current &&
              started === revision.current &&
              generation === getAccountGeneration()
            )
              setLink(value);
          })
          .catch(() => {});
      }
      return () => {
        active.current++;
        clearTimeout(copiedTimer.current);
      };
    }, [accountId, generation, personId, tripId]),
  );

  const expiry = link?.expiresAt;
  useEffect(() => {
    if (!expiry) return;
    const timer = setTimeout(
      () => {
        setLink(null);
        setQr(undefined);
        setCopied(false);
        revision.current++;
      },
      Math.max(0, new Date(expiry).getTime() - new Date().getTime()),
    );
    return () => clearTimeout(timer);
  }, [expiry]);

  async function run(operation: Operation) {
    if (!context || busy.current || generation !== getAccountGeneration()) return;
    const ticket = active.current;
    const current = () =>
      ticket === active.current && generation === getAccountGeneration();
    busy.current = true;
    revision.current++;
    setWorking(true);
    setFailed(false);
    try {
      if (operation.action !== LinkAction.Copy) setCopied(false);
      if (operation.action === LinkAction.Revoke) {
        await links.revoke(context, personId, operation.inviteId);
        if (current()) {
          setLink(null);
          setQr(undefined);
          setCopied(false);
        }
        return;
      }
      if (operation.action === LinkAction.Replace) {
        if (replacement.current?.predecessor !== operation.inviteId) {
          replacement.current = {
            predecessor: operation.inviteId,
            operationId: createUuid(),
          };
        }
        const next = await links.issue(
          context,
          personId,
          replacement.current.operationId,
          operation.inviteId,
        );
        replacement.current = undefined;
        if (current()) {
          setLink(next);
          setQr(undefined);
        }
        return;
      }
      if (
        operation.action === LinkAction.Qr &&
        qr &&
        link &&
        Date.parse(link.expiresAt) > Date.now()
      ) {
        setQr(undefined);
        return;
      }
      let usable = link && Date.parse(link.expiresAt) > Date.now() ? link : null;
      if (!usable) {
        // Retain the same operation after a failed response. The server also serializes get-or-create.
        operationId.current ??= createUuid();
        usable = await links.issue(context, personId, operationId.current);
        operationId.current = null;
      }
      if (!current()) return;
      setLink(usable);
      const linkUrl = url(usable);
      if (operation.action === LinkAction.Copy) {
        Clipboard.setString(linkUrl);
        setCopied(true);
        clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => {
          if (current()) setCopied(false);
        }, 1800);
      } else if (operation.action === LinkAction.Share) {
        const message = t("people.targetedInvite.bearerShare");
        await Share.share(
          Platform.OS === "ios"
            ? { url: linkUrl, message }
            : { message: `${message}\n${linkUrl}` },
        );
      } else {
        setQr(linkUrl);
      }
    } catch {
      if (current()) setFailed(true);
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  const copyLink = () => {
    void run({ action: LinkAction.Copy });
  };
  const shareLink = () => {
    void run({ action: LinkAction.Share });
  };
  const toggleQr = () => {
    void run({ action: LinkAction.Qr });
  };
  const manageLink = () => {
    if (!link || working || Date.parse(link.expiresAt) <= Date.now()) return;
    const { inviteId } = link;
    const ticket = active.current;
    const confirm = (action: LinkAction.Replace | LinkAction.Revoke) => {
      if (ticket !== active.current || generation !== getAccountGeneration()) return;
      const replacing = action === LinkAction.Replace;
      const label = t(
        replacing
          ? "people.targetedInvite.replaceLink"
          : "people.targetedInvite.revokeLink",
      );
      Alert.alert(label, t("people.targetedInvite.invalidateLink"), [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: label,
          style: "destructive",
          onPress: () => {
            if (ticket === active.current && generation === getAccountGeneration())
              void run({ action, inviteId });
          },
        },
      ]);
    };
    const replace = t("people.targetedInvite.replaceLink");
    const revoke = t("people.targetedInvite.revokeLink");
    const cancel = t("common.cancel");
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [replace, revoke, cancel],
          cancelButtonIndex: 2,
          destructiveButtonIndex: 1,
          anchor: findNodeHandle(menuAnchor.current) ?? undefined,
        },
        (index) => {
          if (index === 0) confirm(LinkAction.Replace);
          if (index === 1) confirm(LinkAction.Revoke);
        },
      );
    } else {
      Alert.alert(t("people.targetedInvite.manageLink"), undefined, [
        { text: replace, onPress: () => confirm(LinkAction.Replace) },
        { text: revoke, onPress: () => confirm(LinkAction.Revoke) },
        { text: cancel, style: "cancel" },
      ]);
    }
  };

  return (
    <UiSection>
      <View style={styles.headingRow}>
        <UiText accessibilityRole="header" style={styles.heading}>
          {t("people.targetedInvite.linkTitle")}
        </UiText>
        {link ? (
          <View ref={menuAnchor} collapsable={false}>
            <UiButton
              label=""
              accessibilityLabel={t("people.targetedInvite.manageLink")}
              icon={<AppIcon name="ellipsis" color={colors.textSecondary} />}
              size="compact"
              variant="text"
              disabled={working}
              onPress={manageLink}
            />
          </View>
        ) : null}
      </View>
      <UiText style={styles.help}>{t("people.targetedInvite.bearerHelp")}</UiText>
      <UiButton
        label={t(copied ? "people.tripLink.copied" : "people.targetedInvite.copyLink")}
        disabled={!context || working}
        size="compact"
        icon={<AppIcon name="doc.on.doc" color={colors.onAccent} size={18} />}
        onPress={copyLink}
      />
      <View style={styles.actions}>
        <UiButton
          label={t("people.targetedInvite.shareLink")}
          icon={<AppIcon name="square.and.arrow.up" color={colors.accent} size={17} />}
          size="compact"
          disabled={!context || working}
          variant="text"
          onPress={shareLink}
        />
        <UiButton
          label={t(qr ? "people.tripLink.hideQr" : "people.targetedInvite.qr")}
          icon={<AppIcon name="qrcode" color={colors.accent} size={17} />}
          size="compact"
          disabled={!context || working}
          variant="text"
          onPress={toggleQr}
        />
      </View>
      {qr ? <TripInvitationQr code={encodeTripInvitationQr(qr)} /> : null}
      {failed ? (
        <UiText accessibilityRole="alert">
          {t("people.targetedInvite.actionFailed")}
        </UiText>
      ) : null}
      {link ? (
        <UiText style={styles.expiry}>
          {t("people.tripLink.expiry", {
            date: formatUiDate(new Date(link.expiresAt), {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
          })}
        </UiText>
      ) : null}
    </UiSection>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    headingRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: visual.space.heading,
    },
    heading: { ...visual.type.section, color: colors.textPrimary, flexShrink: 1 },
    help: { ...visual.type.meta, color: colors.textSecondary },
    actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-around" },
    expiry: { ...visual.type.meta, color: colors.textSecondary, textAlign: "center" },
  });
