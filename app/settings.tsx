import { isDevTripInvitationEnvironment } from "@/domain/trip/tripInvitationLink";
import { PersonAvatar } from "@/features/people/PersonRow";
import { UiSection, UiText } from "@/ui/controls";
import { accountPresentationName, maskEmail } from "@/components/globalMenuModel";
import {
  getUiAppearancePreference,
  subscribeUiAppearancePreference,
} from "@/native/uiAppearancePreference";
import { visual } from "@/ui/visual";
import {
  readCommittedLocalPrincipal,
  readCommittedLocalSession,
} from "@/data/auth/authRepository";
import {
  getDefaultAccountPrivateProfileEditor,
  readLocalAccountDisplayName,
} from "@/data/repositories/defaultAccountProfileRepository";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { systemMessage } from "@/ui/domainLabels";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";

import { AppIcon } from "@/components/AppIcon";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";

async function readAccountSummary() {
  const principal = await readCommittedLocalPrincipal();
  if (principal?.kind === "ACCOUNT") {
    const [session, savedName] = await Promise.all([
      readCommittedLocalSession(),
      readLocalAccountDisplayName(principal.accountId),
    ]);
    const identity = session?.identity;
    if (identity?.userId !== principal.accountId) return null;
    return {
      kind: principal.kind,
      name: savedName || accountPresentationName(identity),
      identifier: maskEmail(identity.email),
    };
  }
  if (principal?.kind === "GUEST") {
    const name = await getDefaultAccountPrivateProfileEditor()
      .then(async ({ scope, local }) => scope.accountId === principal.localId
        ? (await local.read(scope))?.draft.displayName.trim() ?? null
        : null)
      .catch(() => null);
    return { kind: principal.kind, name, identifier: null };
  }
  if (principal?.kind === "SIGNED_OUT") {
    return { kind: principal.kind, name: null, identifier: null };
  }
  return null;
}

export default function SettingsRoute() {
  const locale = useUiLocale();
  const appearance = useSyncExternalStore(
    subscribeUiAppearancePreference,
    getUiAppearancePreference,
    getUiAppearancePreference,
  );
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const generation = useSyncExternalStore(
    subscribeAccountGeneration, getAccountGeneration, getAccountGeneration,
  );
  const [account, setAccount] = useState<{
    generation: number;
    summary: Awaited<ReturnType<typeof readAccountSummary>>;
  } | null>(null);
  const summary = account?.generation === generation ? account.summary : null;
  const kind = summary?.kind;
  const developer = process.env.EXPO_PUBLIC_OTR_TESTFLIGHT_SHARED_DEV !== "1" &&
    process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev" && kind === "ACCOUNT";
  const accountName = summary?.name || t(
    kind === "SIGNED_OUT" ? "navigation.signIn" : "common.currentAccount",
  );
  const accountStatus = t(kind === "ACCOUNT" ? "settings.accountSignedIn"
    : kind === "GUEST" ? "settings.accountGuest" : "settings.accountSignedOut");
  const openAccount = () => router.push(
    kind === "GUEST" || kind === "SIGNED_OUT" ? "/foundation" : "/account",
  );
  useFocusEffect(useCallback(() => {
    let active = true;
    const current = () => active && generation === getAccountGeneration();
    void readAccountSummary()
      .then((value) => {
        if (current()) setAccount({ generation, summary: value });
      })
      .catch(() => {
        if (current()) setAccount({ generation, summary: null });
      });
    return () => { active = false; };
  }, [generation]));
  const [debugMode, setDebugMode] = useState(false);
  const [loadedGeneration, setLoadedGeneration] = useState<number | null>(null);
  const loading = loadedGeneration !== generation;
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!developer) return;
    let active = true;
    const current = () => active && getAccountGeneration() === generation;
    void getDefaultLedgerReportingRepository()
      .then((repository) => repository.getPreferences())
      .then((preferences) => {
        if (current()) {
          setDebugMode(preferences.debugMode);
          setMessage(null);
        }
      })
      .catch(() => {
        if (current()) setMessage(t("settings.loadFailed"));
      })
      .finally(() => {
        if (current()) setLoadedGeneration(generation);
      });
    return () => { active = false; };
  }, [developer, generation]);

  const toggleDebugMode = async (enabled: boolean) => {
    setDebugMode(enabled);
    setMessage(null);
    try {
      const repository = await getDefaultLedgerReportingRepository();
      await repository.setDebugMode(enabled);
    } catch {
      setDebugMode(!enabled);
      setMessage(t("settings.saveFailed"));
    }
  };

  return (
    <ScrollView
      style={styles.screen}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
    >
      {summary ? (
        <UiSection>
          <Pressable accessibilityRole="button"
            onPress={kind === "SIGNED_OUT" ? openAccount : () => router.push("/profile")}
            style={styles.accountSummary}>
            <PersonAvatar name={summary.name ?? ""} connected={kind === "ACCOUNT"} hidden />
            <View style={styles.grow}>
              {kind !== "GUEST" || summary.name ? (
                <UiText style={styles.accountName} numberOfLines={2}>{accountName}</UiText>
              ) : null}
              {summary.identifier ? <UiText style={styles.detail} numberOfLines={1}>{summary.identifier}</UiText> : null}
              <View style={styles.accountStatus}>
                {kind === "ACCOUNT" ? (
                  <AppIcon color={colors.accent} name="checkmark.circle" size={14} />
                ) : null}
                <UiText style={kind === "ACCOUNT" ? styles.signedIn : styles.detail}>
                  {accountStatus}
                </UiText>
              </View>
            </View>
            <AppIcon color={colors.textTertiary} name="chevron.right" size={14} />
          </Pressable>
        </UiSection>
      ) : null}
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {t("navigation.account")}
      </Text>
      <View style={styles.group}>
        <SettingRow
          icon="person.crop.circle"
          label={t("privateProfile.title")}
          value={t("settings.profileDescription")}
          onPress={() => router.push("/profile")}
        />
        <SettingRow
          divider
          icon="checkmark.shield"
          label={t(kind === "GUEST" || kind === "SIGNED_OUT" ? "navigation.signIn" : "settings.manageAccount")}
          value={kind === "ACCOUNT" ? t("settings.manageAccountDescription") : undefined}
          onPress={openAccount}
        />
        {isDevTripInvitationEnvironment(process.env.EXPO_PUBLIC_OTR_API_BASE_URL, process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT) ? (
          <SettingRow
            divider
            icon="link"
            label={t("people.pendingClaim.openLink")}
            onPress={() => router.push("/trip-invitations/link")}
          />
        ) : null}
        <SettingRow
          divider
          icon="sparkles"
          label={t("capture.composer.aiTitle")}
          onPress={() => router.push("/settings-ai-connections")}
        />
      </View>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {t("settings.preferences")}
      </Text>
      <View style={styles.group}>
        <SettingRow
          icon="globe"
          label={t("navigation.language")}
          value={t(locale === "en" ? "navigation.english" : "navigation.chinese")}
          onPress={() => router.push("/settings-language")}
        />
        <SettingRow
          divider
          icon="circle.lefthalf.filled"
          label={t("authSettings.appearance")}
          value={t(`authSettings.appearance.${appearance}`)}
          onPress={() => router.push("/settings-appearance")}
        />
      </View>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {t("navigation.dataSync")}
      </Text>
      <View style={styles.group}>
        <SettingRow
          icon="arrow.triangle.2.circlepath"
          label={t("navigation.dataSync")}
          onPress={() => router.push("/data-sync")}
        />
        <SettingRow
          divider
          icon="hand.raised"
          label={t("settings.privacyPolicy")}
          onPress={() => {
            void openBrowserAsync("https://www.xoery.art/privacy/").catch(() =>
              Alert.alert(t("settings.privacyPolicyUnavailable")),
            );
          }}
        />
      </View>
      {developer ? (
        <>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            {t("settings.developer")}
          </Text>
          <View style={styles.group}>
            {debugMode ? (
              <SettingRow
                icon="square.grid.2x2"
                label={t("fixture.open")}
                onPress={() => router.push("/ui-foundation-check")}
              />
            ) : null}
            <View style={styles.row}>
              <View style={styles.grow}>
                <Text style={styles.label}>{t("settings.debug")}</Text>
                <Text style={styles.detail}>{t("settings.debugDetail")}</Text>
              </View>
              {loading ? (
                <ActivityIndicator accessibilityLabel={t("settings.loadingDebug")} />
              ) : (
                <Switch
                  accessibilityLabel={t("settings.debug")}
                  onValueChange={(enabled) => void toggleDebugMode(enabled)}
                  trackColor={{ false: colors.separator, true: colors.accent }}
                  value={debugMode}
                />
              )}
            </View>
          </View>
        </>
      ) : null}
      {developer && !loading && message ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {systemMessage(message)}
        </Text>
      ) : null}
    </ScrollView>
  );
}

