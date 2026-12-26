import { openHostedDocumentInformation } from "./openHostedDocumentInformation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Alert,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useNetworkState } from "expo-network";
import PagerView from "react-native-pager-view";
import {
  Stack,
  router,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useNavigation,
} from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { readCommittedLocalPrincipal, requireActiveUserId } from "@/data/auth/authRepository";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import {
  readCaptureTripPrior,
  listCaptureTripPriors,
} from "@/features/capture/captureTripPrior";
import { useTripView } from "@/features/day-feed/TripViewContext";
import {
  showImportActivitySourceFilter,
  type ActivityView,
} from "@/features/capture/ImportActivityList";
import { CaptureActivity } from "@/features/capture/CaptureActivity";
import { AppIcon } from "@/components/AppIcon";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { SheetHeader } from "@/components/SheetHeader";
import { TripChoiceRow } from "@/components/TripChoiceRow";
import { UiButton, UiEmptyMessage, UiText } from "@/ui/controls";
import { UiGlassSurface } from "@/ui/UiGlassSurface";
import { UiChoiceChip, UiFilterChipRow, UiTextInput } from "@/ui/forms";
import { t, formatUiDate } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import type { UiColors } from "@/ui/palette";
import {
  captureDocumentRow,
  coreDocumentDisplayTitle,
  documentFormat,
  isNativeDocumentPreviewMedia,
  documentFormatLabel,
  formatDocumentSize,
  filterDocumentRows,
  documentChromeAfterScroll,
  documentReadFailure,
  searchDocumentRows,
  showDocumentDirectoryRows,
  mergeDocumentRows,
  filterDocumentSearch,
  type DocumentSearchFilters,
  type DocumentListEntry,
  type DocumentFormat,
} from "./documentListPresentation";

import {
  hostedDocumentsTripPickerEnabled,
  openDocumentsTripPicker,
  readDocumentsTripPicker,
} from "./documentsTripPicker";

import { DocumentSearchFilterFields } from "./DocumentSearchFilterFields";
import {
  openDocumentSearchFilters, readDocumentSearchFilters, releaseDocumentSearchFilters,
} from "./documentSearchFilterInvocation";

type Tab = "TRIP" | "PERSONAL_INBOX" | "ACTIVITY";
const tabs: Tab[] = ["TRIP", "PERSONAL_INBOX", "ACTIVITY"];
const tabKey = {
  TRIP: "importDocuments.trip",
  PERSONAL_INBOX: "importDocuments.inbox",
  ACTIVITY: "documents.activityTab",
} as const;
const filters: DocumentFormat[] = ["ALL", "PDF", "IMAGE", "TEXT", "OFFLINE", "PRIVATE"];
const filterKey = {
  ALL: "documents.all",
  PDF: "attachment.pdf",
  IMAGE: "importDocuments.format.IMAGE",
  TEXT: "importDocuments.format.TEXT",
  OFFLINE: "documents.offline",
  PRIVATE: "importDocuments.private",
} as const;
const icons = {
  PDF: "doc.richtext",
  IMAGE: "photo",
  TEXT: "text.alignleft",
  FILE: "doc",
} as const;

type DocumentsScreenProps =
  | { searchOnly: true; onBack?: () => void; onClose?: never }
  | { searchOnly?: false; onBack?: never; onClose: () => void };

