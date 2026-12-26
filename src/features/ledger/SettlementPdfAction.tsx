import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Modal, ScrollView, StyleSheet, View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Crypto from "expo-crypto";
import * as Sharing from "expo-sharing";
import { File } from "expo-file-system";
import { SheetHeader } from "@/components/SheetHeader";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { assertAccountRequestContext, captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { openDatabase } from "@/data/db/database";
import { createLedgerStatementPdfRepository } from "@/data/repositories/ledgerStatementPdfRepository";
import { isFocusedExpenseLedgerReadDenied } from "@/data/sync/ledgerReportingCoordinator";
import { settlementPdfLayout, statementPdfFilename } from "@/domain/ledger/statementPdf/layout";
import type { StatementLanguage, StatementScope, StatementSource } from "@/domain/ledger/statementPdf/statement";
import { getSettlementPdfNative } from "@/native/settlementPdf";
import { UiButton, UiText } from "@/ui/controls";
import { UiChoiceChip } from "@/ui/forms";
import { formatUiDate, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import { readSharedSettlementProjection } from "./settlementSummaryProjection";

const scopes = ["FULL", "SUMMARY", "INDIVIDUAL"] as const;
const languages = ["zh-Hans", "en"] as const;

type Prepared = {
  key: string;
  context: Awaited<ReturnType<typeof captureAccountRequestContext>>;
  repository: ReturnType<typeof createLedgerStatementPdfRepository>;
  options: Awaited<ReturnType<ReturnType<typeof createLedgerStatementPdfRepository>["choices"]>>;
};

export function useSettlementPdfAction(journeyId: string | undefined, source: StatementSource | null, enabled = true) {
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration);
  const [focused, setFocused] = useState(false);
  const bridge = getSettlementPdfNative();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const sourceKey = source ? JSON.stringify(source) : null;
  const key = journeyId && sourceKey && enabled && focused && bridge ? JSON.stringify([generation, journeyId, sourceKey]) : null;

  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  useEffect(() => {
    if (!key || !journeyId || !sourceKey) return;
    let alive = true;
    const snapshotRef = JSON.parse(sourceKey) as StatementSource;
    void (async () => {
      const context = await captureAccountRequestContext(journeyId, requireAdoptedUserId);
      const repo = createLedgerStatementPdfRepository(await openDatabase(), {
        assertCurrent: scope => assertAccountRequestContext(scope, requireAdoptedUserId),
        readPreview: (scope, memberId) => {
          const current = readSharedSettlementProjection(scope.tripId);
          return current?.actorMemberId === memberId && current.projection.freshness === "CURRENT"
            ? current.preview : null;
        },
        isReadDenied: isFocusedExpenseLedgerReadDenied,
      });
      const options = await repo.choices(context, snapshotRef);
      if (alive) setPrepared({ key, context, repository: repo, options });
    })().catch(() => {
      if (alive) setPrepared(null);
    });
    return () => { alive = false; };
  }, [journeyId, key, sourceKey]);

  const valid = key && prepared?.key === key ? prepared : null;
  const open = useCallback(() => { if (key && valid) setOpenFor(key); }, [key, valid]);
  const dismiss = useCallback(() => setOpenFor(null), []);
  return {
    open: valid ? open : null,
    sheet: openFor && openFor === key && valid && bridge && source ? (
      <SettlementPdfSheet
        key={key}
        prepared={valid}
        source={source}
        bridge={bridge}
        onClose={dismiss}
      />
    ) : null,
  };
}

export function SettlementPdfSheet({
  prepared, source, bridge, onClose,
}: {
  prepared: Prepared;
  source: StatementSource;
  bridge: NonNullable<ReturnType<typeof getSettlementPdfNative>>;
  onClose(): void;
}) {
  const uiLocale = useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { context, repository, options } = prepared;
  const [scope, setScope] = useState<StatementScope>("FULL");
  const [memberId, setMemberId] = useState(options.members.some(member => member.id === options.actorMemberId)
    ? options.actorMemberId : options.members[0]?.id);
  const [language, setLanguage] = useState<StatementLanguage>(uiLocale);
  const [busy, setBusy] = useState(false);
  const [needsSync, setNeedsSync] = useState<boolean | null>(null);
  const active = useRef<{ id: string; cancelled: boolean; handedOff: boolean } | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const operation = active.current;
      if (operation && !operation.handedOff) {
        operation.cancelled = true;
        bridge.cancel(operation.id);
      }
    };
  }, [bridge]);
  const ensureCurrent = (operation: NonNullable<typeof active.current>) => {
    if (operation.cancelled || !mounted.current || getAccountGeneration() !== context.generation)
      throw new Error("STATEMENT_CANCELLED");
  };
  const close = () => {
    const operation = active.current;
    if (operation && !operation.handedOff) {
      operation.cancelled = true;
      bridge.cancel(operation.id);
    }
    onClose();
  };
  const generate = async () => {
    if (active.current) return;
    const operation = { id: Crypto.randomUUID(), cancelled: false, handedOff: false };
    active.current = operation;
    setBusy(true);
    setNeedsSync(null);
    let archived: { filename: string; partition: string } | null = null;
    try {
      const request = {
        source, scope, language, memberId: scope === "INDIVIDUAL" ? memberId : undefined,
        generatedAt: new Date().toISOString(),
      };
      if (!(await Sharing.isAvailableAsync())) throw new Error("STATEMENT_SHARE_UNAVAILABLE");
      const statement = await repository.statement(context, request);
      ensureCurrent(operation);
      const filename = statementPdfFilename(statement);
      const partition = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, context.accountId);
      ensureCurrent(operation);
      const uri = await bridge.render(operation.id, filename, JSON.stringify(settlementPdfLayout(statement)));
      const verify = async () => {
        const current = await repository.statement(context, request);
        if (JSON.stringify(current) !== JSON.stringify(statement)) throw new Error("STATEMENT_SYNC_REQUIRED");
        ensureCurrent(operation);
      };
      await verify();
      if (!new File(uri).exists) throw new Error("STATEMENT_FILE_UNAVAILABLE");
      await bridge.archive(operation.id, filename, partition);
      archived = { filename, partition };
      await verify();
      operation.handedOff = true;
      await Sharing.shareAsync(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
      if (mounted.current) onClose();
    } catch (failure) {
      if (archived && !operation.handedOff) await bridge.discardArchive(operation.id, archived.filename, archived.partition).catch(() => {});
      if (mounted.current && !operation.cancelled) setNeedsSync(
        failure instanceof Error && /^STATEMENT_(SYNC_REQUIRED|FORBIDDEN|INCOMPLETE)$/.test(failure.message),
      );
    } finally {
      await bridge.discard(operation.id).catch(() => {});
      active.current = null;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={styles.surface}>
        <SheetHeader category="action" title={t("settlementPdf.export")} onLeft={close} safeTop={false} />
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <UiText accessibilityRole="header" style={styles.title}>{options.title}</UiText>
          <UiText>{t(`settlementPdf.${options.status}`)} · {formatUiDate(new Date(options.snapshotAt), {
            dateStyle: "medium", timeStyle: "short",
          })}</UiText>
          <UiText accessibilityRole="header" style={styles.title}>{t("settlementPdf.scope")}</UiText>
          <View style={styles.choices}>
            {scopes.map(value => (
              <UiChoiceChip key={value} label={t(`settlementPdf.${value}`)} selected={scope === value}
                disabled={busy || (value === "INDIVIDUAL" && !options.members.length)} onPress={() => setScope(value)} />
            ))}
          </View>
          {scope === "INDIVIDUAL" ? (
            <>
              <UiText accessibilityRole="header" style={styles.title}>{t("settlementPdf.member")}</UiText>
              <View style={styles.choices}>{options.members.map(member => (
                <UiChoiceChip key={member.id} label={member.name} disabled={busy}
                  selected={member.id === memberId} onPress={() => setMemberId(member.id)} />
              ))}</View>
            </>
          ) : <UiText>{t("settlementPdf.groupWarning")}</UiText>}
          <UiText accessibilityRole="header" style={styles.title}>{t("settlementPdf.language")}</UiText>
          <View style={styles.choices}>{languages.map(value => (
            <UiChoiceChip key={value} label={t(value === "en" ? "settlementPdf.english" : "settlementPdf.chinese")}
              selected={language === value} onPress={() => setLanguage(value)} disabled={busy} />
          ))}</View>
          {needsSync !== null ? <UiText accessibilityLiveRegion="polite">{t(needsSync ? "settlementPdf.sync" : "settlementPdf.failed")}</UiText> : null}
          {busy ? <ActivityIndicator accessibilityLabel={t("settlementPdf.generating")} /> : null}
          <UiButton label={t(busy ? "settlementPdf.generating" : "settlementPdf.generate")}
            onPress={() => void generate()} disabled={busy} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  surface: { flex: 1, backgroundColor: colors.surface },
  body: { padding: visual.space.section, gap: visual.space.section },
  title: { ...visual.type.row, color: colors.textPrimary },
  choices: { gap: visual.space.heading, flexDirection: "row", flexWrap: "wrap" },
});
