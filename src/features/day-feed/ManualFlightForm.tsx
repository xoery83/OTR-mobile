import type { AiBinding } from "@/domain/intelligence/aiFormContracts";
import { AiDraftReferences, AiFormAction, aiFormEnabled } from "./AiFormAction";
import { planFormPopulation, type FormSuggestion } from "./aiFormPopulation";
import { UiChoiceChip, UiFormRow } from "@/ui/forms";
import { AppIcon } from "@/components/AppIcon";
import type { ManualFormOriginal } from "@/data/repositories/manualFormDocuments";
import type { ManualFlightJourneyDraft } from "@/data/repositories/manualFlightFormalPersistence";
import { FlightEnrichmentAction } from "./FlightEnrichmentAction";
import {
  useCallback,
  useEffect,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Alert, Keyboard, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SheetRouteContext } from "@/components/sheetRouteContext";
import { SheetScrollView } from "@/components/SheetScrollView";
import { HostedManualEditorBodySize, HostedManualEditorIntent, ManualEditorHeader } from "./ManualEditorHeader";
import { ManualEditorPresentation } from "./ManualEditorPresentation";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { validateCalendarDate } from "@/domain/trip/dayReadModel";
import { UiButton, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  readLocalManualFlightRepository,
  type LocalManualFlightRepository,
  type ManualFlightDraft,
} from "@/data/repositories/localManualFlightRepository";
import type { ManualParticipantOption } from "@/data/repositories/tripLocalManualReadRepository";
import { FlightSegmentFields } from "./FlightSegmentFields";
import { FlightSegmentSummary } from "./FlightSegmentSummary";
import {
  emptyFlightSegment,
  flightSegmentFromRead,
  sparseFlightSavePlan,
  type FlightSegmentDraft,
} from "./manualFlightFormFields";
import { readTripPreparationSetupRepository } from "@/data/repositories/tripPreparationSetupRepository";
type CreationPage = "entry" | "find" | "import" | "editor" | "drafts";
type CreationFlow = {
  page: CreationPage;
  navigate(page: CreationPage): void;
  beginDraftEditing(): void;
  registerBack(handler: () => void): () => void;
};

function validJourneyRows(
  rows: readonly FlightSegmentDraft[],
  members: readonly string[],
) {
  return rows.every(
    (row) => sparseFlightSavePlan([row], members.includes(row.key)).kind === "READY",
  );
}

