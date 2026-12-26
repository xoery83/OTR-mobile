import { useCallback, useMemo, useState, useSyncExternalStore, useRef, useEffect, useLayoutEffect } from "react";
import { StyleSheet, View } from "react-native";
import {
  Stack,
  router,
  useFocusEffect,
  useLocalSearchParams,
  useIsFocused,
  useNavigation,
} from "expo-router";
import { useNavigationState, useRoute } from "expo-router/react-navigation";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { localItemImportOriginals } from "@/data/operations/localItemImportOriginals";
import { getDefaultImportDocumentsRepository } from "@/data/operations/defaultImportDocuments";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import {
  publishQualifiedFileInfo,
  readQualifiedFileInfo,
  subscribeQualifiedFileInfo,
} from "./documentFileInfoReadback";
import { openHostedDocumentInformation } from "./openHostedDocumentInformation";
import { CoreDocumentDetail } from "./CoreDocumentDetail";
import { ImportDocumentsPanel } from "./ImportDocumentsPanel";
import {
  captureDocumentRow,
  isNativeDocumentPreviewMedia,
  mergeDocumentRows,
  type DocumentListEntry,
} from "./documentListPresentation";

// Native stack owns Back; only stable identities cross routes, never private snapshots.
export default function DocumentDetailScreen({ informationOnly = false, fileInfoRootKey, hosted }: {
  informationOnly?: boolean;
  fileInfoRootKey?: string;
  hosted?: { fileInfoKey?: string };
} = {}) {
  useUiLocale();
  const colors = useUiTheme();
  const navigation = useNavigation();
  const route = useRoute();
  const fileInfoCoveringDetail = (state: ReturnType<typeof navigation.getState>) => {
    if (!state) return undefined;
    const foreground = state.routes[state.index];
    if (!informationOnly && foreground?.name === "document-file-info" &&
        state.routes[state.index - 1]?.key === route.key) {
      return foreground.key;
    }
  };
  const observedFileInfoKey = useNavigationState(fileInfoCoveringDetail);
  const params = useLocalSearchParams<{
    tripId?: string;
    documentId?: string;
    origin?: string;
    captureId?: string;
    jobId?: string;
    batchId?: string;
    information?: string;
    preview?: string;
    originRouteKey?: string;
  }>();
  const headerTitle = t(params.jobId ? "documents.importBatch" : "documents.documentTitle");
  // Stack.Screen reapplies options when their reference changes, including during preview focus updates.
  const headerOptions = useMemo(() => ({
    headerShown: true,
    title: headerTitle,
    headerBackVisible: true,
  }), [headerTitle]);
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const focused = useIsFocused();
  const isHosted = hosted !== undefined;
  // Focus can change before the navigation-state subscription sees the new root.
  const fileInfoKey = hosted ? hosted.fileInfoKey
    : focused ? observedFileInfoKey : fileInfoCoveringDetail(navigation.getState());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [loaded, setLoaded] = useState<{
    scope: string;
    entry: DocumentListEntry;
    accountId: string;
  } | null>(null);
  const [error, setError] = useState(false);
  const tripId = typeof params.tripId === "string" ? params.tripId : "";
  const id = typeof params.documentId === "string" ? params.documentId : "";
  const scope = JSON.stringify([generation, tripId, id, params.origin, params.captureId]);
  const deniedScope = useRef<string | undefined>(undefined);
  const previewedScope = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!tripId) return;
    let alive = true;
    // File Information can keep this route mounted as a blurred backdrop.
    const stop = subscribeLedgerOperationalSyncCompletion(({ accountId, generation: observed, journeyIds }) => {
      const current = () => alive && generation === getAccountGeneration() && deniedScope.current !== scope;
      if (observed !== generation || !journeyIds.includes(tripId) || !current()) return;
      void (async () => {
        if (await requireActiveUserId() !== accountId || !current()) return;
        const reader = await readLocalTripDiscoveryRepository();
        const revoked = await reader.readRevokedTripIds({ accountId, generation });
        if (!current() || !revoked.has(tripId)) return;
        deniedScope.current = scope;
        setLoaded(null);
        setError(true);
      })().catch(() => undefined);
    });
    return () => {
      alive = false;
      stop();
    };
  }, [generation, scope, tripId]);
  useFocusEffect(
    useCallback(() => {
      if (deniedScope.current === scope) return;
      let alive = true;
      const current = () => alive && generation === getAccountGeneration() && deniedScope.current !== scope;
      setError(false);
      void (async () => {
        const context = await captureAccountRequestContext(tripId, requireActiveUserId);
        if (!current()) return;
        let document: DocumentListEntry | undefined;
        if (params.origin === "CAPTURE") {
          const repo = await getDefaultImportDocumentsRepository();
          const retained = await repo.read(
            context,
            tripId ? "TRIP" : "PERSONAL_INBOX",
            id,
          );
          document = {
            ...captureDocumentRow(retained, t("capture.ai.submittedText")),
            tripId: tripId || null,
          };
        } else if (tripId) {
          const reader = await localItemImportOriginals(tripId, undefined, generation);
          const row = (await reader.metadata()).find((row) => row.id === id);
          if (row) document = { ...row, origin: "CORE", tripId };
          if (document && typeof params.captureId === "string") {
            try {
              const retained = await (
                await getDefaultImportDocumentsRepository()
              ).read(context, "TRIP", params.captureId);
              document = mergeDocumentRows(
                [document],
                [captureDocumentRow(retained, t("capture.ai.submittedText"))],
              )[0];
            } catch {
              /* Canonical metadata remains readable without a retained Capture. */
            }
          }
        }
        if (!document || (isHosted && !isNativeDocumentPreviewMedia(document.mediaType)))
          throw Error("DOCUMENT_ACCESS_CHANGED");
        if (current()) {
          setLoaded({ scope, accountId: context.accountId, entry: document });
        }
      })().catch(() => {
        if (current()) {
          setLoaded(null);
          setError(true);
        }
      });
      return () => {
        alive = false;
      };
    }, [generation, id, tripId, params.origin, params.captureId, scope, isHosted]),
  );
  const loadedScope = loaded?.scope === scope && generation === getAccountGeneration() ? loaded : null;
  const entry = loadedScope?.entry;
  const accountId = loadedScope?.accountId;
  const ownerRouteKey = informationOnly ? params.originRouteKey : route.key;
  const informationScope = JSON.stringify([ownerRouteKey, generation, tripId, id, entry?.origin, params.captureId]);
  const qualifiedCover = useSyncExternalStore(subscribeQualifiedFileInfo, () =>
    readQualifiedFileInfo(fileInfoKey, informationScope),
  );
  const verifyInformation = useCallback(() => {
    if (informationOnly && fileInfoRootKey && ownerRouteKey && focused && loadedScope &&
        deniedScope.current !== scope) {
      return publishQualifiedFileInfo(fileInfoRootKey, informationScope);
    }
  }, [informationOnly, fileInfoRootKey, ownerRouteKey, focused, loadedScope, scope, informationScope]);
  const showBackdrop = qualifiedCover && Boolean(loadedScope);
  const visible = focused || showBackdrop;
  const current = () => mounted.current && focused && Boolean(loadedScope) &&
    navigation.isFocused() && generation === getAccountGeneration() && deniedScope.current !== scope;
  // The detail body can unmount while its native route remains in the stack.
  const claimInitialPreview = () => {
    if (informationOnly || params.preview !== "1" || !current() || previewedScope.current === scope)
      return false;
    previewedScope.current = scope;
    return true;
  };
  const openInformation = () => current() && Boolean(entry) && openHostedDocumentInformation({
    documentId: id,
    tripId,
    origin: entry?.origin,
    captureId: params.captureId,
    originRouteKey: route.key,
  });
  return (
    <View
      style={[
        !informationOnly && { flex: 1, backgroundColor: colors.background },
        !visible && styles.hidden,
      ]}
      accessibilityElementsHidden={!focused}
      importantForAccessibility={focused ? "auto" : "no-hide-descendants"}
      pointerEvents={focused ? "auto" : "none"}
    >
      {!informationOnly && !hosted ? <Stack.Screen options={headerOptions} /> : null}
      {!(focused || (loadedScope && (fileInfoKey || isHosted))) ? null : entry?.origin === "CORE" && tripId ? (
        <CoreDocumentDetail
          key={`${generation}:${tripId}:${id}:${params.jobId ?? ""}`}
          entry={entry}
          tripId={tripId}
          generation={generation}
          isCurrent={current}
          batchJobId={params.jobId}
          batchId={params.batchId}
          informationInitially={params.information === "true"}
          informationOnly={informationOnly}
          claimInitialPreview={claimInitialPreview}
          onInformationVerified={informationOnly ? verifyInformation : undefined}
          openInformation={openInformation}
        />
      ) : entry && accountId ? (
        <ImportDocumentsPanel
          key={scope}
          accountId={accountId}
          tripId={tripId || null}
          scope={tripId ? "TRIP" : "PERSONAL_INBOX"}
          captureId={id}
          showHistoricalLinks={false}
          showBackdrop={showBackdrop}
          detailActions
          informationInitially={params.information === "true"}
          informationOnly={informationOnly}
          claimInitialPreview={claimInitialPreview}
          onInformationVerified={informationOnly ? verifyInformation : undefined}
          openInformation={openInformation}
          isCurrent={current}
          onOpenDocument={(documentId) => {
            if (current())
              router.push({
                pathname: "/document-detail",
                params: { documentId, origin: "CAPTURE", tripId },
              });
          }}
          onOpenActivity={(jobId) => {
            if (current())
              router.push({ pathname: "/import-plans", params: { jobId, tripId } });
          }}
        />
      ) : (
        <UiText style={informationOnly ? styles.infoStatus : undefined} accessibilityRole={error ? "alert" : undefined}>
          {t(error ? "documents.denied" : "common.loading")}
        </UiText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { display: "none" },
  infoStatus: { padding: visual.space.page },
});