function SettingRow({
  divider,
  icon,
  label,
  value,
  onPress,
}: {
  divider?: boolean;
  icon: Parameters<typeof AppIcon>[0]["name"];
  label: string;
  value?: string;
  onPress: () => void;
}) {
  useUiLocale();
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={[styles.row, divider && styles.rowDivider]}>
      <AppIcon color={colors.textSecondary} name={icon} size={20} />
      <View style={styles.grow}>
        <Text style={styles.label}>{label}</Text>
        {value ? <Text style={styles.detail}>{value}</Text> : null}
      </View>
      <AppIcon color={colors.textTertiary} name="chevron.right" size={14} />
    </Pressable>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.background },
    content: {
      padding: visual.space.page,
      width: "100%",
      maxWidth: 640,
      alignSelf: "center",
    },
    sectionTitle: {
      ...visual.type.meta,
      color: colors.textSecondary,
      marginBottom: visual.space.heading,
      marginTop: visual.space.section,
    },
    group: {
      backgroundColor: colors.surface,
      borderRadius: visual.radius.card,
      overflow: "hidden",
    },
    row: {
      alignItems: "center",
      flexDirection: "row",
      gap: visual.space.row,
      minHeight: 58,
      paddingHorizontal: visual.space.row,
      paddingVertical: visual.space.heading,
    },
    rowDivider: { borderTopColor: colors.separator, borderTopWidth: StyleSheet.hairlineWidth },
    accountSummary: {
      alignItems: "center",
      flexDirection: "row",
      gap: visual.space.row,
      minHeight: 64,
    },
    accountName: { ...visual.type.section, color: colors.textPrimary },
    accountStatus: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
    signedIn: { ...visual.type.meta, color: colors.accent, flexShrink: 1 },
    grow: { flex: 1, minWidth: 0 },
    label: { ...visual.type.row, color: colors.textPrimary },
    detail: { ...visual.type.meta, color: colors.textSecondary, marginTop: 2, flexShrink: 1 },
    error: { color: colors.destructive, fontSize: 14, marginTop: 12 },
  });
