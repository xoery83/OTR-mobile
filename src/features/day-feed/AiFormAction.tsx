import type { FormScanSource } from "./formScanSourceHandoff";
import { visual } from "@/ui/visual";
import { isDevSyncTransport } from "@/data/operations/transportMode";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Clipboard, Keyboard, Linking, StyleSheet, View } from "react-native";
import { ItineraryEntryRow } from "./ItineraryEntryRow";
import { createBookingImportView, OpenBookingImportContext, type BookingImportEntry } from "./bookingImportHandoff";
import { SheetActionOverlay } from "@/components/SheetActionOverlay";
import { AppIcon } from "@/components/AppIcon";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { isCaptureRequestError } from "@/data/operations/captureRequestError";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { ManualFormOriginal } from "@/data/repositories/manualFormDocuments";
import { createUuid } from "@/domain/localId";
import {
  flightRequest,
  type AiAdvice,
  type AiBinding,
  type AiFamily,
  type AiMaterial,
  type FormRequest,
} from "@/domain/intelligence/aiFormContracts";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiFormRow, UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { rentalAuthorizationImageReferenceLabel, rentalAuthorizationReferenceKey } from "@/data/api/universalV3Contracts";
import {
  makePastedOriginal,
  planFormPopulation,
  type FormSuggestion,
} from "./aiFormPopulation";

export const aiFormEnabled = isDevSyncTransport();
const bookingImportSources = [
  ["camera", "ui.camera", "camera"],
  ["photos", "capture.composer.photos", "photo"],
  ["files", "ui.files", "doc.badge.arrow.up"],
] as const;

function priorValues<T extends object>(fields: T, patch: Partial<T>): Partial<T> {
  return Object.fromEntries(
    Object.keys(patch).map((key) => [key, fields[key as keyof T]]),
  ) as Partial<T>;
}

function referenceText({ label, value }: { label: string; value: string }) {
  const referenceLabel = label === rentalAuthorizationReferenceKey ? t("aiForm.rentalAuthorization")
    : label === rentalAuthorizationImageReferenceLabel ? t("aiForm.rentalAuthorizationImage")
    : label;
  return t("aiForm.observation", {
    label: referenceLabel,
    value,
  });
}

export function AiDraftReferences({
  suggestion,
  rentalCreate = false,
}: {
  suggestion?: FormSuggestion;
  rentalCreate?: boolean;
}) {
  useUiLocale();
  const object = suggestion?.object;
  if (!object) return null;
  const observations = object.observations.map(referenceText);
  const uncertain = Object.entries(object.fields).flatMap(([path, value]) =>
    typeof value === "string"
      ? object.uncertainFields.includes(path)
        ? [value]
        : []
      : value &&
          (rentalCreate ||
            object.uncertainFields.some((field) => field.startsWith(`${path}.`)))
        ? Object.entries(value).flatMap(([key, detail]) =>
            detail && (rentalCreate || object.uncertainFields.includes(`${path}.${key}`))
              ? [detail]
              : [],
          )
        : [],
  );
  const references = [...observations, ...uncertain];
  return references.length ? (
    <View>
      <UiText>{t("aiForm.references")}</UiText>
      {references.map((entry, index) => (
        <UiText key={index}>{entry}</UiText>
      ))}
    </View>
  ) : null;
}

type AiFormActionProps<T extends object> = {
  tripId: string;
  family: AiFamily;
  binding: AiBinding;
  disabled: boolean;
  fields(): T | null;
  apply(patch: Partial<T>, suggestion?: FormSuggestion): void;
  isCurrent(): boolean;
  touched(): ReadonlySet<string>;
  flight?: { flightNumber: string; departureDate: string };
  untouchedTransportDefault?: boolean;
  dedicatedFlightImport?: boolean;
  onMaterialChange?(): void;
  onAdviceUsed?(canOpenReview: boolean): void;
  presenting?: boolean;
  additional?(suggestions: FormSuggestion[]): void;
};

export function AiFormAction<T extends object>(props: AiFormActionProps<T>) {
  const { tripId, family, binding, flight } = props;
  const key = JSON.stringify([getAccountGeneration(), tripId, family, binding, flight]);
  return <AiFormDraftAction key={key} {...props} />;
}

