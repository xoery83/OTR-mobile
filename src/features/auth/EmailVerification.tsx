import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View, type TextInput } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppIcon } from "@/components/AppIcon";
import { SheetHeader } from "@/components/SheetHeader";
import { UiButton, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";

type ErrorNotice = {
  title: string;
  detail?: string;
  tone: "code" | "warning";
};

export function EmailVerification({
  email, heading, progress, length, code, onCodeChange, onVerify, onResend, onChangeEmail,
  onBack, close = false, verifying, busy, blocked, verificationDisabled, onRecover, error, sentAgain, retryAt,
}: {
  email: string;
  heading?: string;
  progress?: string;
  length: number;
  code: string;
  onCodeChange(code: string): void;
  onVerify(): void;
  onResend(): void;
  onChangeEmail(): void;
  onBack?: () => void;
  close?: boolean;
  verifying: boolean;
  busy: boolean;
  blocked?: boolean;
  verificationDisabled?: boolean;
  onRecover?(): void;
  error?: ErrorNotice;
  sentAgain?: boolean;
  retryAt?: number;
}) {
  useUiLocale();
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (retryAt === undefined) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const stop = setTimeout(() => clearInterval(timer), Math.max(0, retryAt - Date.now()) + 1000);
    return () => { clearInterval(timer); clearTimeout(stop); };
  }, [retryAt]);
  const seconds = retryAt === undefined ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000));
  const time = Math.floor(seconds / 60).toString().padStart(2, "0") + ":" +
    (seconds % 60).toString().padStart(2, "0");
  return (
    <SafeAreaProvider style={styles.page}>
      <SafeAreaView style={styles.page}>
        <SheetHeader
          title={t("auth.verifyTitle")}
          leadingIcon={close ? "close" : "back"}
          safeTop={false}
          leftDisabled={busy}
          onLeft={onBack ?? onChangeEmail}
        />
        <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
            <View style={styles.content}>
              <View style={styles.intro}>
                <View style={styles.mail} accessible={false} accessibilityElementsHidden>
                  <AppIcon name="envelope.badge.shield.half.filled" color={colors.accent} size={26} />
                </View>
                <UiText accessibilityRole="header" style={styles.heading}>{heading ?? t("auth.verifyCheckEmail")}</UiText>
                {progress ? <UiText accessibilityLiveRegion="polite" style={styles.detail}>{progress}</UiText> : null}
                <UiText style={styles.detail}>{t("auth.verifyInstruction", { length })}</UiText>
                <UiText selectable style={styles.address}>{email}</UiText>
                <UiButton label={t("auth.verifyChangeEmail")} variant="text" disabled={busy || blocked} onPress={onChangeEmail} />
              </View>
              <OtpDigits length={length} code={code} editable={!busy && !blocked}
                invalid={error?.tone === "code"} onChange={onCodeChange} />
              {error ? (
                <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[
                  styles.notice, error.tone === "code" ? styles.error : styles.warning,
                ]}>
                  <AppIcon name="exclamationmark.circle" color={error.tone === "code" ? colors.destructive : colors.warning} size={17} />
                  <View style={styles.noticeText}>
                    <UiText style={error.tone === "code" ? styles.errorText : styles.warningText}>{error.title}</UiText>
                    {error.detail ? <UiText style={error.tone === "code" ? styles.errorText : styles.warningText}>{error.detail}</UiText> : null}
                  </View>
                </View>
              ) : null}
              <UiButton label={t(verifying ? "auth.verifying" : "auth.verify")} onPress={onVerify}
                disabled={busy || blocked || verificationDisabled || code.length !== length} />
              {onRecover ? <UiButton variant="text" label={t("contactEmail.check")} disabled={busy} onPress={onRecover} /> : null}
              <View style={styles.resend}>
                <UiText style={styles.detail}>{t("auth.verifyDidNotReceive")}</UiText>
                <UiButton variant="text" disabled={busy || blocked || seconds > 0} onPress={onResend}
                  label={seconds > 0 ? t("auth.verifyResendIn", { time }) : t("auth.verifyResend")} />
                {sentAgain ? <UiText accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.sent}>
                  {t("auth.verifyCodeSentAgain")}
                </UiText> : null}
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

