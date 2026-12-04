import { useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { SheetScrollView } from "@/components/SheetScrollView";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import type { DetailEditorPresentation } from "./hostedManualItinerary";
import { HostedManualEditorIntent, ManualEditorHeader } from "./ManualEditorHeader";
import { ManualEditorPresentation } from "./ManualEditorPresentation";
import { PlanParticipantsPicker } from "./PlanParticipantsField";
import type { ParticipantPickerProps, Participation } from "./participantPickerHandoff";

type Props = DetailEditorPresentation & {
  selection: Pick<ParticipantPickerProps, "value" | "options">;
  save(value: Participation, isCurrent: () => boolean): Promise<{ itemId: string }>;
};

function sameParticipation(a: Participation, b: Participation) {
  return a.mode === b.mode && (a.mode === "SELF"
    ? a.selfPersonId === b.selfPersonId
    : a.people.length === b.people.length && a.people.every(id => b.people.includes(id)));
}

export function DirectParticipantsEditor({ selection, save, onClose, onSaved, registerDismissHandler }: Props) {
  useUiLocale();
  const intent = useContext(HostedManualEditorIntent);
  const [generation] = useState(getAccountGeneration);
  const mounted = useRef(false);
  const busy = useRef(false);
  const attempt = useRef<Participation | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const current = () => mounted.current && generation === getAccountGeneration() && intent?.() === true;
  const close = useCallback(() => {
    if (!busy.current) onClose();
  }, [onClose]);
  const complete = async (draft: Participation) => {
    if (!current() || busy.current) return;
    if (!attempt.current && sameParticipation(selection.value, draft)) {
      close();
      return;
    }
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      const result = await save(attempt.current ??= draft, current);
      if (current()) onSaved(result.itemId);
    } catch {
      if (current()) setFailed(true);
    } finally {
      busy.current = false;
      if (current()) setSaving(false);
    }
  };
  return (
    <ManualEditorPresentation embedded registerDismissHandler={registerDismissHandler} onClose={close}>
      <PlanParticipantsPicker {...selection} disabled={saving || failed} onDone={draft => void complete(draft)}>
        {(action, content) => (
          <>
            <ManualEditorHeader
              category="picker"
              title={t("tripCreate.planParticipants")}
              onLeft={close}
              leftDisabled={saving}
              rightLabel={failed ? t("common.tryAgain") : action.label}
              rightDisabled={failed ? saving : action.disabled}
              onRight={failed ? () => { if (attempt.current) void complete(attempt.current); } : action.onPress}
            />
            <SheetScrollView>
              {failed ? <UiText accessibilityRole="alert">{t("dayFeed.unavailable")}</UiText> : null}
              {content}
            </SheetScrollView>
          </>
        )}
      </PlanParticipantsPicker>
    </ManualEditorPresentation>
  );
}
