import type { FormSuggestion } from "./aiFormPopulation";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Keyboard, ScrollView, StyleSheet, View } from "react-native";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { ManualEditorHeader } from "./ManualEditorHeader";
import { UiButton, UiText } from "@/ui/controls";
import { UiChoiceChip } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { ManualEditorPresentation } from "./ManualEditorPresentation";

export type ManualDraftActions = {
  save(): Promise<string | undefined>;
  dirty(): boolean;
};

export type ManualDraftSlot = {
  suggestion?: FormSuggestion;
  addSuggestions?(suggestions: FormSuggestion[]): void;
  register(actions: ManualDraftActions): () => void;
  report(canSave: boolean): void;
};

type EditorProps = {
  tripId: string;
  initialDate: string | null;
  tripStartDate: string | null;
  tripEndDate: string | null;
  embedded: boolean;
  draftVisible?: boolean;
  draftSlot?: ManualDraftSlot;
  draftFooter?: ReactNode;
  onClose(): void;
  onSaved(itemId: string): void;
};

export function ManualCreateDrafts({
  renderDraft,
  title,
  generation,
  initialSuggestions,
  registerDismissHandler,
  ...props
}: EditorProps & {
  renderDraft(props: EditorProps): ReactNode;
  title: string;
  generation: number;
  initialSuggestions?: readonly FormSuggestion[];
  registerDismissHandler?: (handler: () => void) => () => void;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const nextId = useRef(initialSuggestions?.length || 1);
  const submitting = useRef(false);
  const alive = useRef(true);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [ready, setReady] = useState<Record<number, boolean>>({});
  const newDraft = (id: number, suggestion?: FormSuggestion) => {
    const actions = { current: null as ManualDraftActions | null };
    const slot: ManualDraftSlot = {
      suggestion,
      addSuggestions(suggestions) {
        if (submitting.current || !alive.current || generation !== getAccountGeneration())
          return;
        const added = suggestions.map((value) => newDraft(++nextId.current, value));
        setDrafts((list) => [...list, ...added]);
      },
      register(next) {
        actions.current = next;
        return () => {
          if (actions.current === next) actions.current = null;
        };
      },
      report: (allowed) =>
        setReady((values) =>
          values[id] === allowed ? values : { ...values, [id]: allowed },
        ),
    };
    return { id, actions, slot };
  };
  const [drafts, setDrafts] = useState(() =>
    initialSuggestions?.length
      ? initialSuggestions.map((suggestion, index) => newDraft(index + 1, suggestion))
      : [newDraft(1)],
  );
  const [selected, setSelected] = useState(1);
  const [saved, setSaved] = useState<Record<number, string>>({});
  const [failed, setFailed] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const current = () => alive.current && generation === getAccountGeneration();
  const finish = (ids: Record<number, string>) => {
    const first = Object.values(ids)[0];
    if (first) props.onSaved(first);
    else props.onClose();
  };
  const close = () => {
    if (!current() || submitting.current) return;
    const unsaved = drafts.some(
      (draft) => !saved[draft.id] && draft.actions.current?.dirty(),
    );
    if (!unsaved && !failed.length) {
      finish(saved);
      return;
    }
    Alert.alert(
      t("actionIsland.unsavedTitle"),
      t(
        Object.keys(saved).length
          ? "tripCreate.draftsPartialDismiss"
          : "actionIsland.unsavedHint",
      ),
      [
        { text: t("actionIsland.stay"), style: "cancel" },
        {
          text: t("actionIsland.discard"),
          style: "destructive",
          onPress: () => {
            if (current() && !submitting.current) finish(saved);
          },
        },
      ],
    );
  };

  const pending = drafts.filter(({ id }) => !saved[id]);
  const canSave = !saving && pending.some(({ id }) => ready[id]);
  const save = async () => {
    if (!canSave || submitting.current || !current()) return;
    submitting.current = true;
    setSaving(true);
    Keyboard.dismiss();
    const committed = { ...saved };
    const errors = new Set(failed);
    try {
      for (const { id, actions } of pending) {
        if (!current()) return;
        if (!ready[id]) continue;
        const itemId = await actions.current?.save().catch(() => undefined);
        if (!current()) return;
        if (itemId) {
          committed[id] = itemId;
          errors.delete(id);
          setSaved({ ...committed });
        } else {
          errors.add(id);
        }
      }
      setFailed([...errors]);
      if (drafts.every(({ id }) => committed[id])) finish(committed);
      else setSelected([...errors][0] ?? pending.find(({ id }) => !committed[id])!.id);
    } finally {
      submitting.current = false;
      if (current()) setSaving(false);
    }
  };

  const add = () => {
    if (!current() || submitting.current) return;
    Keyboard.dismiss();
    const id = ++nextId.current;
    setDrafts((list) => [...list, newDraft(id)]);
    setSelected(id);
  };

  const remove = () => {
    if (!current() || submitting.current || drafts.length === 1 || saved[selected])
      return;
    const discard = () => {
      if (!current() || submitting.current) return;
      const remaining = drafts.filter(({ id }) => id !== selected);
      setDrafts(remaining);
      setSelected((remaining.find(({ id }) => !saved[id]) ?? remaining[0]).id);
      setFailed((errors) => errors.filter((id) => id !== selected));
    };
    const draft = drafts.find(({ id }) => id === selected);
    if (!failed.includes(selected) && !draft?.actions.current?.dirty()) discard();
    else
      Alert.alert(t("actionIsland.unsavedTitle"), t("actionIsland.unsavedHint"), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("actionIsland.discard"), style: "destructive", onPress: discard },
      ]);
  };

  return (
    <ManualEditorPresentation
      embedded
      registerDismissHandler={registerDismissHandler}
      onClose={close}
    >
      <View style={styles.body}>
        <ManualEditorHeader
          title={title}
          category="form"
          rightLabel={t("ui.save")}
          rightDisabled={!canSave}
          onRight={() => void save()}
          leftLabel={t(Object.keys(saved).length ? "common.close" : "common.cancel")}
          leftDisabled={saving}
          onLeft={close}
        />
        {drafts.length > 1 && <View>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.controls}
          >
            {drafts.map(({ id }, index) => (
                <UiChoiceChip
                  key={id}
                  compact
                  label={t(
                    saved[id]
                      ? "tripCreate.draftSaved"
                      : failed.includes(id)
                        ? "tripCreate.draftFailed"
                        : ready[id]
                          ? "tripCreate.draftReady"
                          : "tripCreate.draftEditing",
                    { number: index + 1 },
                  )}
                  selected={id === selected}
                  onPress={() => {
                    if (!submitting.current) {
                      Keyboard.dismiss();
                      setSelected(id);
                    }
                  }}
                />
              ))}
          </ScrollView>
        </View>}
        {drafts.map(({ id, slot }) => (
          <View
            key={id}
            style={id === selected ? styles.body : styles.hidden}
            pointerEvents={saving ? "none" : "auto"}
            accessibilityElementsHidden={saving || id !== selected}
          >
            {saved[id] ? (
              <UiText style={styles.status}>{t("tripCreate.draftQueuedHint")}</UiText>
            ) : (
              <>
                {drafts.length > 1 && (
                  <UiButton
                    label={t("tripCreate.removeDraft")}
                    variant="text"
                    disabled={saving}
                    onPress={remove}
                  />
                )}
                {renderDraft({
                  ...props,
                  initialDate: slot.suggestion ? null : props.initialDate,
                  embedded: true,
                  draftVisible: id === selected && !saving,
                  onSaved: ignoreSaved,
                  draftSlot: slot,
                  draftFooter: id === selected ? (
                    <UiButton
                      label={t("tripCreate.addDraft")}
                      variant="text"
                      disabled={saving || !ready[id]}
                      onPress={add}
                    />
                  ) : null,
                })}
              </>
            )}
          </View>
        ))}
      </View>
    </ManualEditorPresentation>
  );
}

function ignoreSaved() {}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1 },
    hidden: { display: "none" },
    controls: {
      alignItems: "center",
      paddingHorizontal: visual.space.card,
      gap: visual.space.card,
    },
    status: {
      ...visual.type.meta,
      color: colors.textSecondary,
      padding: visual.space.card,
    },
  });
