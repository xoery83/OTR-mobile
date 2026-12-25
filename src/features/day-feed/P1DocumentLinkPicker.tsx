import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, StyleSheet, View } from "react-native";
import { useFocusEffect, useNavigation } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { SafeAreaView } from "react-native-safe-area-context";
import { SheetHeader } from "@/components/SheetHeader";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readItemDocumentLinkPicker, type ItemOriginalSource } from "@/data/operations/p1DocumentLinks";
import { coreDocumentDisplayTitle } from "@/features/documents/documentListPresentation";
import { UiButton, UiText } from "@/ui/controls";
import { UiChoiceChip } from "@/ui/forms";
import { formatUiDate, t } from "@/ui/locale";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import { hostedP1DocumentLinkEnabled, notifyP1DocumentLink, releaseP1DocumentLink, stageP1DocumentLink } from "./p1DocumentLinkSheet";

type Picker = NonNullable<Awaited<ReturnType<typeof readItemDocumentLinkPicker>>>;

export function DocumentLinkProgress() {
  const styles = useThemedStyles(createStyles);
  const label = t("documents.linkSaving");
  return (
    <View style={styles.progress} accessible accessibilityRole="progressbar"
      accessibilityLabel={label} accessibilityState={{ busy: true }}>
      <ActivityIndicator color={styles.progressText.color} />
      <UiText style={styles.progressText} accessibilityLiveRegion="polite">{label}</UiText>
    </View>
  );
}

export function DocumentLinkChoices({ picker, selected, disabled, failed, onSelect, onPickOriginal }: {
  picker: Picker;
  selected: Picker["candidates"][number] | null;
  disabled: boolean;
  failed: boolean;
  onSelect(document: Picker["candidates"][number]): void;
  onPickOriginal(source: ItemOriginalSource): void;
}) {
  const styles = useThemedStyles(createStyles);
  return <>
    {picker.canAddOriginal ? (
      <>
        <UiButton label={t("capture.photos")} variant="secondary" disabled={disabled} onPress={() => onPickOriginal("photos")} />
        <UiButton label={t("capture.files")} variant="secondary" disabled={disabled} onPress={() => onPickOriginal("files")} />
      </>
    ) : null}
    {picker.candidates.map(document => (
      <UiChoiceChip
        key={document.id}
        label={t("documents.linkChoice", {
          title: coreDocumentDisplayTitle(document, t("capture.ai.submittedText")),
          date: formatUiDate(new Date(document.recordedAt), { dateStyle: "medium", timeStyle: "short" }),
        })}
        selected={selected?.id === document.id}
        disabled={disabled}
        onPress={() => onSelect(document)}
      />
    ))}
    {failed ? <UiText accessibilityRole="alert" style={styles.error}>{t("documents.linkFailed")}</UiText> : null}
  </>;
}