export function OtpDigits({ code, length, editable, invalid, onChange }: {
  code: string; length: number; editable: boolean; invalid: boolean; onChange(code: string): void;
}) {
  const styles = useThemedStyles(createStyles);
  const field = useRef<TextInput>(null);
  const [focus, setFocus] = useState(false);
  const [cursor, setCursor] = useState(0);
  const selection = useRef({ start: 0, end: 0 });
  const rowWidth = useRef(0);
  const touch = useRef<{ at: number; x: number } | null>(null);
  const selected = Math.min(cursor, length - 1);
  return (
    <View style={styles.digits} onLayout={({ nativeEvent }) => { rowWidth.current = nativeEvent.layout.width; }}>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.cells}>
        {Array.from({ length }, (_, i) => (
          <View key={i} style={[
            styles.cell, length === 8 && i === 4 && styles.group,
            invalid ? styles.invalidCell : focus && editable && i === selected ? styles.focusedCell : null,
          ]}>
            <UiText style={[styles.digit, !invalid && code.length === length && styles.completeDigit]} adjustsFontSizeToFit numberOfLines={1}>{code[i]}</UiText>
          </View>
        ))}
      </View>
      <UiTextInput
        ref={field}
        accessibilityLabel={t("auth.code")}
        accessibilityHint={t("auth.verifyDigitCount", { length })}
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        keyboardType="number-pad"
        caretHidden
        editable={editable}
        value={code}
        onChangeText={(value) => {
          const digits = value.replace(/[^0-9]/g, "");
          const { start, end } = selection.current;
          const inserted = value.slice(start, value.length - code.length + end).replace(/[^0-9]/g, "");
          onChange(digits.length > length && inserted.length === length ? inserted : digits.slice(0, length));
        }}
        onFocus={() => { setFocus(true); setCursor(code.length); }}
        onBlur={() => setFocus(false)}
        onSelectionChange={({ nativeEvent }) => {
          selection.current = nativeEvent.selection;
          setCursor(nativeEvent.selection.start);
        }}
        onTouchStart={({ nativeEvent }) => { touch.current = { x: nativeEvent.locationX, at: Date.now() }; }}
        onTouchEnd={() => {
          const start = touch.current;
          touch.current = null;
          if (!editable || !start || Date.now() - start.at > 350 || !rowWidth.current) return;
          const index = Math.max(0, Math.min(code.length, length - 1, Math.floor(start.x * length / rowWidth.current)));
          requestAnimationFrame(() => field.current?.setNativeProps({
            selection: { start: index, end: Math.min(code.length, index + 1) },
          }));
        }}
        style={[styles.input, !editable && styles.hiddenInput]}
      />
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.surface },
  scroll: { padding: visual.space.page, paddingBottom: visual.space.section },
  content: { alignSelf: "center", width: "100%", maxWidth: 480, gap: visual.space.row },
  intro: { gap: visual.space.row, alignItems: "center", paddingBottom: visual.space.row },
  mail: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.accentSurface,
    alignItems: "center", justifyContent: "center" },
  heading: { ...visual.type.section, fontSize: 23, color: colors.textPrimary, textAlign: "center" },
  detail: { ...visual.type.meta, color: colors.textSecondary, textAlign: "center" },
  address: { ...visual.type.row, fontWeight: "600", color: colors.textPrimary, textAlign: "center", maxWidth: "100%" },
  digits: { position: "relative" },
  cells: { flexDirection: "row", gap: 4 },
  cell: { flex: 1, minWidth: 0, minHeight: 52, borderRadius: 8, borderWidth: 1,
    borderColor: colors.separator, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" },
  group: { marginStart: 5 },
  focusedCell: { borderColor: colors.accent, borderWidth: 2 },
  invalidCell: { borderColor: colors.destructive, backgroundColor: colors.destructiveSurface },
  digit: { ...visual.type.row, fontSize: 23, fontWeight: "600", color: colors.textPrimary },
  completeDigit: { color: colors.accent },
  hiddenInput: { opacity: 0 },
  input: { ...StyleSheet.absoluteFill, width: "100%", minHeight: 0, padding: 0,
    borderWidth: 0, backgroundColor: colors.transparent, color: colors.transparent },
  notice: { padding: visual.space.row, borderRadius: visual.radius.control, flexDirection: "row", gap: 8 },
  noticeText: { flex: 1, gap: 3 },
  error: { backgroundColor: colors.destructiveSurface },
  errorText: { ...visual.type.meta, color: colors.destructive },
  warning: { backgroundColor: colors.warningSurface },
  warningText: { ...visual.type.meta, color: colors.warning },
  resend: { alignItems: "center", gap: 2 },
  sent: { ...visual.type.meta, color: colors.success, textAlign: "center" },
});