export function ManualFlightForm({
  tripId,
  initialDate,
  tripStartDate,
  itemId,
  expectedRevision,
  expectedJourney,
  journeyMode,
  initialSuggestion,
  onDirtyChange,
  onSavingChange,
  onSaved,
  onSegmentSaved,
  saveActionRef,
  onSaveEnabledChange,
  isIntentCurrent,
  creation,
}: {
  tripId: string;
  initialDate?: string | null;
  tripStartDate?: string | null;
  itemId?: string;
  expectedRevision?: number;
  expectedJourney?: { id: string; revision: number };
  journeyMode?: "CREATE" | "EDIT";
  initialSuggestion?: FormSuggestion;
  onDirtyChange(dirty: boolean): void;
  onSavingChange(saving: boolean): void;
  onSaved(itemId: string): Promise<void>;
  onSegmentSaved?(itemId: string): void;
  saveActionRef?: RefObject<(() => void) | null>;
  onSaveEnabledChange?(enabled: boolean): void;
  isIntentCurrent?(): boolean;
  creation?: CreationFlow;
}) {
  useUiLocale();
  const styles = useThemedStyles(createStyles);
  const colors = useUiTheme();
  const creationOptions = [
    { page: "find", title: t("manualFlight.find"), hint: t("manualFlight.findHint"), icon: "magnifyingglass" },
    { page: "import", title: t("manualFlight.import"), hint: t("manualFlight.importHint"), icon: "doc.text.viewfinder" },
    { page: "editor", title: t("manualFlight.manual"), hint: t("manualFlight.manualHint"), icon: "pencil" },
  ] as const;
  const initial = [
    emptyFlightSegment("flight-1", initialDate ? validateCalendarDate(initialDate) : ""),
  ];
  const [segments, setSegments] = useState<FlightSegmentDraft[]>(initial),
    [fullSegments, setFullSegments] = useState<ReadonlySet<string>>(new Set()),
    [participantOptions, setParticipantOptions] = useState<
      readonly ManualParticipantOption[]
    >([]),
    [picking, setPicking] = useState(false),
    [ready, setReady] = useState(false),
    [saving, setSaving] = useState(false),
    [attemptStarted, setAttemptStarted] = useState(false),
    [loadAttempt, setLoadAttempt] = useState(0),
    [error, setError] = useState<Error | null>(null),
    [journeyMembers, setJourneyMembers] = useState<readonly string[] | null>(null),
    [savedSegments, setSavedSegments] = useState<ReadonlySet<string>>(new Set()),
    [failedSegments, setFailedSegments] = useState<ReadonlySet<string>>(new Set());
  const [organizing, setOrganizing] = useState(false);
  const [joinJourney, setJoinJourney] = useState(false);
  const [visitedLookup, setVisitedLookup] = useState<ReadonlySet<string>>(new Set());
  const [lookupResults, setLookupResults] = useState<ReadonlySet<string>>(new Set());
  const [preparedImports, setPreparedImports] = useState<ReadonlySet<string>>(new Set());
  const [creationBack, setCreationBack] = useState<CreationPage>("entry");
  const [continuingKey, setContinuingKey] = useState<string | null>(null);
  const hasCreation = Boolean(creation);
  const creationPage = creation?.page;
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const activeKey = expandedKey ?? segments[0]?.key;
  const [openedSegments, setOpenedSegments] = useState<ReadonlySet<string>>(new Set(["flight-1"]));
  const [advisoryBindings, setAdvisoryBindings] = useState<Record<string, AiBinding>>({});
  const pickers = useRef(new Set<string>());
  const fields = useRef(initial),
    nextKey = useRef(1),
    readyRef = useRef(false),
    repository = useRef<LocalManualFlightRepository | null>(null),
    draft = useRef<ManualFlightDraft | null>(null),
    alive = useRef(false),
    busy = useRef(false),
    attemptLocked = useRef(false),
    generation = useRef(getAccountGeneration()),
    lease = useRef<symbol | null>(null);
  const journey = useRef<ManualFlightJourneyDraft | null>(null);
  const segmentDrafts = useRef(new Map<string, ManualFlightDraft>());
  const [formalCreate, setFormalCreate] = useState(false);
  const [explicitArrival, setExplicitArrival] = useState<ReadonlySet<string>>(new Set());
  const originals = useRef(new Map<string, readonly ManualFormOriginal[]>());
  const touched = useRef(new Map<string, Set<string>>());
  const materialEdited = useRef(new Set<string>());
  const [additionalSuggestions, setAdditionalSuggestions] = useState<FormSuggestion[]>(
    [],
  );
  const [additionalBySegment, setAdditionalBySegment] = useState<Record<string, FormSuggestion[]>>({});
  const activeSuggestions = hasCreation ? additionalBySegment[activeKey] ?? [] : additionalSuggestions;
  const [additionalIndex, setAdditionalIndex] = useState<number | null>(null);
  const savedItems = useRef(new Map<string, string>());
  const originalSegments = useRef(new Map<string, string>());
  const current = () =>
    alive.current &&
    generation.current === getAccountGeneration() &&
    (isIntentCurrent?.() ?? true);
  const mutable = () =>
    current() && !busy.current && !attemptLocked.current && (!itemId || readyRef.current);
  const canSaveFields = useCallback(
    (rows: readonly FlightSegmentDraft[]) =>
      rows.length > 1 && hasCreation
        ? validJourneyRows(rows, [])
        : journey.current && (rows.length > 1 || journeyMode === "EDIT")
        ? validJourneyRows(rows, journey.current.memberIds)
        : sparseFlightSavePlan(rows, Boolean(itemId)).kind === "READY",
    [hasCreation, itemId, journeyMode],
  );
  const publish = (next: FlightSegmentDraft[]) => {
    if (!mutable()) return;
    fields.current = next;
    setSegments(next);
    setError(null);
    onDirtyChange(true);
    onSaveEnabledChange?.(
      readyRef.current && !pickers.current.size && canSaveFields(next),
    );
  };
  useLayoutEffect(() => {
    alive.current = true;
    onDirtyChange(Boolean(initialSuggestion || (!hasCreation && initialDate && !itemId)));
    return () => {
      alive.current = false;
      lease.current = null;
    };
    // The editor mounts a new Form for each Trip/Item identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const owner = Symbol("manual-flight-form");
    lease.current = owner;
    const active = () => current() && lease.current === owner;
    void (async () => {
      try {
        const repo = await readLocalManualFlightRepository();
        if (!active()) return;
        if (journeyMode) {
          const grouping = await repo
            .journeyDraft(tripId, journeyMode === "EDIT" ? itemId : undefined)
            .catch((reason: unknown) => {
              if (journeyMode === "EDIT") throw reason;
              return null;
            });
          if (!active()) return;
          journey.current = grouping;
          setJourneyMembers(grouping?.memberIds ?? null);
          if (journeyMode === "EDIT") {
            if (
              !grouping ||
              grouping.id !== expectedJourney?.id ||
              grouping.revision !== expectedJourney.revision
            )
              throw new Error("MANUAL_FLIGHT_JOURNEY_UNAVAILABLE");
            const reads = await Promise.all(
              grouping.memberIds.map((id) =>
                repo.readForForm(
                  tripId,
                  id,
                  id === itemId ? expectedRevision : undefined,
                ),
              ),
            );
            for (const read of reads) {
              if (!active()) return;
              const identity = await repo.createDraft(
                tripId,
                read.itemId,
                Number(read.itemRevision),
              );
              if (identity.persistence !== "FORMAL_MANUAL")
                throw new Error("MANUAL_FLIGHT_JOURNEY_UNAVAILABLE");
              segmentDrafts.current.set(read.itemId, identity);
            }
            if (!active()) return;
            fields.current = reads.map(flightSegmentFromRead);
            originalSegments.current = new Map(
              fields.current.map((row) => [row.key, JSON.stringify(row)]),
            );
            setSegments(fields.current);
          }
        }
        if (itemId && journeyMode !== "EDIT") {
          const read = await repo.readForForm(tripId, itemId, expectedRevision);
          if (!active()) return;
          fields.current = [flightSegmentFromRead(read)];
          setSegments(fields.current);
          draft.current = await repo.createDraft(
            tripId,
            itemId,
            Number(read.itemRevision),
          );
          if (!active()) return;
        } else if (!itemId) {
          const identity = await repo.createDraft(tripId);
          if (!active()) return;
          draft.current = identity;
          setFormalCreate(identity.persistence === "FORMAL_MANUAL");
          if (initialSuggestion && identity.persistence === "FORMAL_MANUAL") {
            const seed = fields.current[0];
            const plan = planFormPopulation(seed, initialSuggestion.object, new Set());
            fields.current = [{ ...seed, ...plan.blank }];
            originals.current.set(seed.key, initialSuggestion.originals);
            if (plan.blank.arrivalDate) setExplicitArrival(new Set([seed.key]));
            setSegments(fields.current);
            setFullSegments(new Set([seed.key]));
          }
          segmentDrafts.current.set("flight-1", identity);
          if (identity.persistence !== "FORMAL_MANUAL") {
            journey.current = null;
            setJourneyMembers(null);
          }
        }
        const identities = [...segmentDrafts.current.entries()];
        if (itemId && journeyMode !== "EDIT" && draft.current)
          identities.push([itemId, draft.current]);
        setAdvisoryBindings(
          Object.fromEntries(
            identities.flatMap(([key, target]) => {
              if (target.persistence !== "FORMAL_MANUAL") return [];
              const binding: AiBinding = target.expectedRevision
                ? {
                    mode: "EDIT",
                    targetItemId: target.itemId,
                    targetRevision: target.expectedRevision,
                  }
                : { mode: "CREATE" };
              return [[key, binding]];
            }),
          ),
        );
        repository.current = repo;
        readyRef.current = true;
        setReady(true);
        onSaveEnabledChange?.(!pickers.current.size && canSaveFields(fields.current));
        const options = await repo.acceptedParticipantOptions(tripId).catch(() => []);
        if (!active()) return;
        if (options !== null) setParticipantOptions(options);
        else {
          const setup = await readTripPreparationSetupRepository()
            .then((source) => source.read(tripId))
            .catch(() => null);
          if (active() && setup?.members.state === "AVAILABLE")
            setParticipantOptions(setup.members.people.filter(
              (person) => person.isCurrentActor || person.displayName.trim(),
            ));
        }
      } catch {
        if (active()) {
          setError(new Error());
          onSaveEnabledChange?.(false);
        }
      }
    })();
    return () => {
      if (lease.current === owner) lease.current = null;
    };
    // Callbacks report status; only the guarded Trip/Item/explicit retry changes the read intent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, itemId, expectedRevision, expectedJourney, loadAttempt, journeyMode]);
  const save = useCallback(async () => {
    const repo = repository.current,
      identity = draft.current,
      owner = lease.current;
    const active = () =>
      alive.current &&
      generation.current === getAccountGeneration() &&
      (isIntentCurrent?.() ?? true) &&
      lease.current === owner;
    const grouping = journey.current;
    const rows = fields.current;
    const groupSave = journeyMode === "EDIT" || (rows.length > 1 && (!hasCreation || joinJourney))
      ? grouping
      : null;
    const saveIndividually = Boolean(groupSave) || (hasCreation && rows.length > 1);
    if (
      !repo ||
      (!identity && !saveIndividually) ||
      !readyRef.current ||
      busy.current ||
      pickers.current.size > 0 ||
      !active() ||
      !canSaveFields(rows)
    )
      return;
    busy.current = true;
    attemptLocked.current = true;
    setAttemptStarted(true);
    setSaving(true);
    onSavingChange(true);
    setError(null);
    try {
      if (!saveIndividually) {
        const plan = sparseFlightSavePlan(rows, Boolean(itemId));
        if (!identity || plan.kind !== "READY") return;
        const linked = originals.current.get(rows[0].key);
        const target = hasCreation
          ? segmentDrafts.current.get(rows[0].key) ?? (await repo.createDraft(tripId))
          : identity;
        if (!active()) return;
        segmentDrafts.current.set(rows[0].key, target);
        const result = linked?.length
          ? await repo.save(target, plan.fields, active, linked)
          : await repo.save(target, plan.fields, active);
        if (active() && result.status === "LOCAL_COMMITTED") await onSaved(result.itemId);
        return;
      }
      const failures = new Set<string>();
      for (const row of rows) {
        if (!active()) return;
        if (
          savedItems.current.has(row.key) ||
          (originalSegments.current.get(row.key) === JSON.stringify(row) &&
            !originals.current.get(row.key)?.length)
        )
          continue;
        try {
          const existing = segmentDrafts.current.get(row.key);
          const target = existing ?? (await repo.createDraft(tripId));
          if (!active()) return;
          if (groupSave && target.persistence !== "FORMAL_MANUAL")
            throw new Error("MANUAL_FLIGHT_JOURNEY_UNAVAILABLE");
          segmentDrafts.current.set(row.key, target);
          const plan = sparseFlightSavePlan([row], groupSave?.memberIds.includes(row.key) ?? false);
          if (plan.kind !== "READY") throw new Error("MANUAL_FLIGHT_INVALID");
          const linked = originals.current.get(row.key);
          const result = linked?.length
            ? await repo.save(target, plan.fields, active, linked)
            : await repo.save(target, plan.fields, active);
          if (!active()) return;
          if (result.status !== "LOCAL_COMMITTED") throw new Error("MANUAL_FLIGHT_SAVE_UNCONFIRMED");
          savedItems.current.set(row.key, result.itemId);
          setSavedSegments(new Set(savedItems.current.keys()));
          onSegmentSaved?.(result.itemId);
        } catch {
          failures.add(row.key);
        }
      }
      if (!active()) return;
      setFailedSegments(failures);
      if (failures.size) return;
      const memberIds = rows.map((row) => savedItems.current.get(row.key) ?? row.key);
      if (
        groupSave && (memberIds.length !== groupSave.memberIds.length ||
        memberIds.some((id, index) => id !== groupSave.memberIds[index]))
      )
        await repo.saveJourney(groupSave, memberIds.length > 1 ? memberIds : [], active);
      if (active()) await onSaved(itemId && memberIds.includes(itemId) ? itemId : memberIds[0]);
    } catch (reason) {
      if (active()) setError(reason instanceof Error ? reason : new Error());
    } finally {
      busy.current = false;
      if (active()) {
        onSaveEnabledChange?.(!pickers.current.size && canSaveFields(fields.current));
        setSaving(false);
        onSavingChange(false);
      }
    }
  }, [
    itemId,
    journeyMode,
    tripId,
    onSaved,
    onSegmentSaved,
    onSavingChange,
    isIntentCurrent,
    onSaveEnabledChange,
    canSaveFields,
    hasCreation,
    joinJourney,
  ]);
  useLayoutEffect(() => {
    if (!saveActionRef) return;
    const action = () => void save();
    saveActionRef.current = action;
    return () => {
      if (saveActionRef.current === action) saveActionRef.current = null;
    };
  }, [saveActionRef, save]);
  const pickerChanged = (key: string, field: string, open: boolean) => {
    if (!current() || (open && !mutable())) return;
    const token = `${key}:${field}`;
    if (open) pickers.current.add(token);
    else pickers.current.delete(token);
    setPicking(pickers.current.size > 0);
    onSaveEnabledChange?.(
      readyRef.current &&
        !busy.current &&
        !pickers.current.size &&
        canSaveFields(fields.current),
    );
  };
  const supportsJourney = journeyMembers !== null;
  const plan = hasCreation && segments.length > 1
    ? { kind: validJourneyRows(segments, []) ? ("READY" as const) : ("INVALID" as const) }
    : journeyMembers && (segments.length > 1 || journeyMode === "EDIT")
      ? {
          kind: validJourneyRows(segments, journeyMembers)
            ? ("READY" as const)
            : ("INVALID" as const),
        }
      : sparseFlightSavePlan(segments, Boolean(itemId));
  const canAdd =
    !journeyMembers ||
    new Set([...journeyMembers, ...segments.map((row) => row.key)]).size < 31;
  const frozen = saving || attemptStarted || Boolean(itemId && !ready);
  const grouped = segments.length > 1 || journeyMode === "EDIT";
  const showDrafts = creationPage === "drafts";
  const saveReady = ready && !saving && !picking && plan.kind === "READY";
  const navigate = creation?.navigate;
  const registerBack = creation?.registerBack;
  useLayoutEffect(() => {
    if (!registerBack || !navigate) return;
    return registerBack(() => {
      if (picking || saving) return;
      if (creationPage === "editor") navigate(creationBack);
      else if (creationPage === "find" || creationPage === "import") navigate("entry");
      else if (creationPage === "entry" && organizing) {
        if (continuingKey && !touched.current.has(continuingKey) &&
            !materialEdited.current.has(continuingKey) && !lookupResults.has(continuingKey) &&
            !originals.current.has(continuingKey)) {
          const remaining = fields.current.filter((row) => row.key !== continuingKey);
          fields.current = remaining;
          setSegments(remaining);
          setContinuingKey(null);
          setExpandedKey(null);
        }
        navigate("drafts");
      }
    });
  }, [registerBack, navigate, creationPage, organizing, creationBack, picking, saving, continuingKey, lookupResults]);
  const moveEarlier = (key: string) => {
    if (!mutable() || pickers.current.size) return;
    const next = [...fields.current];
    const position = next.findIndex((row) => row.key === key);
    if (position < 1) return;
    [next[position - 1], next[position]] = [next[position], next[position - 1]];
    publish(next);
  };
  const remove = (key: string) => {
    if (!mutable() || pickers.current.size || fields.current.length < 2) return;
    Alert.alert(
      t(journey.current?.memberIds.includes(key) ? "manualFlight.detachTitle" : "manualFlight.removeTitle"),
      t(
        journey.current?.memberIds.includes(key)
          ? "manualFlight.detachHint"
          : "manualFlight.removeHint",
      ),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("manualFlight.removeFlight"),
          style: "destructive",
          onPress: () => {
            if (mutable() && !pickers.current.size && fields.current.length > 1) {
              setExpandedKey((active) => active === key ? null : active);
              publish(fields.current.filter((segment) => segment.key !== key));
            }
          },
        },
      ],
    );
  };
  const groupAdditional = () => {
    if (!mutable() || pickers.current.size || itemId || !journey.current) return;
    const capacity = 31 - fields.current.length;
    const added = additionalSuggestions.slice(0, capacity).map((suggestion) => {
      const row = emptyFlightSegment(`flight-${++nextKey.current}`);
      originals.current.set(row.key, suggestion.originals);
      return { ...row, ...planFormPopulation(row, suggestion.object, new Set()).blank };
    });
    if (!added.length) return;
    setExplicitArrival(
      (dates) =>
        new Set([
          ...dates,
          ...added.filter((row) => row.arrivalDate).map((row) => row.key),
        ]),
    );
    publish([...fields.current, ...added]);
    setAdditionalSuggestions((existing) => existing.slice(added.length));
  };
  const revealDetails = (key: string) =>
    setFullSegments((known) => known.has(key) ? known : new Set([...known, key]));
  const applyAdvice = (
    key: string,
    changes: Partial<FlightSegmentDraft>,
    suggestion?: FormSuggestion,
  ) => {
    if (!mutable()) return;
    if (suggestion) {
      const prior = originals.current.get(key) ?? [];
      originals.current.set(key, [
        ...prior,
        ...suggestion.originals.filter((entry) => !prior.includes(entry)),
      ]);
    }
    if (Object.hasOwn(changes, "arrivalDate"))
      setExplicitArrival((keys) => {
        const next = new Set(keys);
        if (changes.arrivalDate) next.add(key);
        else next.delete(key);
        return next;
      });
    publish(
      fields.current.map((entry) =>
        entry.key === key ? { ...entry, ...changes, key } : entry,
      ),
    );
    revealDetails(key);
  };
  const removeAdditional = (index: number) => {
    setAdditionalIndex(null);
    setAdditionalSuggestions((list) =>
      list.filter((_, candidate) => candidate !== index),
    );
  };
  const openSegment = (key: string) => {
    setOpenedSegments((opened) => opened.has(key) ? opened : new Set([...opened, key]));
    setExpandedKey((active) => active === key ? null : key);
  };
  const addDraft = () => {
    if (!mutable() || pickers.current.size || !saveReady || !canAdd || !creation) return;
    setOrganizing(true);
    creation.beginDraftEditing();
    setContinuingKey(null);
    creation.navigate("drafts");
  };
  const beginNext = () => {
    if (!mutable() || pickers.current.size || !canAdd || !creation) return;
    if (continuingKey && fields.current.some((row) => row.key === continuingKey)) {
      setExpandedKey(continuingKey);
      creation.navigate("entry");
      return;
    }
    const row = emptyFlightSegment(`flight-${++nextKey.current}`, initialDate ?? "");
    openSegment(row.key);
    publish([...fields.current, row]);
    setContinuingKey(row.key);
    creation.navigate("entry");
  };
  const add = (
    <UiButton
      label={t(supportsJourney ? "manualFlight.addToJourney" : "manualFlight.addFlight")}
      variant="secondary"
      disabled={frozen || picking || !canAdd}
      onPress={() => {
        if (!mutable() || pickers.current.size || !canAdd) return;
        const row = emptyFlightSegment(`flight-${++nextKey.current}`, initialDate ?? "");
        openSegment(row.key);
        publish([...fields.current, row]);
      }}
    />
  );
  return (
    <View style={[styles.form, creationPage === "entry" && styles.entry]}>
      <AiDraftReferences suggestion={initialSuggestion} />
      {creationPage === "entry" ? creationOptions.map(({ page, title, hint, icon }) => (
        <UiFormRow
          key={page}
          variant="action"
          compact
          label={title}
          value={hint}
          leading={<View style={styles.entryIcon}><AppIcon name={icon} color={colors.accent} /></View>}
          trailing={<AppIcon name="chevron.right" size={14} color={colors.textSecondary} />}
          onPress={() => {
            setCreationBack("entry");
            if (page === "find" && activeKey) setVisitedLookup((known) => new Set([...known, activeKey]));
            creation?.navigate(page);
          }}
        />
      )) : null}
      {(hasCreation ? showDrafts : grouped) && ready ? (
        <View style={styles.summaryList}>
          {segments.map((segment, index) => (
            <FlightSegmentSummary
              key={segment.key}
              segment={segment}
              index={index}
              expanded={hasCreation ? undefined : expandedKey === segment.key}
              status={failedSegments.has(segment.key) ? "FAILED" : savedSegments.has(segment.key) ? "LOCAL_COMMITTED" : undefined}
              disabled={frozen || picking}
              onPress={() => {
                if (!mutable() || pickers.current.size) return;
                if (creation) {
                  setExpandedKey(segment.key);
                  setCreationBack("drafts");
                  creation.navigate("editor");
                } else openSegment(segment.key);
              }}
              onMove={(hasCreation || supportsJourney) && index > 0 ? () => moveEarlier(segment.key) : undefined}
              onRemove={segments.length > 1 ? () => remove(segment.key) : undefined}
            />
          ))}
          {creation ? (
            <>
              {supportsJourney && segments.length > 1 ? (
                <UiChoiceChip label={t("manualFlight.saveAsJourney")} selected={joinJourney} disabled={frozen} onPress={() => setJoinJourney((value) => !value)} />
              ) : null}
              <UiButton label={t(continuingKey && segments.some((row) => row.key === continuingKey) ? "manualFlight.continueDraft" : "manualFlight.addAnother")} variant="secondary" disabled={frozen || picking || !canAdd} onPress={beginNext} />
              <UiButton label={t(segments.length === 1 ? "manualFlight.saveOne" : "manualFlight.saveMany", { count: segments.length })} disabled={!saveReady} onPress={() => void save()} />
            </>
          ) : add}
        </View>
      ) : null}
      {itemId && !ready ? (
        <UiText style={styles.meta}>
          {t(error ? "manualFlight.readUnavailable" : "dayFeed.loading")}
        </UiText>
      ) : (
        segments.map((segment, index) => {
          if (hasCreation ? segment.key !== activeKey && !openedSegments.has(segment.key) : grouped && !openedSegments.has(segment.key)) return null;
          const isActive = segment.key === activeKey;
          const showFind = isActive && creationPage === "find";
          const showImport = isActive && creationPage === "import";
          const showEditor = hasCreation ? isActive && creationPage === "editor" : !grouped || segment.key === expandedKey;
          const collapsed = hasCreation ? !showFind && !showImport && !showEditor : !showEditor;
          const full = fullSegments.has(segment.key);
          const binding: AiBinding | null =
            ready && aiFormEnabled
              ? (advisoryBindings[segment.key] ??
                (supportsJourney || (hasCreation && formalCreate) ? { mode: "CREATE" } : null))
              : null;
          const adviceProps = {
            family: "P2" as const,
            tripId,
            disabled: frozen || picking,
            fields: () => fields.current.find((row) => row.key === segment.key) ?? null,
            isCurrent: () => mutable() && !pickers.current.size,
            touched: () => touched.current.get(segment.key) ?? new Set<string>(),
            apply: (patch: Partial<FlightSegmentDraft>, suggestion?: FormSuggestion) =>
              applyAdvice(segment.key, patch, suggestion),
          };
          return (
            // Keep opened editors mounted so changing rows preserves pending lookups and picker intent.
            <View key={segment.key} style={[styles.segment, collapsed && styles.collapsed]}>
              {!hasCreation && grouped ? (
                <UiText accessibilityRole="header" style={styles.segmentTitle}>
                  {t("manualFlight.segment", { number: index + 1 })}
                </UiText>
              ) : null}
              {!grouped && (savedSegments.has(segment.key) || failedSegments.has(segment.key)) ? (
                <UiText style={styles.meta}>
                  {t(
                    savedSegments.has(segment.key)
                      ? "manualFlight.legSaved"
                      : "manualFlight.legFailed",
                  )}
                </UiText>
              ) : null}
              {showImport && preparedImports.has(segment.key) ? (
                <UiButton label={t("manualFlight.reviewDetails")} disabled={frozen || picking} onPress={() => {
                  setCreationBack("import");
                  creation?.navigate("editor");
                }} />
              ) : null}
              {binding && (
                <View style={hasCreation && !showImport && styles.collapsed}>
                <AiFormAction
                  {...adviceProps}
                  key={JSON.stringify(binding)}
                  binding={binding}
                  dedicatedFlightImport={hasCreation}
                  onMaterialChange={() => {
                    materialEdited.current.add(segment.key);
                    onDirtyChange(true);
                  }}
                  presenting={showImport || !hasCreation}
                  onAdviceUsed={(canOpenReview) => {
                    setPreparedImports((known) => new Set([...known, segment.key]));
                    if (hasCreation && canOpenReview) {
                      setCreationBack("import");
                      creation?.navigate("editor");
                    }
                  }}
                  additional={(suggestions) => {
                    if (hasCreation) setAdditionalBySegment((existing) => ({ ...existing, [segment.key]: suggestions }));
                    else setAdditionalSuggestions((existing) => [...existing, ...suggestions]);
                  }}
                />
                </View>
              )}
              {showImport ? (
                <>
                  {!binding ? <UiText accessibilityRole="alert" style={styles.meta}>{t(ready ? "manualFlight.importUnavailable" : "dayFeed.loading")}</UiText> : null}
                </>
              ) : null}
              {showEditor && hasCreation ? (
                <UiText accessibilityRole="header" style={styles.segmentTitle}>{t("manualFlight.information")}</UiText>
              ) : null}
              {showEditor && (lookupResults.has(segment.key) || preparedImports.has(segment.key)) ? (
                <UiText style={styles.meta}>{t(lookupResults.has(segment.key) ? "manualFlight.detailsFound" : "manualFlight.detailsExtracted")}</UiText>
              ) : null}
              <View style={hasCreation && !showFind && !showEditor && styles.collapsed}>
              <FlightSegmentFields
                lookupOnly={showFind}
                participantsLast={hasCreation}
                value={segment}
                explicitArrivalDate={explicitArrival.has(segment.key)}
                lookupAction={
                  <>
                    {hasCreation ? visitedLookup.has(segment.key) && ready ? (
                      <View style={!showFind && styles.collapsed}>
                      <FlightEnrichmentAction
                        tripId={tripId}
                        value={segment}
                        editing={false}
                        disabled={frozen || picking}
                        dedicated
                        presenting={showFind}
                        onApply={(changes) => applyAdvice(segment.key, changes)}
                        canAutoApply={(changes) => Object.keys(changes).every((key) => !touched.current.get(segment.key)?.has(key))}
                        onReliableResult={(changes) => {
                          if (!mutable()) return;
                          applyAdvice(segment.key, changes);
                          setLookupResults((known) => new Set([...known, segment.key]));
                          setCreationBack("find");
                          creation?.navigate("editor");
                        }}
                      />
                      </View>
                    ) : null : binding ? (
                      <AiFormAction
                        {...adviceProps}
                        key={JSON.stringify([
                          segment.flightNumberLiteral,
                          segment.departureDate,
                        ])}
                        binding={binding}
                        flight={{
                          flightNumber: segment.flightNumberLiteral
                            .toUpperCase()
                            .replace(/\s/g, ""),
                          departureDate: segment.departureDate,
                        }}
                      />
                    ) : ready ? (
                      <FlightEnrichmentAction
                        tripId={tripId}
                        value={segment}
                        editing={Boolean(itemId)}
                        disabled={frozen}
                        onApply={(changes) => {
                          if (!mutable()) return;
                          publish(
                            fields.current.map((entry) =>
                              entry.key === segment.key
                                ? { ...entry, ...changes, key: entry.key }
                                : entry,
                            ),
                          );
                          revealDetails(segment.key);
                        }}
                      />
                    ) : null}
                    {!hasCreation && !full ? (
                      <UiButton
                        label={t("manualFlight.manualDetails")}
                        variant="secondary"
                        disabled={frozen}
                        onPress={() => {
                          if (mutable()) revealDetails(segment.key);
                        }}
                      />
                    ) : null}
                  </>
                }
                full={hasCreation || full}
                disabled={frozen}
                participantOptions={participantOptions}
                initialNavigationDate={tripStartDate}
                onPickerChange={(field, open) => pickerChanged(segment.key, field, open)}
                onChange={(changes) => {
                  if (!mutable()) return;
                  if ((changes.flightNumberLiteral !== undefined && changes.flightNumberLiteral !== segment.flightNumberLiteral) ||
                      (changes.departureDate !== undefined && changes.departureDate !== segment.departureDate)) {
                    setLookupResults((known) => {
                      if (!known.has(segment.key)) return known;
                      const next = new Set(known);
                      next.delete(segment.key);
                      return next;
                    });
                  }
                  const changed = touched.current.get(segment.key) ?? new Set<string>();
                  Object.keys(changes).forEach((key) => changed.add(key));
                  touched.current.set(segment.key, changed);
                  publish(
                    fields.current.map((entry) =>
                      entry.key === segment.key
                        ? { ...entry, ...changes, key: entry.key }
                        : entry,
                    ),
                  );
                }}
              />
              </View>
              {showFind && !ready ? <UiText style={styles.meta}>{t("dayFeed.loading")}</UiText> : null}
              {showFind ? (
                <UiButton label={t("manualFlight.manualInstead")} variant="text" disabled={frozen || picking} onPress={() => {
                  setCreationBack("find");
                  creation?.navigate("editor");
                }} />
              ) : null}
              {showEditor && creation ? (
                <>
                  {organizing ? (
                    <UiButton label={t("common.done")} disabled={frozen || picking} onPress={() => {
                      setContinuingKey(null);
                      creation.navigate("drafts");
                    }} />
                  ) : null}
                  {!organizing ? <UiButton variant="secondary" label={t("manualFlight.addAnother")} disabled={frozen || !saveReady || !canAdd} onPress={addDraft} /> : null}
                </>
              ) : null}
            </View>
          );
        })
      )}
      {!hasCreation && !itemId && supportsJourney && additionalSuggestions.length > 0 && canAdd && (
        <UiButton
          variant="secondary"
          disabled={frozen}
          label={t("aiForm.groupFlights")}
          onPress={groupAdditional}
        />
      )}
      {(!hasCreation || creationPage === "import") && activeSuggestions.map((suggestion, index) => (
        <UiChoiceChip
          key={index}
          label={t(hasCreation ? "manualFlight.reviewOther" : "aiForm.select", { count: index + 1 })}
          selected={additionalIndex === index}
          onPress={() => {
            if (!creation) {
              setAdditionalIndex(index);
              return;
            }
            if (!mutable() || !canAdd) return;
            const row = emptyFlightSegment(`flight-${++nextKey.current}`);
            originals.current.set(row.key, suggestion.originals);
            const changes = planFormPopulation(row, suggestion.object, new Set()).blank;
            if (changes.arrivalDate) setExplicitArrival((known) => new Set([...known, row.key]));
            publish([...fields.current, { ...row, ...changes }]);
            openSegment(row.key);
            setOrganizing(true);
            creation.beginDraftEditing();
            setCreationBack("drafts");
            setAdditionalBySegment((existing) => ({
              ...existing,
              [activeKey]: (existing[activeKey] ?? []).filter((_, candidate) => candidate !== index),
            }));
            creation.navigate("editor");
          }}
        />
      ))}
      {additionalIndex !== null && additionalSuggestions[additionalIndex] && (
        <ManualFlightEditor
          tripId={tripId}
          initialDate={null}
          initialSuggestion={additionalSuggestions[additionalIndex]}
          onSaved={(id) => {
            onSegmentSaved?.(id);
            removeAdditional(additionalIndex);
          }}
          onClose={() => setAdditionalIndex(null)}
        />
      )}
      {!hasCreation && !grouped ? add : null}
      {(!hasCreation || showDrafts || creationPage === "editor") && plan.kind === "CORE_PENDING" ? (
        <UiText accessibilityRole="alert" style={styles.meta}>
          {t(
            plan.reason === "EDIT"
              ? "manualFlight.editPending"
              : plan.reason === "JOURNEY"
                ? "manualFlight.journeyPending"
                : "manualFlight.detailsPending",
          )}
        </UiText>
      ) : null}
      {(!hasCreation || showDrafts || creationPage === "editor") && plan.kind === "INVALID" &&
      segments.some((segment) => segment.flightNumberLiteral || segment.departureDate) ? (
        <UiText style={styles.meta}>{t("manualFlight.invalid")}</UiText>
      ) : null}
      {error ? (
        <>
          <UiText accessibilityRole="alert" style={styles.meta}>
            {t(
              error.message === "LOCAL_CLAIM_COVERAGE_UNKNOWN"
                ? "manualFlight.claimUnavailable"
                : attemptStarted && supportsJourney
                  ? "manualFlight.journeySaveFailed"
                  : itemId
                    ? "manualFlight.readUnavailable"
                    : !ready
                      ? "manualFlight.loadUnavailable"
                      : "manualFlight.saveUnavailable",
            )}
          </UiText>
          {!ready ? (
            <UiButton
              label={t("common.tryAgain")}
              variant="text"
              onPress={() => {
                if (current() && !busy.current) {
                  setError(null);
                  setLoadAttempt(loadAttempt + 1);
                }
              }}
            />
          ) : null}
        </>
      ) : null}
      {!saveActionRef ? (
        <UiButton
          label={t("tripCreate.saveItem")}
          disabled={!ready || saving || picking || plan.kind !== "READY"}
          onPress={() => void save()}
        />
      ) : null}
    </View>
  );
}
export function ManualFlightEditor({
  tripId,
  embedded = true,
  initialDate,
  tripStartDate,
  itemId,
  expectedRevision,
  expectedJourney,
  journeyMode,
  initialSuggestion,
  onClose,
  onSaved,
  registerDismissHandler,
}: {
  tripId: string;
  embedded?: boolean;
  initialDate: string | null;
  tripStartDate?: string | null;
  itemId?: string;
  expectedRevision?: number;
  expectedJourney?: { id: string; revision: number };
  journeyMode?: "CREATE" | "EDIT";
  initialSuggestion?: FormSuggestion;
  onClose(): void;
  onSaved(itemId: string): void;
  registerDismissHandler?: (handler: () => void) => () => void;
}) {
  useUiLocale();
  const hostedIntent = useContext(HostedManualEditorIntent);
  const measureBody = useContext(HostedManualEditorBodySize);
  const reportFullEditor = useContext(SheetRouteContext)?.reportFullEditor;
  const FormScroll = embedded && hostedIntent ? SheetScrollView : ScrollView;
  const styles = useThemedStyles(createStyles);
  const generation = useRef(getAccountGeneration());
  const closed = useRef(false);
  const dirty = useRef(false),
    busy = useRef(false),
    alive = useRef(true),
    partiallySaved = useRef<string | null>(null);
  const [saving, setSaving] = useState(false),
    [canSave, setCanSave] = useState(false);
  const saveAction = useRef<(() => void) | null>(null);
  const flowBack = useRef<(() => void) | null>(null);
  const formScroll = useRef<ScrollView>(null);
  const [page, setPage] = useState<CreationPage>("entry");
  const [hasDrafts, setHasDrafts] = useState(false);
  const [draftEditing, setDraftEditing] = useState(false);
  const isCreation = !itemId && !initialSuggestion;
  const isEntry = isCreation && page === "entry";
  const isFullEditor = isCreation && page === "editor";
  const compactTextPage = isCreation && (page === "import" || page === "find");
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  useLayoutEffect(() => {
    if (!compactTextPage || !measureBody || !reportFullEditor) return;
    setKeyboardVisible(Keyboard.isVisible());
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      () => setKeyboardVisible(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [compactTextPage, measureBody, reportFullEditor]);
  const usesNativeInsets = isFullEditor || (compactTextPage && keyboardVisible);
  useLayoutEffect(() => {
    if (!measureBody || !reportFullEditor || !usesNativeInsets) return;
    reportFullEditor(true);
    return () => reportFullEditor(false);
  }, [measureBody, reportFullEditor, usesNativeInsets]);
  useLayoutEffect(() => {
    if (isCreation) formScroll.current?.scrollTo({ y: 0, animated: false });
  }, [isCreation, page]);
  const hasInternalBack = isCreation && page !== "drafts" && (page !== "entry" || hasDrafts);
  const registerBack = useCallback((handler: () => void) => {
    flowBack.current = handler;
    return () => {
      if (flowBack.current === handler) flowBack.current = null;
    };
  }, []);
  const navigate = useCallback((next: CreationPage) => {
    if (next === "drafts") setHasDrafts(true);
    setPage(next);
  }, []);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const current = () =>
    alive.current && (hostedIntent?.() ?? true) && !closed.current && generation.current === getAccountGeneration();
  const close = () => {
    if (!current() || busy.current) return;
    if (!dirty.current) {
      if (!embedded || !hostedIntent) {
        closed.current = true;
        saveAction.current = null;
      }
      onClose();
      return;
    }
    Alert.alert(
      t("actionIsland.unsavedTitle"),
      t(
        partiallySaved.current
          ? "tripCreate.draftsPartialDismiss"
          : "actionIsland.unsavedHint",
      ),
      [
        { text: t("actionIsland.stay"), style: "cancel" },
        {
          text: t("actionIsland.discard"),
          style: "destructive",
          onPress: () => {
            if (current() && !busy.current) {
              if (!embedded || !hostedIntent) {
                closed.current = true;
                saveAction.current = null;
              }
              if (partiallySaved.current) onSaved(itemId ?? partiallySaved.current);
              else onClose();
            }
          },
        },
      ],
    );
  };
  return (
    <ManualEditorPresentation
      embedded={embedded}
      onClose={close}
      registerDismissHandler={registerDismissHandler}
    >
      <SafeAreaProvider style={[styles.body, isEntry && styles.entrySurface]}>
        <ManualEditorHeader
          category={isCreation ? "legacy" : "form"}
          onInternalBack={hasInternalBack ? () => flowBack.current?.() : undefined}
          title={t(
            isCreation && page === "find" ? "manualFlight.find"
              : isCreation && page === "import" ? "manualFlight.import"
              : isCreation && page === "editor" ? "manualFlight.editor"
              : isCreation && page === "drafts" ? "manualFlight.drafts"
              : journeyMode === "EDIT"
              ? "manualFlight.editJourney"
              : itemId
                ? "manualFlight.editFlight"
                : "manualFlight.newFlight",
          )}
          rightLabel={t(isFullEditor ? "manualFlight.saveOne" : "ui.save")}
          rightDisabled={!canSave || saving}
          onRight={!isCreation || (isFullEditor && !draftEditing) ? () => saveAction.current?.() : undefined}
          leftLabel={t(hasInternalBack ? "common.back" : isCreation ? "common.close" : "common.cancel")}
          leftDisabled={saving}
          onLeft={close}
        />
        <FormScroll
          ref={formScroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets={!isEntry}
          onContentSizeChange={isCreation && !isFullEditor ? measureBody : undefined}
          style={[styles.body, isEntry && styles.entrySurface]}
          contentContainerStyle={styles.content}
        >
          <ManualFlightForm
            key={JSON.stringify([tripId, itemId ?? null])}
            creation={isCreation ? { page, navigate, registerBack, beginDraftEditing: () => setDraftEditing(true) } : undefined}
            itemId={itemId}
            expectedRevision={expectedRevision}
            expectedJourney={expectedJourney}
            journeyMode={journeyMode}
            initialSuggestion={initialSuggestion}
            onSegmentSaved={(id) => {
              partiallySaved.current ??= id;
            }}
            isIntentCurrent={current}
            saveActionRef={saveAction}
            onSaveEnabledChange={setCanSave}
            tripId={tripId}
            initialDate={initialDate}
            tripStartDate={tripStartDate}
            onDirtyChange={(value) => {
              dirty.current = value;
            }}
            onSavingChange={(value) => {
              busy.current = value;
              if (current()) setSaving(value);
            }}
            onSaved={async (itemId) => {
              if (current()) onSaved(itemId);
            }}
          />
        </FormScroll>
      </SafeAreaProvider>
    </ManualEditorPresentation>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    form: { alignSelf: "center", width: "100%", maxWidth: 680, gap: visual.space.section },
    entry: { gap: visual.space.heading },
    entrySurface: { backgroundColor: colors.surface },
    entryIcon: { padding: visual.space.heading, borderRadius: visual.radius.card, backgroundColor: colors.accentSurface },
    summaryList: { gap: visual.space.heading },
    segment: { gap: visual.space.heading },
    collapsed: { display: "none" },
    segmentTitle: { ...visual.type.section, color: colors.textPrimary },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    content: { padding: visual.space.page, gap: visual.space.card },
  });
