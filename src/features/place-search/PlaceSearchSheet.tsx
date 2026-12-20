import { useNetworkState } from "expo-network";
import {
  type ComponentType,
  type ContextType,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Modal,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type TextInput,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppIcon } from "@/components/AppIcon";
import { SheetHeader } from "@/components/SheetHeader";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readApplePlaceProvider,
  type ApplePlaceCandidate,
} from "@/data/places/applePlaceProvider";
import { UiButton, UiText } from "@/ui/controls";
import { UiChoiceChip, UiTextInput } from "@/ui/forms";
import { getFormatLocale, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import {
  readTripPlaceSearchRegions,
  uniqueTripSearchRegion,
} from "./placeSearchTripRegions";
import { PlaceSearchSession, type PlaceSearchState } from "./placeSearchSession";
import {
  OpenHostedPlaceSearchContext,
  type PlaceSearchSheetProps,
} from "./hostedPlaceSearch";
export type PlaceSearchResult =
  | { kind: "SELECTED"; place: ApplePlaceCandidate; usePlaceName: boolean }
  | { kind: "MANUAL"; text: string };
export function PlaceSearchSheet(props: PlaceSearchSheetProps) {
  const openHosted = useContext(OpenHostedPlaceSearchContext);
  return openHosted ? (
    <HostedPlaceLauncher {...props} open={openHosted} />
  ) : (
    <PlaceSearchContent {...props} />
  );
}

function HostedPlaceLauncher({
  open,
  ...props
}: PlaceSearchSheetProps & {
  open: NonNullable<ContextType<typeof OpenHostedPlaceSearchContext>>;
}) {
  const latest = useRef<PlaceSearchSheetProps | null>(null);
  useLayoutEffect(() => {
    latest.current = props;
    return () => {
      latest.current = null;
    };
  }, [props]);
  const binding = props.binding;
  useEffect(() => {
    const read = () => latest.current?.binding === binding ? latest.current : null;
    let mounted = true;
    let release: (() => void) | undefined;
    queueMicrotask(() => {
      if (!mounted) return;
      release = open(read);
      if (!release) read()?.onCancel();
    });
    return () => {
      mounted = false;
      release?.();
    };
  }, [binding, open]);
  return null;
}

export type PlaceSearchSurfaceProps = { title: string; back(): void; search: ReactNode; results: ReactNode };

export function PlaceSearchContent({
  binding,
  initialQuery,
  nameChoice,
  selectionMode = "confirm",
  isValidAddress = address => address.length <= 500,
  onCancel,
  onConfirm,
  HostedSurface,
}: PlaceSearchSheetProps & {
  HostedSurface?: ComponentType<PlaceSearchSurfaceProps>;
}) {
  useUiLocale();
  const network = useNetworkState();
  const online = network.isConnected !== false;
  const colors = useUiTheme(),
    styles = useThemedStyles(createStyles);
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const [query, setQuery] = useState(initialQuery),
    [state, setState] = useState<PlaceSearchState>({
      status: "IDLE",
      rows: [],
      more: false,
    });
  const [selection, setSelection] = useState<ApplePlaceCandidate | null>(null),
    [usePlaceName, setUsePlaceName] = useState(false);
  const [regionSearch, setRegionSearch] = useState(false),
    [regionName, setRegionName] = useState<string | null>(null);
  const input = useRef<TextInput>(null),
    session = useRef<PlaceSearchSession | null>(null),
    text = useRef(initialQuery);
  const region = useRef<{ latitude: number; longitude: number } | undefined>(undefined),
    targetQuery = useRef(initialQuery);
  const [inputError, setInputError] = useState(false);
  const [authoredQuery, setAuthoredQuery] = useState(initialQuery);
  const regionMode = useRef(false);
  const regionOwner = useRef(
    JSON.stringify([
      binding.accountId,
      binding.accountGeneration,
      binding.tripId ?? binding.draftId,
      binding.editorId,
    ]),
  );
  const regionTouched = useRef(false),
    regionRequest = useRef(0);
  const regionProvider = useRef<Awaited<
    ReturnType<typeof readApplePlaceProvider>
  > | null>(null);
  const regionAbort = useRef<AbortController | null>(null);
  const [tripRegions, setTripRegions] = useState<readonly string[]>([]);
  const [regionBusy, setRegionBusy] = useState(false);
  const cancelRegion = useCallback(() => {
    regionRequest.current++;
    regionAbort.current?.abort();
  }, []);
  const providerLease = useMemo(
    () => Object.freeze({ binding, online }),
    [binding, online],
  );
  const [readyLease, setReadyLease] = useState<typeof providerLease | null>(null);
  const providerReady = readyLease === providerLease;
  const current = () => generation === getAccountGeneration() && binding.isCurrent();
  const update = (value: string, area = regionSearch) => {
    text.current = value;
    regionMode.current = area;
    setQuery(value);
    setSelection(null);
    setUsePlaceName(false);
    setInputError(false);
    session.current?.update(
      {
        text: value,
        locale: getFormatLocale(),
        ...(area ? { intent: "destinationArea" as const } : {}),
        ...(!area && region.current ? { region: region.current } : {}),
      },
      450,
      online,
    );
  };
  const selectTripRegion = async (label: string) => {
    if (!current() || !online || !regionProvider.current) return;
    regionTouched.current = true;
    regionAbort.current?.abort();
    const abort = new AbortController(),
      request = ++regionRequest.current;
    regionAbort.current = abort;
    setRegionBusy(true);
    session.current?.update({ text: "", locale: getFormatLocale() }, 0, online);
    text.current = label;
    regionMode.current = true;
    setQuery(label);
    setSelection(null);
    setInputError(false);
    try {
      const rows = await regionProvider.current.search(
        { text: label, locale: getFormatLocale(), intent: "destinationArea" },
        abort.signal,
      );
      if (!current() || request !== regionRequest.current || abort.signal.aborted) return;
      const match = uniqueTripSearchRegion(label, rows);
      if (!match?.point) {
        setInputError(true);
        return;
      }
      region.current = match.point;
      setRegionName(`${match.title} · ${match.secondary}`);
      setRegionSearch(false);
      update(targetQuery.current, false);
    } catch {
      if (current() && request === regionRequest.current) setInputError(true);
    } finally {
      if (current() && request === regionRequest.current) setRegionBusy(false);
    }
  };
  const worldwide = () => {
    regionTouched.current = true;
    regionRequest.current++;
    regionAbort.current?.abort();
    setRegionBusy(false);
    region.current = undefined;
    setRegionName(null);
    setRegionSearch(false);
    update(regionMode.current ? targetQuery.current : text.current, false);
  };
  useEffect(() => {
    let alive = true;
    let closeUnready = () => {};
    void (async () => {
      await Promise.resolve();
      if (!alive) return;
      const owner = JSON.stringify([
        binding.accountId,
        binding.accountGeneration,
        binding.tripId ?? binding.draftId,
        binding.editorId,
      ]);
      if (regionOwner.current !== owner) {
        regionOwner.current = owner;
        region.current = undefined;
        regionTouched.current = false;
        regionMode.current = false;
        targetQuery.current = initialQuery;
        setAuthoredQuery(initialQuery);
        text.current = initialQuery;
        setQuery(initialQuery);
        setRegionName(null);
        setRegionSearch(false);
        setSelection(null);
      }
      const provider = await readApplePlaceProvider(binding);
      closeUnready = () => provider.close();
      if (!alive || !binding.isCurrent()) {
        provider.close();
        return;
      }
      let moreProvider;
      try {
        moreProvider = await readApplePlaceProvider(binding);
      } catch (error) {
        provider.close();
        throw error;
      }
      closeUnready = () => {
        provider.close();
        moreProvider.close();
      };
      if (!alive || !binding.isCurrent()) {
        provider.close();
        moreProvider.close();
        return;
      }
      regionProvider.current = moreProvider;
      let labels: readonly string[] = [];
      try {
        labels = await readTripPlaceSearchRegions(binding);
      } catch {
        /* Unavailable context cannot invent a region. */
      }
      if (!alive || !binding.isCurrent()) {
        provider.close();
        moreProvider.close();
        return;
      }
      setTripRegions(labels);
      if (!regionTouched.current && online && labels.length) {
        let match: ApplePlaceCandidate | null = null;
        if (labels.length === 1) {
          setState({ status: "LOADING", rows: [], more: false });
          try {
            const abort = new AbortController();
            regionAbort.current = abort;
            const rows = await moreProvider.search(
              { text: labels[0], locale: getFormatLocale(), intent: "destinationArea" },
              abort.signal,
            );
            match = uniqueTripSearchRegion(labels[0], rows);
          } catch {
            /* Keep unqualified region explicit; manual entry remains available. */
          }
        }
        if (!alive || !binding.isCurrent()) {
          provider.close();
          moreProvider.close();
          return;
        }
        if (!regionTouched.current) {
          if (match?.point) {
            region.current = match.point;
            setRegionName(`${match.title} · ${match.secondary}`);
          } else {
            targetQuery.current = text.current;
            setAuthoredQuery(text.current);
            regionMode.current = true;
            setRegionSearch(true);
            text.current = labels.length === 1 ? labels[0] : "";
            setQuery(text.current);
          }
        }
      }
      const controller = new PlaceSearchSession(provider, moreProvider, (next) => {
        if (alive && binding.isCurrent()) setState(next);
      });
      session.current = controller;
      setReadyLease(providerLease);
      controller.update(
        {
          text: text.current,
          locale: getFormatLocale(),
          ...(regionMode.current ? { intent: "destinationArea" as const } : {}),
          ...(!regionMode.current && region.current ? { region: region.current } : {}),
        },
        450,
        online,
      );
    })().catch((error) => {
      if (alive && binding.isCurrent())
        setState({
          status: "ERROR",
          rows: [],
          more: false,
          error: error instanceof Error ? error.message : "ERROR",
        });
    });
    return () => {
      alive = false;
      if (session.current) session.current.close();
      else closeUnready();
      session.current = null;
      regionProvider.current = null;
      cancelRegion();
    };
  }, [binding, cancelRegion, initialQuery, online, providerLease]);
  const back = () => {
    if (regionSearch) {
      cancelRegion();
      setRegionBusy(false);
      setRegionSearch(false);
      update(targetQuery.current, false);
      return;
    }
    if (state.more) {
      setSelection(null);
      session.current?.backToQuick();
      return;
    }
    onCancel();
  };
  const choose = async (candidate: ApplePlaceCandidate) => {
    if (!current()) return;
    const resolved = await session.current?.resolve(candidate);
    if (!resolved || !current()) return;
    if (regionSearch) {
      if (!resolved.point || (!resolved.point.latitude && !resolved.point.longitude)) {
        setInputError(true);
        return;
      }
      region.current = resolved.point;
      setRegionName(resolved.title);
      setRegionSearch(false);
      update(targetQuery.current, false);
      return;
    }
    if (selectionMode === "immediate") {
      if (!resolved.address?.trim() || !isValidAddress(resolved.address)) {
        setInputError(true);
        return;
      }
      onConfirm({ kind: "SELECTED", place: resolved, usePlaceName: false });
      return;
    }
    setSelection(resolved);
    setUsePlaceName(false);
  };
  if (generation !== binding.accountGeneration) return null;
  const tooLong = nameChoice ? query.length > 200 : !isValidAddress(query);
  const selectedInvalid =
    !!selection &&
    (!selection.address?.trim() ||
      !isValidAddress(selection.address) ||
      (usePlaceName && selection.title.length > 200));
  const title = t(regionSearch ? "placeSearch.chooseRegion" : "placeSearch.title");
  const search = (
    <View style={styles.search}>
      <UiTextInput
        ref={input}
        autoFocus
        accessibilityLabel={t(
          regionSearch ? "placeSearch.regionQuery" : "placeSearch.query",
        )}
        placeholder={t(regionSearch ? "placeSearch.regionQuery" : "placeSearch.query")}
        value={query}
        maxLength={2048}
        onChangeText={update}
        style={styles.input}
        returnKeyType="search"
      />
      {query ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("placeSearch.clear")}
          style={styles.clear}
          onPress={() => {
            update("");
            input.current?.focus();
          }}
        >
          <AppIcon name="xmark.circle.fill" color={colors.textSecondary} size={22} />
        </Pressable>
      ) : null}
    </View>
  );
  const results = (
    <View style={styles.content}>
      <UiText style={styles.meta}>{t("placeSearch.apple")}</UiText>
      {!regionSearch ? (
        <View style={styles.actions}>
          <UiChoiceChip
            compact
            label={regionName ?? t("placeSearch.region")}
            selected={!!regionName}
            onPress={() => {
              cancelRegion();
              regionTouched.current = true;
              targetQuery.current = text.current;
              setAuthoredQuery(text.current);
              setRegionSearch(true);
              update("", true);
              input.current?.focus();
            }}
          />
          <UiChoiceChip
            compact
            label={t("placeSearch.worldwide")}
            selected={!regionName}
            onPress={worldwide}
          />
        </View>
      ) : null}
      {regionSearch ? (
        <View style={styles.regionContext}>
          <UiText style={styles.meta}>
            {t("placeSearch.originalQuery", { query: authoredQuery })}
          </UiText>
          <UiText style={styles.meta}>{t("placeSearch.regionHint")}</UiText>
          <View style={styles.actions}>
            {tripRegions.map((label) => (
              <UiButton
                key={label}
                variant="secondary"
                label={label}
                disabled={!providerReady || !online || regionBusy}
                onPress={() => {
                  void selectTripRegion(label);
                }}
              />
            ))}
            <UiChoiceChip
              compact
              label={t("placeSearch.worldwide")}
              selected={!regionName}
              onPress={worldwide}
            />
          </View>
        </View>
      ) : regionName ? (
        <UiText style={styles.meta}>
          {t("placeSearch.activeRegion", { region: regionName })}
        </UiText>
      ) : null}
      {state.partialQuery ? (
        <UiText style={styles.meta}>
          {t("placeSearch.partialMatch", { query: state.partialQuery })}
        </UiText>
      ) : null}
      {state.status === "LOADING" || regionBusy ? (
        <UiText accessibilityLiveRegion="polite" style={styles.meta}>
          {t("placeSearch.loading")}
        </UiText>
      ) : null}
      {state.status === "EMPTY" ? (
        <UiText style={styles.meta}>{t("placeSearch.empty")}</UiText>
      ) : null}
      {state.status === "ERROR" ? (
        <UiText accessibilityRole="alert" style={styles.meta}>
          {t(
            state.error === "OFFLINE"
              ? "placeSearch.offline"
              : state.error === "NATIVE_UNAVAILABLE"
                ? "placeSearch.nativeUnavailable"
                : ["NETWORK_ERROR", "TIMED_OUT"].includes(state.error ?? "")
                  ? "placeSearch.networkError"
                  : "placeSearch.error",
          )}
        </UiText>
      ) : null}
      {inputError ? (
        <UiText accessibilityRole="alert" style={styles.meta}>
          {t("placeSearch.regionUnavailable")}
        </UiText>
      ) : null}
      {selectedInvalid || tooLong ? (
        <UiText accessibilityRole="alert" style={styles.meta}>
          {t("placeSearch.shorten")}
        </UiText>
      ) : null}
      <View style={styles.results}>
        {state.rows.map((candidate) => (
          <Pressable
            key={`${candidate.sessionId}:${candidate.generation}:${candidate.handle}`}
            accessibilityRole="button"
            accessibilityLabel={`${candidate.title}, ${candidate.secondary}`}
            disabled={state.status === "LOADING"}
            onPress={() => {
              void choose(candidate);
            }}
            style={styles.row}
          >
            <UiText numberOfLines={1} style={styles.title}>
              {candidate.title}
            </UiText>
            <UiText numberOfLines={1} style={styles.meta}>
              {candidate.secondary}
            </UiText>
          </Pressable>
        ))}
        {!regionSearch ? (
          <UiButton
            label={t(
              nameChoice ? "placeSearch.useQueryAsName" : "placeSearch.useQueryAsAddress",
              { query },
            )}
            variant="secondary"
            disabled={!query.trim() || tooLong}
            onPress={() => {
              if (current()) onConfirm({ kind: "MANUAL", text: query.trim() });
            }}
          />
        ) : null}
      </View>
      {selection ? (
        <View style={styles.selected}>
          <UiText style={styles.title}>{selection.title}</UiText>
          <UiText style={styles.meta}>{selection.address ?? ""}</UiText>
          {nameChoice ? (
            <UiChoiceChip
              label={t("placeSearch.usePlaceName")}
              selected={usePlaceName}
              onPress={() => setUsePlaceName(!usePlaceName)}
            />
          ) : null}
          <UiButton
            label={t("placeSearch.usePlace")}
            disabled={selectedInvalid || state.status === "LOADING"}
            onPress={() => {
              if (current())
                onConfirm({ kind: "SELECTED", place: selection, usePlaceName });
            }}
          />
        </View>
      ) : null}
    </View>
  );
  if (HostedSurface) return <HostedSurface title={title} back={back} search={search} results={results} />;
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={back}
    >
      <SafeAreaProvider style={styles.body}>
        <KeyboardAvoidingView
          style={styles.body}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <SheetHeader
            title={title}
            leftLabel={t(state.more || regionSearch ? "common.back" : "common.cancel")}
            onLeft={back}
          />
          {search}
          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            {results}
          </ScrollView>
          <SafeAreaView edges={["bottom"]} />
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </Modal>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    search: {
      flexDirection: "row",
      alignItems: "center",
      padding: visual.space.page,
      gap: visual.space.heading,
    },
    input: { flex: 1 },
    clear: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    content: {
      padding: visual.space.page,
      gap: visual.space.heading,
      paddingBottom: visual.space.page * 2,
    },
    results: { gap: 0 },
    regionContext: { gap: visual.space.heading },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: visual.space.heading },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    title: { ...visual.type.row, color: colors.textPrimary },
    row: {
      paddingVertical: visual.space.heading / 2,
      minHeight: 44,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.separator,
      gap: 0,
    },
    selected: {
      backgroundColor: colors.surface,
      padding: visual.space.page,
      borderRadius: visual.radius.card,
      gap: visual.space.card,
    },
  });