function AiFormDraftAction<T extends object>({
  tripId,
  family,
  binding,
  disabled,
  fields,
  apply,
  isCurrent,
  touched,
  flight,
  untouchedTransportDefault,
  additional,
  dedicatedFlightImport = false,
  onMaterialChange,
  onAdviceUsed,
  presenting = true,
}: AiFormActionProps<T>) {
  useUiLocale();
  const colors = useUiTheme();
  const styles = useThemedStyles(createBookingImportStyles);
  const [formId] = useState(createUuid);
  const [text, setText] = useState("");
  const [original, setOriginal] = useState<ManualFormOriginal>();
  const [page, setPage] = useState("");
  const [activity, setActivity] = useState<"ANALYZE" | "PICK" | "PREVIEW" | "PASTE">();

  const working = activity !== undefined;
  const [failure, setFailure] = useState<number>();
  const [advice, setAdvice] = useState<AiAdvice>();
  const [meteredStatus, setMeteredStatus] = useState<"PROCESSING" | "OUTCOME_UNKNOWN" | "UNAVAILABLE">();
  const retainedAnalysis = useRef<{ input: FormRequest; draft: T } | undefined>(undefined);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const adviceDraft = useRef<T | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  const openHostedBooking = useContext(OpenBookingImportContext);
  const hostedBooking = Boolean(openHostedBooking);
  const bookingSheet = !dedicatedFlightImport && !flight;
  const flightIntake = family === "P2";
  const importTitle = flightIntake ? "manualFlight.import" : "aiForm.importBooking";
  const structured = dedicatedFlightImport || bookingSheet;
  const isVisible = presenting && (!bookingSheet || expanded);
  const visible = useRef(isVisible);
  const draftVisible = useRef(presenting);
  useLayoutEffect(() => {
    visible.current = isVisible;
    draftVisible.current = presenting;
  }, [isVisible, presenting]);
  const [booking] = useState<BookingImportEntry>(() => ({
    view: createBookingImportView(),
    title: importTitle,
    onDismiss() {
      visible.current = false;
      Keyboard.dismiss();
      setExpanded(false);
    },
  }));
  const intakeIsOpen = () => visible.current && (!hostedBooking || !bookingSheet || booking.view.isActive());
  const closeBooking = () => {
    if (hostedBooking) booking.view.dismiss();
    else booking.onDismiss();
  };
  const finishBooking = () => {
    setAdvice(undefined);
    setText("");
    setOriginal(undefined);
    setPage("");
    closeBooking();
  };
  const [choice, setChoice] = useState<number>();
  const [used, setUsed] = useState(false);
  const [undo, setUndo] = useState<{ expected: T; previous: Partial<T> }>();
  const [bookingReference, setBookingReference] = useState<FormSuggestion>();
  const [references, setReferences] = useState<string[]>([]);
  const [pending, setPending] = useState<{
    fields: T;
    patch: Partial<T>;
    conflicts: string[];
  }>();
  const request = useRef<AbortController | null>(null);
  const generation = useRef(getAccountGeneration());
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      request.current?.abort();
      request.current = null;
    };
  }, []);
  const current = () =>
    live.current &&
    generation.current === getAccountGeneration() &&
    isCurrent();

  const receive = (response: AiAdvice, index: number, includeOther: boolean) => {
    const snapshot = fields();
    const selected = response.objects[index];
    if (!snapshot || !selected || !current()) return;
    if (!flight && snapshot !== adviceDraft.current) {
      setFailure(409);
      setAdvice(undefined);
      return;
    }
    const pasted = text.trim() ? makePastedOriginal(t("aiForm.pasted"), text) : undefined;
    const suggest = (object: FormSuggestion["object"]): FormSuggestion => ({
      object,
      originals: flight
        ? []
        : [
            ...(pasted && object.sourceIds.includes("text") ? [pasted] : []),
            ...(original &&
            object.sourceIds.some((id) => id === "file" || id.startsWith("file-"))
              ? [original]
              : []),
          ],
    });
    const suggestion = suggest(selected);
    if (bookingSheet && (family === "P3" || family === "P4")) {
      setBookingReference(
        family === "P4" || suggestion.object.observations.length > 0 ? suggestion : undefined,
      );
    }
    const plan = planFormPopulation(snapshot, suggestion.object, touched(), {
      automatic: !!flight,
      untouchedTransportDefault:
        untouchedTransportDefault && !touched().has("transportType"),
    });
    setReferences(plan.references);
    apply(plan.blank, flight ? undefined : suggestion);
    const filled = fields();
    if (filled && filled !== snapshot && Object.keys(plan.blank).length)
      setUndo({ expected: filled, previous: priorValues(snapshot, plan.blank) });
    if (includeOther) {
      additional?.(response.objects.filter((_, i) => i !== index).map(suggest));
    }
    setUsed(true);
    onAdviceUsed?.(intakeIsOpen() && plan.conflicts.length === 0);
    const after = fields();
    if (after && plan.conflicts.length)
      setPending({ fields: after, patch: plan.replacement, conflicts: plan.conflicts });
    else if (bookingSheet && intakeIsOpen() && filled !== snapshot && Object.keys(plan.blank).length)
      finishBooking();
  };
  const analyze = async () => {
    const retained = retainedAnalysis.current;
    const snapshot = retained?.draft ?? fields();
    if (disabled || request.current || !snapshot || !current()) return;
    const controller = new AbortController();
    request.current = controller;
    const active = () =>
      current() && request.current === controller && !controller.signal.aborted;
    setActivity("ANALYZE");
    setMeteredStatus(undefined);
    setUndo(undefined);
    setFailure(undefined);
    setAdvice(undefined);
    setChoice(undefined);
    setPending(undefined);
    setUsed(false);
    setReferences([]);
    try {
      const header = {
        version: "otr.form-assist/1" as const,
        requestId: retained?.input.requestId ?? createUuid(),
        formId,
        binding,
      };
      const materials: AiMaterial[] = [];
      if (!flight && !retained) {
        if (text.trim())
          materials.push({ kind: "TEXT", id: "text", label: t("aiForm.pasted"), text });
        if (original) {
          const { aiFormFileMaterials } = await import("@/native/aiFormMaterial");
          materials.push(
            ...(await aiFormFileMaterials(original, page, 5 - materials.length)),
          );
        }
      }
      if (!active() || (!retained && fields() !== snapshot)) return;
      const assertDraft = () => {
        if (!active() || (!retained && fields() !== snapshot)) throw Error("AI_FORM_DRAFT_CHANGED");
      };
      let response: AiAdvice;
      if (flight) {
        const { requestFormAdvice } = await import("@/data/operations/aiFormTransport");
        assertDraft();
        response = await requestFormAdvice(tripId,
          { ...header, ...flight, trigger: "USER_CLICK" }, controller.signal, assertDraft);
      } else {
        const { requestMeteredFormAdvice } = await import("@/data/operations/meteredFormAdvice");
        const input = retained?.input ?? { ...header, family, materials };
        assertDraft();
        const result = await requestMeteredFormAdvice(
          tripId, input,
          snapshot, controller.signal, assertDraft,
          { readOnly: !!retained },
        );
        assertDraft();
        if (result.state !== "REVIEW_READY") {
          if (!retained && result.state !== "UNAVAILABLE") {
            retainedAnalysis.current = { input, draft: snapshot };
            setCheckingStatus(true);
          }
          setMeteredStatus(result.state);
          return;
        }
        retainedAnalysis.current = undefined;
        setCheckingStatus(false);
        response = result.advice;
        adviceDraft.current = snapshot;
      }
      if (!active()) return;
      setAdvice(response);
      if (fields() !== snapshot) {
        setFailure(409);
        setAdvice(undefined);
        return;
      }
      if (
        (!structured || intakeIsOpen()) &&
        (response.objects.length === 1 ||
          (!flight && binding.mode === "CREATE" && additional && response.objects.length > 1))
      )
        receive(response, 0, !flight);
    } catch (error) {
      if (active())
        setFailure(fields() !== snapshot ? 409 : isCaptureRequestError(error) ? (error.status ?? 0) : 0);
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (current()) setActivity(undefined);
      }
    }
  };
  const editInput = (change: () => void) => {
    change();
    onMaterialChange?.();
    setAdvice(undefined);
    setMeteredStatus(undefined);
    retainedAnalysis.current = undefined;
    setCheckingStatus(false);
    setChoice(undefined);
    setPending(undefined);
    setFailure(undefined);
    setReferences([]);
  };
  const paste = async () => {
    if (disabled || working || checkingStatus || request.current || !current()) return;
    setActivity("PASTE");
    try {
      const value = await Clipboard.getString();
      if (current() && intakeIsOpen() && value.trim())
        editInput(() => setText(value.slice(0, 32768)));
    } catch {
      if (current() && intakeIsOpen()) setFailure(422);
    } finally {
      if (current()) setActivity(undefined);
    }
  };
  const pick = async (source: FormScanSource = "files") => {
    if (disabled || working || checkingStatus || request.current || !current()) return;
    setActivity("PICK");
    try {
      const { pickAiFormOriginal } = await import("@/native/aiFormMaterial");
      const file = structured
        ? await pickAiFormOriginal(source, () => current() && intakeIsOpen())
        : await pickAiFormOriginal();
      if (file && current())
        editInput(() => {
          setOriginal(file);
          setPage("");
        });
    } catch (error) {
      if (current())
        setFailure(error instanceof Error && error.message === "CAPTURE_CAMERA_PERMISSION_DENIED" ? 403 : 422);
    } finally {
      if (current()) setActivity(undefined);
    }
  };
  const preview = async (material: ManualFormOriginal, isVisible: () => boolean) => {
    if (working || !current() || !isVisible()) return;
    setFailure(undefined);
    setActivity("PREVIEW");
    try {
      const { previewAiFormOriginal } = await import("@/native/aiFormMaterial");
      await previewAiFormOriginal(material, () => current() && isVisible());
    } catch {
      if (current() && isVisible()) setFailure(404);
    } finally {
      if (current()) setActivity(undefined);
    }
  };
  const flightValid =
    !flight ||
    flightRequest.safeParse({
      version: "otr.form-assist/1",
      requestId: formId,
      formId,
      binding,
      trigger: "USER_CLICK",
      ...flight,
    }).success;
  const undoAction = undo ? (
    <UiButton
      label={t("aiForm.undo")}
      variant="text"
      disabled={disabled}
      onPress={() => {
        if (current() && fields() === undo.expected) apply(undo.previous);
        else setFailure(409);
        setUndo(undefined);
        setPending(undefined);
      }}
    />
  ) : null;
  const content = (
    <View style={structured ? styles.content : undefined}>
      {!flight && (
        <>
          {structured ? (
            <>
              <View style={styles.intro}>
                <UiText accessibilityRole="header" style={styles.heading}>{t("manualFlight.bookingTitle")}</UiText>
                <UiText style={styles.meta}>{t(flightIntake ? "manualFlight.bookingHelp" : "aiForm.bookingHelp")}</UiText>
              </View>
              <UiSection>
                <View style={styles.sourceRow}>
                  {bookingImportSources.map(([source, label, icon]) => (
                    <View key={source} style={styles.source}>
                      <UiButton variant="secondary" size="large" label={t(label)}
                        icon={<View style={styles.sourceIcon}><AppIcon name={icon} color={colors.accent} /></View>}
                        disabled={disabled || working || checkingStatus}
                        onPress={() => void pick(source)} />
                    </View>
                  ))}
                </View>
                <UiText style={[styles.meta, styles.center]}>{t(flightIntake ? "manualFlight.attachBooking" : "aiForm.attachBooking")}</UiText>
              </UiSection>
              <View style={styles.alternative}>
                <View style={styles.rule} />
                <UiText style={styles.meta}>{t("manualFlight.orPaste")}</UiText>
                <View style={styles.rule} />
              </View>
              <UiSection>
                <View style={styles.bookingHeader}>
                  <UiText style={styles.bookingLabel}>{t("manualFlight.bookingInformation")}</UiText>
                  <UiButton variant="text" size="compact" label={t("manualFlight.paste")}
                    icon={<AppIcon name="doc.on.clipboard" color={colors.accent} size={16} />}
                    disabled={disabled || working || checkingStatus} onPress={() => void paste()} />
                </View>
                <UiTextInput variant="bare" value={text} style={styles.bookingInput}
                  placeholder={t("manualFlight.pasteText")} accessibilityLabel={t("manualFlight.bookingInformation")}
                  editable={!disabled && !working && !checkingStatus} multiline maxLength={32768}
                  onChangeText={(value) => editInput(() => setText(value))} />
              </UiSection>
            </>
          ) : (
            <>
              <UiTextInput value={text} placeholder={t("aiForm.text")} accessibilityLabel={t("aiForm.text")}
                editable={!disabled && !working} multiline maxLength={32768}
                onChangeText={(value) => editInput(() => setText(value))} />
              <UiButton variant="secondary" label={t("aiForm.chooseFile")}
                disabled={disabled || working} onPress={() => void pick()} />
            </>
          )}
          {original && (
            <>
              {structured ? (
                <UiFormRow variant="action" compact label={original.title} value={t("manualFlight.previewMaterial")} onPress={() => void preview(original, intakeIsOpen)} disabled={working} />
              ) : <UiText>{original.title}</UiText>}
              <UiButton
                variant="text"
                label={t("aiForm.removeFile")}
                disabled={disabled || working || (structured && checkingStatus)}
                onPress={() => editInput(() => setOriginal(undefined))}
              />
            </>
          )}
          {original?.mediaType === "application/pdf" && (
            <UiTextInput
              value={page}
              placeholder={t("aiForm.pdfPage")}
              accessibilityLabel={t("aiForm.pdfPage")}
              keyboardType="numbers-and-punctuation"
              maxLength={35}
              editable={!disabled && !working && !(structured && checkingStatus)}
              onChangeText={(value) => editInput(() => setPage(value))}
            />
          )}
        </>
      )}
      {!structured || !advice?.objects.length ? <UiButton
        variant={structured ? "primary" : "secondary"}
        size={structured ? "compact" : "regular"}
        icon={structured ? <AppIcon name="sparkles" color={colors.onAccent} size={17} /> : undefined}
        label={t(
          working ? "aiForm.working" : flight ? "aiForm.searchFlight"
            : checkingStatus ? "capture.ai.check" : structured ? (flightIntake ? "manualFlight.extract" : "aiForm.extractDetails") : "aiForm.analyze",
        )}
        disabled={
          disabled || working || !flightValid || (!flight && !original && !text.trim())
        }
        onPress={() => void analyze()}
      /> : null}
      {structured && !advice?.objects.length ? (
        <UiText style={[styles.meta, styles.center]}>{t("manualFlight.reviewBeforeSaving")}</UiText>
      ) : null}
      {!bookingSheet && activity === "ANALYZE" && (
        <UiButton
          variant="text"
          label={t("common.cancel")}
          onPress={() => {
            request.current?.abort();
            request.current = null;
            setActivity(undefined);
          }}
        />
      )}
      {meteredStatus && (
        <UiText accessibilityRole="alert">
          {t(meteredStatus === "PROCESSING" ? "aiForm.processing"
            : meteredStatus === "OUTCOME_UNKNOWN" ? "aiForm.outcomeUnknown" : dedicatedFlightImport ? "manualFlight.extractUnavailable" : "aiForm.unavailable")}
        </UiText>
      )}
      {failure !== undefined && (
        <UiText accessibilityRole="alert">
          {t(
            failure === 409
              ? "aiForm.stale"
              : failure === 422
                ? "aiForm.materialError"
                : failure === 403 && structured
                  ? "manualFlight.cameraPermission"
                  : failure === 404 && structured
                    ? "manualFlight.previewUnavailable"
                    : "aiForm.failed",
          )}
        </UiText>
      )}
      {advice && (
        <>
          <UiText>
            {t(
              advice.objects.length === 0
                ? "aiForm.empty"
                : advice.coverage === "COMPLETE"
                  ? "aiForm.found"
                  : "aiForm.partial",
              { count: advice.objects.length },
            )}
          </UiText>
          {advice.objects.map((object, index) => (
            <View key={object.ref}>
              {!used && !flight && (
                <UiButton
                  variant={choice === index ? "primary" : "secondary"}
                  disabled={disabled}
                  label={t("aiForm.select", { count: index + 1 })}
                  onPress={() => setChoice(index)}
                />
              )}
              {Object.entries(object.fields).map(([key, value]) =>
                !used ||
                object !== advice.objects[choice ?? 0] ||
                object.uncertainFields.includes(key) ? (
                  <UiText key={key}>
                    {typeof value === "string"
                      ? value
                      : Object.values(value ?? {}).join(" · ")}
                  </UiText>
                ) : null,
              )}
              {object.observations.map((observation, i) => (
                <UiText key={i}>{referenceText(observation)}</UiText>
              ))}
              {object.quotes?.map(({ field, sourceId, text }, quoteIndex) => (
                <UiText key={`${field}:${sourceId}:${quoteIndex}`}>{text}</UiText>
              ))}
            </View>
          ))}
          {advice.sources.map((source) => {
            const url = source.url;
            return url?.startsWith("https://") || url?.startsWith("http://") ? (
              <UiButton
                key={source.id}
                variant="text"
                label={url}
                onPress={() => {
                  void Linking.openURL(url).catch(() => {});
                }}
              />
            ) : (
              <UiText key={source.id}>{source.label}</UiText>
            );
          })}
          {choice !== undefined && !used && (
            <UiButton
              label={t("aiForm.useSelected")}
              disabled={disabled}
              onPress={() => receive(advice, choice, !!additional)}
            />
          )}
        </>
      )}
      {references.map((value, index) => (
        <UiText key={index}>{value}</UiText>
      ))}
      {!bookingSheet && undoAction}
      {pending && (
        <>
          <UiText>{t("aiForm.conflicts")}</UiText>
          {pending.conflicts.map((line, index) => (
            <UiText key={index}>{line}</UiText>
          ))}
          <UiButton
            label={t("aiForm.replace")}
            disabled={disabled}
            onPress={() => {
              if (current() && fields() === pending.fields) {
                apply(pending.patch);
                const replaced = fields();
                if (replaced)
                  setUndo({
                    expected: replaced,
                    previous: {
                      ...priorValues(pending.fields, pending.patch),
                      ...undo?.previous,
                    },
                  });
                if (bookingSheet) finishBooking();
              } else setFailure(409);
              setPending(undefined);
            }}
          />
          <UiButton
            variant="text"
            label={t("aiForm.keep")}
            onPress={() => {
              setPending(undefined);
              if (bookingSheet) finishBooking();
            }}
          />
        </>
      )}
    </View>
  );
  useLayoutEffect(() => {
    if (bookingSheet && isVisible && hostedBooking) booking.view.publish(content);
  });
  useLayoutEffect(() => () => booking.view.publish(null), [booking]);

  if (!bookingSheet) return content;
  return (
    <>
      <ItineraryEntryRow
        label={t(importTitle)}
        hint={t("manualFlight.importHint")}
        icon="doc.text.viewfinder"
        disabled={disabled}
        onPress={() => {
          if (openHostedBooking && !openHostedBooking(booking)) return;
          Keyboard.dismiss();
          setExpanded(true);
        }}
      />
      {undoAction}
      {!expanded && presenting && bookingReference && (
        <>
          <AiDraftReferences
            suggestion={bookingReference}
            rentalCreate={family === "P4" && binding.mode === "CREATE"}
          />
          {bookingReference.originals.filter(({ mediaType }) => mediaType !== "text/plain").map((material) => (
            <UiFormRow
              key={material.title}
              variant="action"
              compact
              label={material.title}
              value={t("manualFlight.previewMaterial")}
              disabled={disabled || working}
              onPress={() => void preview(material, () => draftVisible.current && !intakeIsOpen())}
            />
          ))}
          {failure === 404 && (
            <UiText accessibilityRole="alert">{t("manualFlight.previewUnavailable")}</UiText>
          )}
        </>
      )}
      {!expanded && failure === 409 && !advice && (
        <UiText accessibilityRole="alert">{t("aiForm.stale")}</UiText>
      )}
      {isVisible && !hostedBooking && (
        <SheetActionOverlay
          title={t(importTitle)}
          editor
          closeOnLeft
          busy={false}
          onClose={closeBooking}
        >
          {content}
        </SheetActionOverlay>
      )}
    </>
  );
}

const createBookingImportStyles = (colors: UiColors) => StyleSheet.create({
  content: { gap: visual.space.card },
  intro: { gap: visual.space.heading },
  heading: { ...visual.type.section, color: colors.textPrimary },
  meta: { ...visual.type.meta, color: colors.textSecondary },
  center: { textAlign: "center" },
  sourceRow: { flexDirection: "row", gap: visual.space.heading },
  source: { flex: 1, minWidth: 0 },
  sourceIcon: { marginBottom: visual.space.heading },
  alternative: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.separator },
  bookingHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  bookingLabel: { ...visual.type.row, color: colors.textPrimary, flexShrink: 1 },
  bookingInput: { backgroundColor: colors.surface, minHeight: 72, textAlignVertical: "top" },
});