export function useItemDocumentLinks(
  tripId: string,
  itemId: string,
  generation: number,
  revision: number,
  onQueued: () => void,
  enabled = true,
) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const root = useNavigation("/");
  const route = useRoute();
  const key = `${route.key}:${generation}:${tripId}:${itemId}:${enabled}`;
  const lease = useRef<{ key: string } | null>(null);
  const liveRevision = useRef(revision);
  const invocation = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    liveRevision.current = revision;
    notifyP1DocumentLink(invocation.current);
  }, [revision]);
  useLayoutEffect(() => {
    lease.current = { key };
    return () => {
      lease.current = null;
      releaseP1DocumentLink(invocation.current);
    };
  }, [key]);
  const [choices, setChoices] = useState<{ key: string; revision: number; picker: Picker } | null>(
    null,
  );
  const [opened, setOpened] = useState<typeof choices>(null);
  const [selected, setSelected] = useState<Picker["candidates"][number] | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const focus = useRef<{ key: string } | null>(null);
  const busy = useRef(false);

  useFocusEffect(
    useCallback(() => {
      focus.current = { key };
      return () => {
        focus.current = null;
        setOpened(null);
      };
    }, [key]),
  );
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let active = true;
      void readItemDocumentLinkPicker(tripId, itemId, generation)
        .then((picker) => {
          if (active && generation === getAccountGeneration())
            setChoices(picker ? { key, revision, picker } : null);
        })
        .catch(() => {
          if (active) setChoices(null);
        });
      return () => {
        active = false;
      };
    }, [tripId, itemId, generation, key, revision, enabled]),
  );

  const current = (scope: typeof focus.current) =>
    scope !== null &&
    focus.current === scope &&
    scope.key === key &&
    lease.current?.key === key &&
    generation === getAccountGeneration();
  const close = () => {
    if (!busy.current) setOpened(null);
  };
  async function save(source?: ItemOriginalSource) {
    const token = focus.current;
    if (busy.current || !opened || (source ? !opened.picker.canAddOriginal : !selected)) return;
    const stillCurrent = () => current(token) && liveRevision.current === opened.revision;
    if (!stillCurrent()) return;
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      if (source) {
        if (!await opened.picker.addOriginal(source, stillCurrent)) return;
      } else if (selected) {
        await opened.picker.save(selected, stillCurrent);
      }
      if (current(token)) {
        setOpened(null);
        onQueued();
      }
    } catch {
      if (stillCurrent()) setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const picker = choices?.key === key ? choices.picker : null;
  const modal = opened?.key === key && opened.revision === revision ? opened.picker : null;
  const openHosted = () => {
    const state = root.getState();
    const token = lease.current;
    if (!picker || !token || !state || state.routes[state.index]?.key !== route.key) return true;
    const isCurrent = () => {
      const origin = root.getState()?.routes.find(candidate => candidate.key === route.key);
      const params = origin?.params;
      return token === lease.current && generation === getAccountGeneration() && !!params &&
        "tripId" in params && params.tripId === tripId && "itemId" in params && params.itemId === itemId;
    };
    const id = stageP1DocumentLink({
      generation, tripId, itemId, itemRevision: picker.itemRevision, itemPredecessor: picker.itemPredecessor, originKey: route.key, isCurrent,
      revisionCurrent: () => liveRevision.current === revision,
      onQueued: () => {
        const current = root.getState();
        if (current?.routes[current.index]?.key === route.key) onQueued();
      },
    });
    if (!id) return true;
    root.dispatch({
      type: "PUSH", target: state.key, source: route.key,
      payload: { name: "p1-document-link", params: { invocation: id, screen: "index", params: { invocation: id } } },
    });
    const opened = root.getState();
    const active = opened?.routes[opened.index];
    if (active?.name === "p1-document-link" && active.params && "invocation" in active.params &&
        active.params.invocation === id) {
      invocation.current = id;
      return true;
    }
    releaseP1DocumentLink(id);
    const returned = root.getState();
    return !isCurrent() || returned?.routes[returned.index]?.key !== route.key;
  };
  return {
    open: picker?.canAddOriginal || picker?.candidates.length
      ? () => {
          if (!current(focus.current) || busy.current) return;
          if (hostedP1DocumentLinkEnabled && openHosted()) return;
          setSelected(null);
          setFailed(false);
          setOpened({ key, revision, picker });
        }
      : undefined,
    pending: picker?.pendingLink ? (
      <UiText style={styles.notice}>
        {t("documents.linkPending")}
      </UiText>
    ) : null,
    dialog: modal ? (
      <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
        <SafeAreaView edges={["bottom"]} style={styles.root}>
          <SheetHeader
            category="picker"
            surface="background"
            title={t("ui.addAttachment")}
            onLeft={close}
            leftDisabled={saving}
            rightLabel={t("ui.save")}
            rightDisabled={!selected || saving}
            onRight={() => void save()}
            wrapActions
          />
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            <DocumentLinkChoices
              picker={modal}
              selected={selected}
              disabled={saving}
              failed={failed}
              onSelect={document => { if (!busy.current) setSelected(document); }}
              onPickOriginal={source => { void save(source); }}
            />
          </ScrollView>
          {saving ? <DocumentLinkProgress /> : null}
        </SafeAreaView>
      </Modal>
    ) : null,
  };
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    content: { padding: visual.space.page, gap: visual.space.heading },
    progress: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: visual.space.heading, padding: visual.space.page, backgroundColor: colors.background },
    progressText: { ...visual.type.row, color: colors.textSecondary, flexShrink: 1 },
    notice: { ...visual.type.meta, color: colors.textSecondary, margin: visual.space.page },
    error: { ...visual.type.row, color: colors.destructive },
  });