export default function DocumentsScreen(props: DocumentsScreenProps) {
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  return (
    <DocumentsWorkspace
      key={generation}
      generation={generation}
      {...props}
    />
  );
}
function DocumentsWorkspace({
  generation,
  searchOnly,
  onBack,
  onClose,
}: DocumentsScreenProps & { generation: number }) {
  useUiLocale();
  const styles = useThemedStyles(createStyles),
    colors = useUiTheme();
  const { width, fontScale } = useWindowDimensions();
  const stackTabs = width / fontScale < 310;
  const params = useLocalSearchParams<{
    tripId?: string;
    fromTripHome?: string;
    scope?: "TRIP" | "PERSONAL_INBOX" | "ACTIVITY";
  }>();
  const navigation = useNavigation<{ setParams(params: { tripId: string }): void }>();
  const fromTripHome = params.fromTripHome === "1";
  const { workingTrip, switchTrip } = useTripView();
  const tripId =
    typeof params.tripId === "string" && params.tripId
      ? params.tripId
      : (workingTrip?.tripId ?? null);
  const focused = useIsFocused(),
    visible = useRef(focused);
  useLayoutEffect(() => {
    visible.current = focused;
  }, [focused]);
  const [principal, setPrincipal] = useState<Awaited<ReturnType<typeof readCommittedLocalPrincipal>>>();
  const accountId = principal?.kind === "ACCOUNT" ? principal.accountId : null;
  const localScope = useMemo(
    () => principal?.kind === "GUEST" ? { accountId: principal.localId, generation } : undefined,
    [principal, generation],
  );
  const [tab, setTab] = useState<Tab>(
    params.scope === "ACTIVITY"
      ? "ACTIVITY"
      : params.scope === "PERSONAL_INBOX"
        ? "PERSONAL_INBOX"
        : tripId
          ? "TRIP"
          : "PERSONAL_INBOX",
  );
  const [activityTripNames, setActivityTripNames] = useState<Record<string, string>>({});
  const [activityVisited, setActivityVisited] = useState(params.scope === "ACTIVITY");
  const activityView = useRef<ActivityView>({ source: "ALL", status: "ALL", offset: 0 });
  const activityChooser = useRef<(() => void) | null>(null);
  const [activityStatus, setActivityStatus] = useState<ActivityView["status"]>("ALL");
  const [activitySource, setActivitySource] = useState<ActivityView["source"]>("ALL");
  const pager = useRef<PagerView>(null);
  const onFilterTouch = useCallback((touching: boolean) => {
    pager.current?.setScrollEnabled(!touching);
  }, []);
  const [collapsed, setCollapsed] = useState(false);
  const [tripName, setTripName] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false),
    [choices, setChoices] = useState<{ id: string; name: string }[]>([]);
  const [chooseError, setChooseError] = useState(false);
  const pickerOwner = useRef<symbol | null>(null);
  const openPicker = useRef<string>(undefined);
  useLayoutEffect(() => {
    pickerOwner.current = Symbol();
    return () => { pickerOwner.current = null; };
  }, [accountId, generation, tab, tripId, fromTripHome]);
  const active = useCallback(
    () => visible.current && generation === getAccountGeneration(),
    [generation],
  );
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void readCommittedLocalPrincipal()
        .then(async (current) => {
          if (!alive || !active()) return;
          const id = current?.kind === "ACCOUNT" ? current.accountId : null;
          setPrincipal(current);
          if (id) {
            const priors = await listCaptureTripPriors(
              { accountId: id, generation },
              { refresh: false },
            );
            if (alive && active())
              setActivityTripNames(
                Object.fromEntries(priors.map((trip) => [trip.id, trip.name])),
              );
          }
          if (id && tripId) {
            const prior = await readCaptureTripPrior(tripId, {
              accountId: id,
              generation,
            });
            if (alive && active()) setTripName(prior?.name ?? null);
          }
        })
        .catch(() => {
          if (alive && active()) {
            setPrincipal((previous) => previous ?? null);
            setTripName(null);
          }
        });
      return () => {
        alive = false;
      };
    }, [active, generation, tripId]),
  );
  const [addingFile, setAddingFile] = useState(false);
  const [addedFileVersion, setAddedFileVersion] = useState(0);
  const addBusy = useRef(false);
  const addTargetVersion = useRef(0);
  useLayoutEffect(() => {
    addTargetVersion.current++;
  }, [accountId, tab, tripId]);
  const canAddFiles =
    !!accountId && (tab === "PERSONAL_INBOX" || (tab === "TRIP" && !!tripId));
  const addFile = async () => {
    if (!canAddFiles || !active() || addBusy.current) return;
    addBusy.current = true;
    setAddingFile(true);
    const targetVersion = addTargetVersion.current;
    const isCurrent = () => active() && targetVersion === addTargetVersion.current;
    try {
      const [{ getDocumentAsync }, { requireActiveUserId }] = await Promise.all([
        import("expo-document-picker"),
        import("@/data/auth/authRepository"),
      ]);
      const context = await captureAccountRequestContext(
        tab === "TRIP" ? tripId ?? "" : "",
        requireActiveUserId,
      );
      if (!isCurrent() || context.accountId !== accountId) return;
      const selection = await getDocumentAsync({
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (selection.canceled) return;
      const [asset] = selection.assets;
      if (!asset) throw Error("DOCUMENTS_PICKER_EMPTY");
      try {
        if (!isCurrent()) return;
        const [{ getDefaultImportDocumentsLocalWriter }, { openCaptureUriReader }] =
          await Promise.all([
            import("@/data/operations/defaultImportDocuments"),
            import("@/native/captureUriReader"),
          ]);
        const write = await getDefaultImportDocumentsLocalWriter();
        if (!isCurrent()) return;
        const reader = await openCaptureUriReader(asset.uri);
        try {
          if (!isCurrent()) return;
          await write(context, asset.name, asset.mimeType ?? null, { reader });
          setAddedFileVersion((value) => value + 1);
        } finally {
          await reader.close().catch(() => {});
        }
      } finally {
        // Dispose only Expo Files picker copies. The selected original is never touched.
        try {
          const { Directory, File, Paths } = await import("expo-file-system");
          const pickerCache = new Directory(Paths.cache, "DocumentPicker").uri.replace(
            /\/?$/,
            "/",
          );
          if (asset.uri.startsWith(pickerCache)) {
            const copy = new File(asset.uri);
            if (copy.exists) copy.delete();
          }
        } catch {
          // Native cache reclamation does not affect the SQLite original.
        }
      }
    } catch (error) {
      if (isCurrent())
        Alert.alert(
          t(
            error instanceof Error && error.message === "DOCUMENTS_TRIP_ACCESS"
              ? "documents.denied"
              : "capture.failed",
          ),
        );
    } finally {
      addBusy.current = false;
      setAddingFile(false);
    }
  };
  const selectTrip = (trip: { id: string; name: string }) => {
    if (!fromTripHome) switchTrip(trip.id, generation);
    navigation.setParams({ tripId: trip.id });
    setTripName(trip.name);
    setChoosing(false);
  };
  const pickTrip = async () => {
    if (!accountId || !active()) return;
    if (hostedDocumentsTripPickerEnabled && !searchOnly) {
      const owner = pickerOwner.current;
      if (!owner || readDocumentsTripPicker(openPicker.current)) return;
      const invocation = openDocumentsTripPicker({
        accountId,
        generation,
        currentTripId: tripId,
        isCurrent: () => pickerOwner.current === owner,
        select: selectTrip,
      });
      openPicker.current = invocation;
      router.navigate({ pathname: "/documents-trip-picker", params: { invocation } });
      return;
    }
    setChoosing(true);
    setChooseError(false);
    setChoices([]);
    try {
      const rows = await listCaptureTripPriors({ accountId, generation }, { refresh: "if-empty" });
      if (active()) setChoices(rows);
    } catch {
      if (active()) setChooseError(true);
    }
  };
  const searchAction = !collapsed && tab !== "ACTIVITY" ? {
    icon: "magnifyingglass" as const,
    label: t("documents.searchTitle"),
    onPress: () => {
      if (!active()) return;
      router.push({
        pathname: "/documents/search",
        params: {
          ...(tripId ? { tripId } : {}),
          scope: tab === "PERSONAL_INBOX" ? "PERSONAL_INBOX" : "TRIP",
        },
      });
    },
  } : undefined;
  const signIn = (
    <View style={styles.content}>
      <UiText style={styles.title}>{t("documents.signIn")}</UiText>
      <UiButton label={t("navigation.signIn")} onPress={() => router.push("/account")} />
    </View>
  );
  const content = (
    <View style={styles.body}>
      {showImportActivitySourceFilter && !searchOnly && tab === "ACTIVITY" && collapsed ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            onPress={() => activityChooser.current?.()}
            accessibilityLabel={t("activity.sourceFilter")}
          >
            {t(`activity.source.${activitySource}`)}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      {!searchOnly && !collapsed ? (
        <View style={[styles.tabs, stackTabs && styles.stackedTabs]}>
          {tabs.map((name, index) => (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === name }}
              onPress={() => {
                setTab(name);
                if (name === "ACTIVITY") setActivityVisited(true);
                setCollapsed(name === "ACTIVITY" && activityView.current.offset > 6);
                pager.current?.setPage(index);
              }}
              style={[styles.tab, stackTabs && styles.stackedTab, tab === name && styles.selectedTab]}
            >
              <AppIcon
                name={
                  name === "TRIP"
                    ? "folder"
                    : name === "PERSONAL_INBOX"
                      ? "tray"
                      : "list.bullet"
                }
                color={tab === name ? colors.accent : colors.textSecondary}
                size={20}
              />
              <UiText style={[styles.tabText, tab === name && styles.selectedText]}>
                {t(tabKey[name])}
              </UiText>
            </Pressable>
          ))}
        </View>
      ) : null}
      {principal === undefined ? (
        <UiText style={styles.message}>{t("common.loading")}</UiText>
      ) : !accountId && !localScope ? (
        signIn
      ) : searchOnly ? (
        accountId ? (
          <DocumentDirectory
            accountId={accountId}
            tripId={tripId}
            generation={generation}
            scope={tab === "PERSONAL_INBOX" ? "PERSONAL_INBOX" : "TRIP"}
            visible={focused}
            isCurrent={active}
            searchOnly
            hostedDetail={!!onBack}
            onScrollOffset={() => {}}
          />
        ) : signIn
      ) : (
        <PagerView
          ref={pager}
          style={styles.body}
          initialPage={tabs.indexOf(tab)}
          onPageSelected={(event) => {
            setTab(tabs[event.nativeEvent.position]);
            if (tabs[event.nativeEvent.position] === "ACTIVITY") setActivityVisited(true);
            setCollapsed(
              tabs[event.nativeEvent.position] === "ACTIVITY" &&
                activityView.current.offset > 6,
            );
          }}
        >
          {tabs.map((name) => (
            <View key={name} style={styles.body} collapsable={false}>
              {name === "ACTIVITY" ? (
                activityVisited ? (
                  <CaptureActivity
                    focused={focused && tab === name}
                    directory={{
                      tripNames: activityTripNames,
                      source: activitySource,
                      status: activityStatus,
                      onFilter: (source, status) => {
                        setActivitySource(source);
                        setActivityStatus(status);
                      },
                      view: activityView,
                      chooser: activityChooser,
                      collapsed,
                      onSourceChange: setActivitySource,
                      onFilterTouch: focused && tab === name ? onFilterTouch : undefined,
                      onScroll: (offset) => {
                        if (tab === "ACTIVITY") setCollapsed(offset > 6);
                      },
                    }}
                    expectedAccountId={localScope?.accountId ?? accountId ?? undefined}
                    localScope={localScope}
                    isCurrent={active}
                    onOpenJob={(jobId) => {
                      if (active())
                        router.push({ pathname: "/import-plans", params: { jobId } });
                    }}
                    onHide={onClose}
                    onReturn={() => {
                      setTab("TRIP");
                      pager.current?.setPage(0);
                    }}
                  />
                ) : null
              ) : !accountId ? signIn : (
                <>
                  {name === "TRIP" && !collapsed ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("documents.chooseTrip")}
                      style={styles.context}
                      onPress={() => void pickTrip()}
                    >
                      <UiText style={styles.title}>
                        {tripName ?? t("documents.chooseTrip")}
                      </UiText>
                      <AppIcon
                        name="chevron.down"
                        color={colors.textSecondary}
                        size={14}
                      />
                    </Pressable>
                  ) : null}
                  {name === "TRIP" && !tripId ? (
                    <UiText style={styles.message}>{t("documents.chooseTrip")}</UiText>
                  ) : (
                    <DocumentDirectory
                      key={`${accountId}:${name}:${name === "TRIP" ? tripId : ""}`}
                      accountId={accountId}
                      tripId={name === "TRIP" ? tripId : null}
                      generation={generation}
                      scope={name}
                      hostedDetail
                      addedFileVersion={addedFileVersion}
                      bottomPadding={
                        tab === name && canAddFiles
                          ? visual.bottomShell.height + visual.space.heading
                          : 0
                      }
                      visible={focused && tab === name}
                      isCurrent={() => active() && tab === name}
                      onFilterTouch={focused && tab === name ? onFilterTouch : undefined}
                      onScrollOffset={(offset, distance, dragging) => {
                        if (tab === name)
                          setCollapsed((value) =>
                            documentChromeAfterScroll(value, offset, distance, dragging),
                          );
                      }}
                    />
                  )}
                </>
              )}
            </View>
          ))}
        </PagerView>
      )}
      {!searchOnly && canAddFiles ? (
        <UiGlassSurface
          style={[
            styles.addFiles,
            {
              bottom: visual.space.heading,
              right: visual.space.page,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("capture.files")}
            accessibilityState={{ disabled: addingFile }}
            disabled={addingFile}
            onPress={() => void addFile()}
            style={styles.addFilesTarget}
          >
            <AppIcon
              name="plus"
              size={visual.bottomShell.icon}
              color={addingFile ? colors.textSecondary : colors.accent}
            />
          </Pressable>
        </UiGlassSurface>
      ) : null}
      <Modal
        visible={choosing && focused && generation === getAccountGeneration()}
        presentationStyle="pageSheet"
        animationType="slide"
        onRequestClose={() => setChoosing(false)}
      >
        <SafeAreaView edges={["bottom"]} style={styles.body}>
          <SheetHeader
            category="picker"
            title={t("documents.chooseTrip")}
            onLeft={() => setChoosing(false)}
          />
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
          >
            {chooseError ? (
              <UiText style={styles.title} accessibilityRole="alert">
                {t("importDocuments.unavailable")}
              </UiText>
            ) : (
              choices.map((trip) => (
                <TripChoiceRow
                  key={trip.id}
                  title={trip.name}
                  selected={trip.id === tripId}
                  onPress={() => {
                    if (!active()) return;
                    selectTrip(trip);
                  }}
                />
              ))
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );

  if (searchOnly) {
    if (onBack) {
      return (
        <SheetRoutePanel title={t("documents.searchTitle")} onBack={onBack} ownsScroll>
          {content}
        </SheetRoutePanel>
      );
    }
    return (
      <>
        <Stack.Screen
          options={{
            title: t("documents.searchTitle"),
            headerShown: true,
            headerBackVisible: true,
          }}
        />
        {content}
      </>
    );
  }

  return (
    <SheetRoutePanel
      title={t(tab === "ACTIVITY" && collapsed ? "documents.activityTab" : "tripHome.documents")}
      action={searchAction}
      ownsScroll
    >
      {content}
    </SheetRoutePanel>
  );
}
function DocumentDirectory({
  accountId,
  tripId,
  generation,
  scope,
  isCurrent,
  visible,
  onFilterTouch,
  onScrollOffset,
  searchOnly = false,
  hostedDetail = false,
  addedFileVersion = 0,
  bottomPadding = 0,
}: {
  accountId: string;
  tripId: string | null;
  generation: number;
  scope: "TRIP" | "PERSONAL_INBOX";
  isCurrent(): boolean;
  visible: boolean;
  onFilterTouch?(touching: boolean): void;
  onScrollOffset(offset: number, distance: number, dragging: boolean): void;
  searchOnly?: boolean;
  hostedDetail?: boolean;
  addedFileVersion?: number;
  bottomPadding?: number;
}) {
  const navigation = useNavigation();
  const styles = useThemedStyles(createStyles),
    colors = useUiTheme();
  const [rows, setRows] = useState<DocumentListEntry[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<"DENIED" | "OFFLINE_UNKNOWN" | "FAILED" | null>(null);
  const [format, setFormat] = useState<DocumentFormat>("ALL"),
    [limit, setLimit] = useState(30),
    [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(0),
    [hasMore, setHasMore] = useState(false);
  const network = useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const pages = useRef(
    new Map<
      string,
      {
        rows: import("@/data/repositories/importDocumentsRepository").ImportDocument[];
        before?: { recordedAt: string; captureId: string };
        done: boolean;
        page: number;
      }
    >(),
  );
  const pagingKey = useRef("");
  const searching = searchOnly;
  const [query, setQuery] = useState("");
  const [facets, setFacets] = useState<DocumentSearchFilters>({});
  const [filtering, setFiltering] = useState(false);
  const filterInvocation = useRef<string>(undefined);
  const filterOwner = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    filterOwner.current = Symbol();
    return () => {
      filterOwner.current = null;
      releaseDocumentSearchFilters(filterInvocation.current);
    };
  }, [accountId, generation, tripId]);
  const [searchScope, setSearchScope] = useState<"TRIP" | "PERSONAL_INBOX" | "ALL">(
    scope,
  );
  const current = useRef(isCurrent);
  useLayoutEffect(() => {
    current.current = isCurrent;
  }, [isCurrent]);
  const alive = useRef(true);
  const scrollOffset = useRef(0);
  const dragStart = useRef<number | null>(null);
  const list = useRef<ScrollView>(null);
  const active = useCallback(
    () => alive.current && generation === getAccountGeneration() && current.current(),
    [generation],
  );
  const [accessVersion, setAccessVersion] = useState(0);
  const accessRevision = useRef(0);
  const directory = searching ? searchScope : scope;
  const accessScope = useMemo(
    () => Symbol(),
    [generation, accountId, tripId, directory, accessVersion],
  );
  const readScope = useMemo(() => Symbol(), [visible, accessScope]);
  const currentReadScope = useRef(readScope);
  useLayoutEffect(() => {
    currentReadScope.current = readScope;
  }, [readScope]);
  const [qualifiedRead, setQualifiedRead] = useState<{ readScope: symbol; accessScope: symbol }>();
  const rowsQualified = qualifiedRead?.readScope === readScope;
  const showRows = showDocumentDirectoryRows(
    visible, rowsQualified, qualifiedRead?.accessScope, accessScope,
  );
  useLayoutEffect(
    () => subscribeLedgerOperationalSyncCompletion((event) => {
      if (event.generation !== generation || event.accountId !== accountId) return;
      const affectsDirectory = directory === "ALL"
        ? event.journeyIds.length > 0
        : directory === "TRIP" && tripId !== null && event.journeyIds.includes(tripId);
      if (!affectsDirectory) return;
      accessRevision.current++;
      setAccessVersion(accessRevision.current);
    }),
    [accountId, generation, directory, tripId],
  );
  useEffect(() => {
    if (!visible || scope !== "PERSONAL_INBOX" ||
        process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX !== "1" ||
        process.env.EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT !== accountId) return;
    // A blurred detail can publish a cache copy or apply a newer snapshot.
    pages.current.clear();
    if (offline) return;
    let canceled = false;
    let stop: (() => void) | undefined;
    void import("@/data/operations/defaultImportDocuments")
      .then(({ observePersonalDocuments }) => {
        if (canceled || !active()) return;
        stop = observePersonalDocuments({ accountId, generation, tripId: "" }, () => {
          if (active()) setRefresh((v) => v + 1);
        });
      }).catch(() => undefined);
    return () => { canceled = true; stop?.(); };
  }, [visible, offline, scope, accountId, generation, active, addedFileVersion]);
  useEffect(() => {
    alive.current = true;
    if (!visible) return;
    let canceled = false;
    const valid = () => !canceled && active() && readScope === currentReadScope.current && accessVersion === accessRevision.current;
    void (async () => {
      await Promise.resolve();
      if (!valid()) return;
      setLoading(true);
      setError(null);
      const { getDefaultImportDocumentsRepository } =
        await import("@/data/operations/defaultImportDocuments");
      const context = await captureAccountRequestContext(
        tripId ?? "",
        requireActiveUserId,
      );
      if (!valid() || context.accountId !== accountId) return;
      const repository = await getDefaultImportDocumentsRepository();
      const readDirectory = async (directoryTrip: string | null, title?: string) => {
        const directoryScope = directoryTrip ? "TRIP" : "PERSONAL_INBOX";
        const context = await captureAccountRequestContext(
          directoryTrip ?? "",
          requireActiveUserId,
        );
        if (!valid() || context.accountId !== accountId) return [];
        const cacheKey = `${accountId}:${generation}:${tripId}:${scope}:${searching}:${searchScope}:${refresh}:${addedFileVersion}`;
        if (pagingKey.current !== cacheKey) {
          pages.current.clear();
          pagingKey.current = cacheKey;
        }
        const key = directoryTrip ?? "PERSONAL_INBOX";
        const cached = pages.current.get(key) ?? { rows: [], done: false, page: -1 };
        const privateAccessLost = (error: unknown) =>
          directoryTrip && error instanceof Error && error.message === "DOCUMENTS_TRIP_ACCESS";
        if (!cached.done && cached.page !== page) {
          try {
            const next = await repository.list(context, directoryScope, {
              limit: 30,
              before: cached.before,
              includeText: searching,
            });
            if (!valid()) return [];
            cached.rows = [
              ...cached.rows,
              ...next.filter(
                (row) => !cached.rows.some((old) => old.captureId === row.captureId),
              ),
            ];
            cached.before = next.at(-1) ?? cached.before;
            cached.done = next.length < 30;
            cached.page = page;
          } catch (error) {
            if (!privateAccessLost(error)) throw error;
            if (!valid()) return [];
            cached.rows = [];
            cached.page = -1;
            cached.before = undefined;
          }
          if (!valid()) return [];
          pages.current.set(key, cached);
        }
        const originals: DocumentListEntry[] = [];
        if (directoryTrip) {
          const { localItemImportOriginals } =
            await import("@/data/operations/localItemImportOriginals");
          const reader = await localItemImportOriginals(
            directoryTrip,
            undefined,
            generation,
          );
          originals.push(
            ...(await reader.metadata()).map((doc) => ({
              ...doc,
              origin: "CORE" as const,
            })),
          );
        }
        if (!valid()) return [];
        // Core and retained Capture have independent read authority.
        if (cached.rows.length) {
          try {
            await repository.assertDirectoryAccess(context, directoryScope);
          } catch (error) {
            if (!privateAccessLost(error)) throw error;
            if (!valid()) return [];
            pages.current.delete(key);
            cached.rows = [];
          }
        }
        if (!valid()) return [];
        return mergeDocumentRows(
          originals,
          cached.rows.map((doc) => captureDocumentRow(doc, t("capture.ai.submittedText"))),
        ).map((row) => ({ ...row, tripId: directoryTrip, tripTitle: title }));
      };
      let result: DocumentListEntry[];
      if (directory === "ALL") {
        result = await readDirectory(null);
        const trips = await listCaptureTripPriors({ accountId, generation });
        for (const trip of trips) {
          if (!valid()) return;
          result.push(...(await readDirectory(trip.id, trip.name)));
        }
      } else result = await readDirectory(directory === "TRIP" ? tripId : null);
      if (valid()) {
        setQualifiedRead({ readScope, accessScope });
        setHasMore([...pages.current.values()].some((entry) => !entry.done));
        setRows(
          result.sort(
            (a, b) =>
              (b.recordedAt ?? "").localeCompare(a.recordedAt ?? "") ||
              b.id.localeCompare(a.id),
          ),
        );
      }
    })()
      .catch((error) => {
        if (valid()) setError(documentReadFailure(error, offline));
      })
      .finally(() => {
        if (valid()) setLoading(false);
      });
    return () => {
      canceled = true;
    };
  }, [
    accountId,
    tripId,
    generation,
    scope,
    visible,
    directory,
    readScope,
    accessScope,
    accessVersion,
    refresh,
    addedFileVersion,
    active,
    searching,
    searchScope,
    page,
    offline,
  ]);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const openingOriginal = useRef(false);
  const openDetail = (entry: DocumentListEntry, information = false) => {
    if (!active() || !rowsQualified || readScope !== currentReadScope.current || accessVersion !== accessRevision.current) return;
    const params = {
      documentId: entry.id,
      origin: entry.origin,
      tripId: entry.tripId === undefined ? (tripId ?? "") : (entry.tripId ?? ""),
      ...(entry.captureId ? { captureId: entry.captureId } : {}),
    };
    if (information && openHostedDocumentInformation(params)) return;
    if (!information && hostedDetail && isNativeDocumentPreviewMedia(entry.mediaType)) {
      router.push({ pathname: "/documents/detail", params: { ...params, originGeneration: String(generation) } });
      return;
    }
    if (!information && entry.origin === "CAPTURE" && entry.localAvailable &&
        documentFormat(entry) === "FILE") {
      if (openingOriginal.current || !navigation.isFocused()) return;
      openingOriginal.current = true;
      const valid = () => navigation.isFocused() && active() && readScope === currentReadScope.current &&
        accessVersion === accessRevision.current;
      void (async () => {
        const context = await captureAccountRequestContext(params.tripId, requireActiveUserId);
        if (!valid() || context.accountId !== accountId) return;
        const [{ getDefaultImportDocumentsRepository }, { shareImportOriginal }] = await Promise.all([
          import("@/data/operations/defaultImportDocuments"),
          import("@/native/importOriginalPreview"),
        ]);
        if (!valid()) return;
        const retained = await (await getDefaultImportDocumentsRepository()).original(
          context, params.tripId ? "TRIP" : "PERSONAL_INBOX", entry.id,
        );
        if (valid()) await shareImportOriginal(retained, valid);
      })().catch(() => {
        if (valid()) Alert.alert(t("documents.originalOpenFailed"));
      }).finally(() => {
        openingOriginal.current = false;
      });
      return;
    }
    router.push({
      pathname: "/document-detail",
      params: { ...params, ...(information ? { information: "true" } : {}) },
    });
  };
  const more = () => {
    if (!active() || loading) return;
    setLimit((value) => value + 30);
    if (hasMore) setPage((value) => value + 1);
  };
  const groups = searchDocumentRows(
    filterDocumentSearch(filterDocumentRows(rows, format), searching ? facets : {}),
    searching ? query : "",
  );
  const filtered = groups.map((group) => group[0]);
  const centerEmpty = !searchOnly && !loading && !error && !hasMore && !filtered.length;
  return (
    <View style={styles.body}>
      {searchOnly ? (
        <>
          {hostedDocumentsTripPickerEnabled ? (
            <Stack.Toolbar placement="right">
              <Stack.Toolbar.Button
                icon="line.3.horizontal.decrease"
                accessibilityLabel={t("documents.searchFilters")}
                onPress={() => {
                  if (!active()) return;
                  Keyboard.dismiss();
                  const owner = filterOwner.current;
                  if (!owner || readDocumentSearchFilters(filterInvocation.current)) return;
                  const invocation = openDocumentSearchFilters({
                    generation,
                    initial: facets,
                    isCurrent: () => filterOwner.current === owner,
                    apply: setFacets,
                  });
                  filterInvocation.current = invocation;
                  router.push({ pathname: "/documents-search-filters", params: { invocation } });
                }}
              />
            </Stack.Toolbar>
          ) : null}
          <View style={styles.search}>
            <UiTextInput
              accessibilityLabel={t("documents.search")}
              placeholder={t("documents.search")}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              clearButtonMode="while-editing"
              returnKeyType="search"
            />
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterContent}
            >
              {(["TRIP", "PERSONAL_INBOX", "ALL"] as const)
                .filter((choice) => choice !== "TRIP" || tripId)
                .map((choice) => (
                  <UiChoiceChip
                    key={choice}
                    label={t(
                      choice === "TRIP"
                        ? "documents.searchTrip"
                        : choice === "ALL"
                          ? "documents.searchAll"
                          : "documents.searchInbox",
                    )}
                    selected={searchScope === choice}
                    onPress={() => {
                      setSearchScope(choice);
                      setLimit(30);
                    }}
                  />
                ))}
            </ScrollView>
            {!hostedDocumentsTripPickerEnabled ? (
              <UiButton
                variant="text"
                label={t("documents.searchFilters")}
                onPress={() => setFiltering(true)}
              />
            ) : null}
          </View>
        </>
      ) : null}
      <Modal
        visible={filtering && visible}
        presentationStyle="pageSheet"
        animationType="slide"
        onRequestClose={() => setFiltering(false)}
      >
        <SafeAreaView edges={["bottom"]} style={styles.body}>
          <SheetHeader
            category="picker"
            title={t("documents.searchFilters")}
            onLeft={() => setFiltering(false)}
          />
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            <DocumentSearchFilterFields facets={facets} setFacets={setFacets} />
            <UiButton label={t("common.done")} onPress={() => setFiltering(false)} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
      <UiFilterChipRow onTouching={onFilterTouch}>
        {filters
          .filter((filter) => scope === "TRIP" || filter !== "PRIVATE")
          .map((filter) => (
            <UiChoiceChip
              key={filter}
              compact
              label={t(filterKey[filter])}
              selected={format === filter}
              onPress={() => {
                setFormat(filter);
                setLimit(30);
              }}
            />
          ))}
      </UiFilterChipRow>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.list,
          centerEmpty && styles.emptyContent,
          bottomPadding > 0 && { paddingBottom: bottomPadding + visual.space.section },
        ]}
        ref={list}
        onLayout={() =>
          list.current?.scrollTo({ y: scrollOffset.current, animated: false })
        }
        alwaysBounceVertical
        onScrollBeginDrag={(event) => {
          dragStart.current = event.nativeEvent.contentOffset.y;
        }}
        onScrollEndDrag={() => {
          dragStart.current = null;
        }}
        onScrollToTop={() => onScrollOffset(0, -10, true)}
        onScroll={(event) => {
          scrollOffset.current = event.nativeEvent.contentOffset.y;
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          if (
            contentOffset.y > 0 &&
            contentSize.height - layoutMeasurement.height - contentOffset.y < 180 &&
            (hasMore || filtered.length > limit)
          )
            more();
          onScrollOffset(
            scrollOffset.current,
            dragStart.current === null ? 0 : scrollOffset.current - dragStart.current,
            dragStart.current !== null,
          );
        }}
        scrollEventThrottle={32}
      >
        {!visible && !showRows ? null : loading && !rows.length ? (
          <UiText style={styles.message}>{t("importDocuments.loading")}</UiText>
        ) : error ? (
          <View style={styles.content}>
            <UiText style={styles.title} accessibilityRole="alert">
              {t(
                error === "DENIED"
                  ? "documents.denied"
                  : error === "OFFLINE_UNKNOWN"
                    ? "documents.offlineUnknown"
                    : "documents.readFailed",
              )}
            </UiText>
            <UiButton
              variant="text"
              label={t("capture.activityRefresh")}
              onPress={() => setRefresh(refresh + 1)}
            />
          </View>
        ) : !showRows ? (
          <UiText style={styles.message}>{t("importDocuments.loading")}</UiText>
        ) : centerEmpty ? (
          <UiEmptyMessage>{t("importDocuments.empty")}</UiEmptyMessage>
        ) : !filtered.length ? (
          <UiText style={styles.message}>
            {t(hasMore ? "documents.searchPartial" : "importDocuments.empty")}
          </UiText>
        ) : (
          filtered.slice(0, limit).map((entry) => (
            <View
              key={`${entry.origin}:${entry.id}`}
              style={styles.row}
              pointerEvents={rowsQualified ? "auto" : "none"}
              accessibilityElementsHidden={!rowsQualified}
              importantForAccessibility={rowsQualified ? "auto" : "no-hide-descendants"}
            >
              <Pressable
                style={styles.rowMain}
                accessibilityRole="button"
                accessibilityLabel={entry.origin === "CORE"
                    ? coreDocumentDisplayTitle(entry, t("capture.ai.submittedText"))
                    : entry.title}
                onPress={() => {
                  if (active()) {
                    openDetail(entry);
                  }
                }}
              >
                <View style={styles.icon}>
                  <AppIcon
                    name={icons[documentFormat(entry)]}
                    size={22}
                    color={colors.textSecondary}
                  />
                  <View style={styles.privacy}>
                    <AppIcon
                      name={
                        entry.visibility === "GROUP"
                          ? "person.2"
                          : entry.visibility === "SELECTED_PERSONS"
                            ? "person"
                            : "lock"
                      }
                      size={10}
                      color={colors.textSecondary}
                    />
                  </View>
                </View>
                <View style={styles.rowCopy}>
                  <UiText style={styles.title}>
                    {entry.origin === "CORE"
                    ? coreDocumentDisplayTitle(entry, t("capture.ai.submittedText"))
                    : entry.title}
                  </UiText>
                  <UiText style={styles.meta}>
                    {t("documents.rowMetadata", {
                      format: t(documentFormatLabel[documentFormat(entry)]),
                      size: entry.byteCount != null
                        ? formatDocumentSize(entry.byteCount)
                        : t("documents.sizeUnknown"),
                      date: entry.recordedAt
                        ? formatUiDate(new Date(entry.recordedAt), {
                            month: "short",
                            day: "numeric",
                          })
                        : t("documents.dateUnknown"),
                    })}
                  </UiText>
                  {searching && searchScope === "ALL"
                    ? groups
                        .find((group) => group[0] === entry)
                        ?.map((location) => (
                          <UiButton
                            key={`${location.origin}:${location.tripId}:${location.id}`}
                            variant="text"
                            label={location.tripTitle ?? t("documents.unknownLocation")}
                            onPress={() => {
                              if (active()) openDetail(location);
                            }}
                          />
                        ))
                    : null}
                </View>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("documents.fileInfo")}
                style={styles.more}
                onPress={() => {
                  if (active()) {
                    openDetail(entry, true);
                  }
                }}
              >
                <AppIcon name="ellipsis" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
          ))
        )}
        {rowsQualified && !error && (filtered.length > limit || hasMore) ? (
          <UiButton label={t("capture.activityMore")} variant="text" onPress={more} />
        ) : null}
      </ScrollView>
    </View>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    addFiles: {
      position: "absolute",
      borderRadius: visual.radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.separator,
    },
    addFilesTarget: {
      width: visual.bottomShell.height,
      height: visual.bottomShell.height,
      alignItems: "center",
      justifyContent: "center",
    },
    search: { paddingHorizontal: visual.space.page, paddingVertical: 4, gap: 4 },
    content: { padding: visual.space.page, gap: visual.space.card },
    tabs: {
      flexDirection: "row",
      backgroundColor: colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.separator,
    },
    tab: {
      flex: 1,
      minHeight: 62,
      padding: 8,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      borderBottomWidth: 2,
      borderBottomColor: colors.transparent,
    },
    stackedTabs: { flexDirection: "column" },
    stackedTab: {
      flex: 0,
      minHeight: 44,
      flexDirection: "row",
      justifyContent: "flex-start",
      paddingHorizontal: visual.space.page,
      gap: visual.space.card,
    },
    selectedTab: { borderBottomColor: colors.accent },
    tabText: { ...visual.type.meta, color: colors.textSecondary, flexShrink: 1, textAlign: "center" },
    selectedText: { color: colors.accent },
    context: {
      minHeight: 50,
      paddingHorizontal: visual.space.page,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.surface,
    },
    title: { ...visual.type.row, color: colors.textPrimary, flexShrink: 1 },
    meta: { ...visual.type.meta, color: colors.textSecondary },
    filterContent: { gap: 8, paddingHorizontal: visual.space.page, paddingVertical: 8 },
    list: { paddingBottom: visual.space.section },
    emptyContent: { flexGrow: 1 },
    message: { padding: visual.space.page, color: colors.textSecondary },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: visual.space.card,
      padding: visual.space.row,
      minHeight: 76,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.separator,
    },
    rowMain: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: visual.space.card,
      minHeight: 44,
    },
    rowCopy: { flex: 1, gap: 4 },
    more: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
    icon: {
      width: 44,
      height: 44,
      borderRadius: visual.radius.control,
      backgroundColor: colors.controlTrack,
      alignItems: "center",
      justifyContent: "center",
    },
    privacy: {
      position: "absolute",
      right: -2,
      bottom: -2,
      backgroundColor: colors.surface,
      borderRadius: visual.radius.pill,
      padding: 3,
    },
  });
