import { uploadPath } from "./attachments/native";
import { accountDeletionBodyRejection } from "./accountDeletion";
import { accountDeletionPath } from "../../src/data/api/accountDeletionContracts";
import { aiFormDevKey, createAiFormProvider } from "./aiFormProvider";
import { aiFormPath } from "./aiFormProviderContracts";
import { Readable } from "node:stream";
import { universalV3IntakePath } from "./universalV3Intake";
import { UNIVERSAL_PREPARE_MAX_BODY_BYTES } from "../../src/data/api/universalImportContracts";
import { mcpIngressBodyLimit } from "./mcpIngress";
import { loadMcpQaRuntime } from "./mcpQaRuntime";
import { guestAdoptionBodyLimit } from "./guestAdoptionHttp";
import { createAccountProfileBootstrapPort } from "./accountProfileBootstrap";
import { createServer } from "node:http";
import { tripInvitationBrandPath } from "./tripInvitationLanding";
import { tripInvitationPreviewLimit, tripInvitationPreviewPath } from "./tripInvitationPreview";
import { brandedTripInvitationPath, compactTripInvitationPath, tripInvitationAssociationPath, tripInvitationPath } from "../../src/domain/trip/tripInvitationLink";

import { z } from "zod";

import { createDevBackendHandler, type BackendDependencies } from "./app";
import { createSupabaseDevGateway } from "./supabaseGateway";
import { createReceiptOcrProvider } from "./receiptOcrProvider";
import { initializeDevFlightLiveHost } from "./flightLiveHost";
import { loadDevPublicationCatalog } from "./tripPublicationCatalogRuntime";
import type { PublicationCatalogConnection } from "./tripPublicationCatalogRead";
import { createRateDemandScanner } from "./rateDemandScanner";

const currencyRecoveryHealthMaxAgeMs = 360_000;

const environmentSchema = z
  .object({
    OTR_DEV_BACKEND_NETWORK_MODE: z.enum(["bridge", "host"]).default("bridge"),
    OTR_DEV_BACKEND_BIND_ADDRESS: z.string().optional(),
    OTR_DEV_SUPABASE_URL: z.url(),
    OTR_DEV_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
    OTR_DEV_SUPABASE_SECRET_KEY: z.string().min(1),
    OTR_DEV_BACKEND_PORT: z.coerce.number().int().positive().default(8787),
    OTR_DEV_BACKEND_ATTACHMENT_STANDBY: z.enum(["0", "1"]).default("0"),
    OTR_DEV_RECEIPT_OCR_ACCEPTANCE_FIXTURE: z.enum(["0", "1"]).default("0"),
    OTR_DEV_MCP_CURRENCY_RECOVERY: z.enum(["0", "1"]).default("0"),
  })
  .superRefine((environment, context) => {
    const hostMode = environment.OTR_DEV_BACKEND_NETWORK_MODE === "host";
    const address = hostMode ? "127.0.0.1" : "0.0.0.0";
    if (
      environment.OTR_DEV_BACKEND_BIND_ADDRESS !== address &&
      (hostMode || environment.OTR_DEV_BACKEND_BIND_ADDRESS !== undefined)
    ) {
      context.addIssue({
        code: "custom",
        path: ["OTR_DEV_BACKEND_BIND_ADDRESS"],
        message: `Expected exact ${address} for the selected DEV network mode.`,
      });
    }
    const standby = environment.OTR_DEV_BACKEND_ATTACHMENT_STANDBY === "1";
    if (
      standby &&
      (!hostMode ||
        environment.OTR_DEV_BACKEND_PORT !== 8788 ||
        environment.OTR_DEV_SUPABASE_URL !== "https://tuqigdxrvrerfewsxqgm.supabase.co" ||
        environment.OTR_DEV_MCP_CURRENCY_RECOVERY === "1")
    ) {
      context.addIssue({
        code: "custom",
        path: ["OTR_DEV_BACKEND_ATTACHMENT_STANDBY"],
        message: "Attachment standby requires Shared DEV host mode on port 8788.",
      });
    }
    if (!standby && !hostMode && environment.OTR_DEV_BACKEND_PORT === 8788) {
      context.addIssue({
        code: "custom",
        path: ["OTR_DEV_BACKEND_PORT"],
        message: "Port 8788 is reserved for the loopback attachment standby.",
      });
    }
    if (!standby && hostMode && environment.OTR_DEV_BACKEND_PORT !== 8787) {
      context.addIssue({
        code: "custom",
        path: ["OTR_DEV_BACKEND_PORT"],
        message: "DEV host mode requires port 8787.",
      });
    }
  });

function isAttachmentStandbyRequest(
  trips: readonly string[],
  method: string | undefined,
  path: string,
) {
  if (method === "GET" && path === "/health") return true;
  const route = /^\/v2\/trips\/([^/]+)(\/.*)$/.exec(path);
  if (!route || !trips.includes(route[1])) return false;
  const upload = uploadPath.exec(path);
  if (upload) {
    if (upload[4] === "content") return method === "PUT";
    if (upload[4] === "commit") return method === "POST";
    return method === "GET" || method === "POST";
  }
  return method === "GET" &&
    (route[2] === "/core/authorized-version" ||
      route[2] === "/core/collection" ||
      /^\/documents\/[^/]+\/original$/.test(route[2]));
}

export function startDevBackend(
  startOptions: Pick<
    BackendDependencies,
    | "accountContactEmailPort"
    | "accountDeletionPort"
    | "privateAccountProfilePort"
    | "tripCreatePort"
    | "tripPersonCloudCreatePort"
    | "memberClaimPort"
    | "claimResolutionPort"
    | "claimOriginPort"
    | "generalInvitePort"
    | "targetedMemberLinkPort"
    | "tripInvitationPreviewReader"
    | "directedInviteReadPort"
    | "selfTripNicknamePort"
    | "tripMetadataPort"
    | "tripMetadataV2Port"
    | "tripLifecyclePort"
    | "managedTripLifecycleForGrant"
    | "coreConnection"
    | "managedNativeConsent"
    | "managedMcpApprovalConnection"
    | "guestAdoptionRuntime"
    | "documentOriginalReader"
    | "privateAttachmentCandidate"
    | "documentUploads"
    | "captureMaterialCustody"
    | "captureRemoteProcessing"
    | "universalImportPort"
    | "universalV3Intake"
    | "universalV3Execution"
    | "universalRuntimeForRequest"
    | "sourcePdfV4PreparationForRequest"
    | "sourcePngPreparationForRequest"
    | "sourcePdfV2ForRequest"
    | "universalOriginalSourcePort"
    | "flightEnrichmentService"
    | "flightEnrichmentEnabled"
    | "flightEnrichmentAvailable"
  > & {
    attachmentStandbyTrips?: readonly string[];
    publicationCatalogConnection?: PublicationCatalogConnection & {
      close(): Promise<void>;
    };
  } = {},
) {
  const environment = environmentSchema.parse(process.env);
  const standby = environment.OTR_DEV_BACKEND_ATTACHMENT_STANDBY === "1";
  const standbyTrips = startOptions.attachmentStandbyTrips ?? [];
  if (
    standby &&
    (!standbyTrips.length ||
      !standbyTrips.every((trip) => z.uuid().safeParse(trip).success) ||
      !startOptions.documentUploads ||
      !startOptions.documentOriginalReader ||
      !startOptions.coreConnection?.read ||
      startOptions.universalV3Intake)
  )
    throw Error("ATTACHMENT_STANDBY_RUNTIME_UNAVAILABLE");
  // Backend-private, unprovisioned and CLOSED. No HTTP route, polling or provider call.
  if (!standby) void initializeDevFlightLiveHost((key) => process.env[key]).catch(() => {
    console.info(
      JSON.stringify({ level: "warn", event: "dev_flight_host", status: "CLOSED" }),
    );
  });
  let scanner: ReturnType<typeof createRateDemandScanner> | null = null;
  const currencyRecovery = environment.OTR_DEV_MCP_CURRENCY_RECOVERY === "1";
  let lastCurrencyRecoveryScan: number | undefined;
  const publicationCatalogConnection =
    startOptions.publicationCatalogConnection ??
    (standby ? undefined : loadDevPublicationCatalog(
      environment.OTR_DEV_BACKEND_NETWORK_MODE,
      environment.OTR_DEV_SUPABASE_URL,
    ));
  const gateway = createSupabaseDevGateway({
    publicationCatalogConnection,
    url: environment.OTR_DEV_SUPABASE_URL,
    publishableKey: environment.OTR_DEV_SUPABASE_PUBLISHABLE_KEY,
    secretKey: environment.OTR_DEV_SUPABASE_SECRET_KEY,
    receiptOcrProvider: createReceiptOcrProvider(
      environment.OTR_DEV_RECEIPT_OCR_ACCEPTANCE_FIXTURE === "1",
    ),
    onRateDemand: () => scanner?.wake(),
    ...(currencyRecovery && { recoverMcpJourneyCurrencyFollowup: true }),
    onMyLedgerRead: (event) =>
      console.info(
        JSON.stringify({
          level: event.failureClass ? "warn" : "info",
          event: "my_ledger_read",
          ...event,
        }),
      ),
  });
  if (!standby) scanner = createRateDemandScanner(
    () => gateway.acquirePendingRateQuotes!(),
    (event) => {
      if (currencyRecovery)
        lastCurrencyRecoveryScan = event.failureClass || event.journeyCurrencyFollowupWork === undefined
          ? undefined : Date.now();
      console.info(
        JSON.stringify({ level: event.failureClass ? "error" : "info", ...event }),
      );
    },
  );
  const dependencies: BackendDependencies = {
    gateway,
    accountProfileBootstrapPort: createAccountProfileBootstrapPort({
      url: environment.OTR_DEV_SUPABASE_URL,
      publishableKey: environment.OTR_DEV_SUPABASE_PUBLISHABLE_KEY,
    }),
    accountContactEmailPort: startOptions.accountContactEmailPort,
    accountDeletionPort: startOptions.accountDeletionPort,
    privateAccountProfilePort: startOptions.privateAccountProfilePort,
    captureMaterialCustody: startOptions.captureMaterialCustody,
    captureRemoteProcessing: startOptions.captureRemoteProcessing,
    tripCreatePort: startOptions.tripCreatePort,
    tripPersonCloudCreatePort: startOptions.tripPersonCloudCreatePort,
    memberClaimPort: startOptions.memberClaimPort,
    claimResolutionPort: startOptions.claimResolutionPort,
    claimOriginPort: startOptions.claimOriginPort,
    generalInvitePort: startOptions.generalInvitePort,
    targetedMemberLinkPort: startOptions.targetedMemberLinkPort,
    tripInvitationPreviewReader: startOptions.tripInvitationPreviewReader,
    directedInviteReadPort: startOptions.directedInviteReadPort,
    selfTripNicknamePort: startOptions.selfTripNicknamePort,
    tripMetadataPort: startOptions.tripMetadataPort,
    tripMetadataV2Port: startOptions.tripMetadataV2Port,
    tripLifecyclePort: startOptions.tripLifecyclePort,
    managedTripLifecycleForGrant: startOptions.managedTripLifecycleForGrant,
    coreConnection: startOptions.coreConnection,
    managedNativeConsent: startOptions.managedNativeConsent,
    managedMcpApprovalConnection: startOptions.managedMcpApprovalConnection,
    guestAdoptionRuntime: startOptions.guestAdoptionRuntime,
    documentOriginalReader: startOptions.documentOriginalReader,
    privateAttachmentCandidate: startOptions.privateAttachmentCandidate,
    documentUploads: startOptions.documentUploads,
    universalImportPort: startOptions.universalImportPort,
    universalV3Intake: startOptions.universalV3Intake,
    universalV3Execution: startOptions.universalV3Execution,
    universalRuntimeForRequest: startOptions.universalRuntimeForRequest,
    sourcePdfV4PreparationForRequest: startOptions.sourcePdfV4PreparationForRequest,
    sourcePngPreparationForRequest: startOptions.sourcePngPreparationForRequest,
    sourcePdfV2ForRequest: startOptions.sourcePdfV2ForRequest,
    universalOriginalSourcePort: startOptions.universalOriginalSourcePort,
    aiFormProvider:
      process.env.OTR_DEV_AI_FORM_PROVIDER_ENABLED === "1" &&
      new URL(environment.OTR_DEV_SUPABASE_URL).origin ===
        "https://tuqigdxrvrerfewsxqgm.supabase.co" &&
      aiFormDevKey(process.env)
        ? createAiFormProvider({ key: () => aiFormDevKey(process.env) })
        : undefined,
    flightEnrichmentService: startOptions.flightEnrichmentService,
    flightEnrichmentEnabled: startOptions.flightEnrichmentEnabled,
    flightEnrichmentAvailable: startOptions.flightEnrichmentAvailable,
    log(event) {
      console.info(JSON.stringify({ level: "info", event: "request", ...event }));
    },
  };
  const mcpReady = standby ? undefined : loadMcpQaRuntime(
    process.env, gateway, startOptions.coreConnection, undefined, dependencies,
  ).catch(() => { console.info("MCP_QA_RUNTIME_CLOSED"); return undefined; });
  const handle = createDevBackendHandler({
    ...dependencies,
    mcpHttp: async (request, onUnavailable) => (await mcpReady)?.(request, onUnavailable) ?? null,
  });

  const server = createServer(async (incoming, outgoing) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!outgoing.writableFinished) controller.abort();
    };
    outgoing.on("close", onClose);
    try {
      const target = incoming.url ?? "/";
      const loopback = "http://127.0.0.1";
      const incomingUrl = standby ? URL.parse(target, loopback) : new URL(target, loopback);
      if (
        !incomingUrl ||
        (standby &&
          (!target.startsWith("/") ||
            target.startsWith("//") ||
            incomingUrl.origin !== loopback ||
            incomingUrl.hash ||
            (incoming.method === "GET" &&
              (incoming.headers["transfer-encoding"] !== undefined ||
                Number(incoming.headers["content-length"] ?? 0) > 0))))
      ) {
        outgoing.writeHead(400, { "Cache-Control": "private, no-store", Connection: "close" }).end();
        return;
      }
      if (standby && !isAttachmentStandbyRequest(standbyTrips, incoming.method, incomingUrl.pathname)) {
        outgoing.writeHead(404, { "Cache-Control": "private, no-store", Connection: "close" }).end();
        return;
      }
      const invitationLanding = incomingUrl.pathname === tripInvitationPath ||
        incomingUrl.pathname === compactTripInvitationPath ||
        incomingUrl.pathname === brandedTripInvitationPath ||
        incomingUrl.pathname === tripInvitationBrandPath ||
        incomingUrl.pathname === tripInvitationAssociationPath;
      const invitationPreview = incomingUrl.pathname === tripInvitationPreviewPath;
      const accountDeletion = incomingUrl.pathname === accountDeletionPath;
      const deletionRejection = (bytes = 0) => accountDeletion ? accountDeletionBodyRejection(
        incoming.method, incoming.headers["content-length"], incoming.headers["transfer-encoding"], bytes,
      ) : null;
      const rejectDeletion = (status: number) => outgoing.writeHead(status, {
        "Cache-Control": "private, no-store", "Vary": "Authorization",
        "Content-Type": "application/json", "Connection": "close",
      }).end(JSON.stringify({ error: { code: "ACCOUNT_DELETION_INVALID" } }));
      const deletionHeaderStatus = deletionRejection();
      if (deletionHeaderStatus) {
        rejectDeletion(deletionHeaderStatus);
        return;
      }
      const claimResolutionRoute = /^\/v2\/trips\/[^/]+\/(?:targeted-member-link|claim-requests(?:\/.*)?|claim-request-operations(?:\/recovery)?|general-invite-operations(?:\/(?:recovery|delivery))?|claim-origins\/(?:verify|[^/]+\/requests\/[^/]+\/people))$/.test(incomingUrl.pathname);
      const v3 = universalV3IntakePath.exec(incomingUrl.pathname);
      const v3File = incoming.method === "PUT" && !!v3?.[2];
      const aiFormPost = incoming.method === "POST" && aiFormPath.test(incomingUrl.pathname);
      const documentUpload = uploadPath.exec(incomingUrl.pathname);
      const filePut = incoming.method === "PUT" && documentUpload?.[4] === "content";
      if (filePut && Number(incoming.headers["content-length"]) > 10 * 1024 * 1024) {
        outgoing.writeHead(413, { "Cache-Control": "private, no-store", "Connection": "close" }).end();
        return;
      }
      const streamBody = v3File || aiFormPost || filePut;
      const chunks: Buffer[] = [];
      const textSourceRoute =
        /^\/v2\/trips\/[^/]+\/(?:sources\/(?:acquire|runs\/publish)|universal-source-originals\/(?:acquire|result))(?:\?|$)/.test(
          incoming.url ?? "",
        );
      const originalRoute =
        /^\/v2\/trips\/[^/]+\/documents\/[^/]+\/original(?:\?|$)/.test(
          incoming.url ?? "",
        );
      const remoteProcessingRoute =
        /^\/v2\/capture-jobs\/[^/]+\/inputs\/[^/]+\/processing\/[^/]+(?:\?|$)/.test(
          incoming.url ?? "",
        );
      const personCreateRoute =
        /^\/v2\/trips\/[^/]+\/(?:people|person-create-operations\/[^/]+)(?:\?|$)/.test(
          incoming.url ?? "",
        );
      const flightEnrichmentRoute = /^\/v1\/trips\/[^/]+\/flight-enrichment(?:\/capabilities)?$/.test(
        new URL(incoming.url ?? "/", "http://127.0.0.1").pathname,
      );
      const captureMaterialRoute = /^\/v2\/capture-inputs\/[^/]+\/material(?:\?|$)/.test(
        incoming.url ?? "",
      );
      const adoptionLimit = guestAdoptionBodyLimit(
        new URL(incoming.url ?? "/", "http://127.0.0.1").pathname,
      );
      const mcpLimit = mcpIngressBodyLimit(
        new URL(incoming.url ?? "/", "http://127.0.0.1").pathname,
        incoming.method ?? "",
        !!startOptions.managedNativeConsent && process.env.OTR_DEV_MCP_MANAGED_DEV_CONFIG !== undefined,
      );
      const retainedUrl = new URL(incoming.url ?? "/", "http://127.0.0.1");
      const retainedPngGet =
        incoming.method === "GET" &&
        /^\/v2\/import-batches\/[^/]+\/interpretations\/[^/]+$/.test(retainedUrl.pathname) &&
        retainedUrl.searchParams.has("retainedOriginal");
      const universalPrepare = incoming.method === "POST" &&
        /^\/v2\/import-batches\/[^/]+\/interpretations\/prepare$/.test(retainedUrl.pathname);
      let byteCount = 0;
      const bufferedInput = accountDeletion ? incoming.iterator({ destroyOnReturn: false }) : incoming;
      for await (const chunk of streamBody ? [] : bufferedInput) {
        byteCount += chunk.length;
        if (documentUpload && byteCount > 8192) {
          outgoing.writeHead(413, { "Cache-Control": "private, no-store" }).end();
          return;
        }
        const deletionStatus = deletionRejection(byteCount);
        if (deletionStatus) {
          rejectDeletion(deletionStatus);
          return;
        }
        if (invitationPreview && byteCount > tripInvitationPreviewLimit) {
          outgoing.writeHead(413, { "Cache-Control": "private, no-store" }).end();
          return;
        }
        if (invitationLanding && byteCount > 0) {
          outgoing.statusCode = 400;
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end();
          return;
        }
        if (claimResolutionRoute && (byteCount > 8192 || (incoming.method === "GET" && byteCount > 0))) {
          outgoing.statusCode = incoming.method === "GET" ? 400 : 413;
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.setHeader("Vary", "Authorization");
          outgoing.end();
          return;
        }
        if (v3 && byteCount > 65536) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end();
          return;
        }
        if (universalPrepare && byteCount > UNIVERSAL_PREPARE_MAX_BODY_BYTES) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(JSON.stringify({ error: { code: "BODY_LIMIT" } }));
          return;
        }
        if (retainedPngGet && byteCount > 0) {
          outgoing.statusCode = 400;
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.setHeader("Vary", "Authorization");
          outgoing.end();
          return;
        }
        if (flightEnrichmentRoute && byteCount > 8192) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(JSON.stringify({ error: "REQUEST_TOO_LARGE" }));
          return;
        }
        if (mcpLimit !== null && byteCount > mcpLimit) {
          outgoing.statusCode = 413;outgoing.setHeader("Content-Type", "application/json");outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(JSON.stringify({ error: { code: "MCP_REQUEST_SIZE_LIMIT" } }));return;
        }
        if (adoptionLimit !== null && byteCount > adoptionLimit) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(
            JSON.stringify({ error: { code: "GUEST_ADOPTION_REQUEST_INVALID" } }),
          );
          return;
        }
        if (personCreateRoute && (byteCount > 8192 || incoming.method !== "POST")) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(JSON.stringify({ error: { code: "PERSON_CREATE_INVALID" } }));
          return;
        }
        if (originalRoute && byteCount > 0) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(JSON.stringify({ error: { code: "ORIGINAL_UNAVAILABLE" } }));
          return;
        }
        if (textSourceRoute && byteCount > 2097152) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(
            JSON.stringify({
              error: {
                code: "INVALID_SOURCE_COMMAND",
                message: "INVALID_SOURCE_COMMAND",
              },
            }),
          );
          return;
        }
        if (remoteProcessingRoute && (byteCount > 524288 || incoming.method !== "POST")) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(JSON.stringify({ error: { code: "CAPTURE_REMOTE_SIZE_LIMIT" } }));
          return;
        }
        if (captureMaterialRoute && (byteCount > 4194304 || incoming.method !== "PUT")) {
          outgoing.statusCode = 413;
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.setHeader("Cache-Control", "private, no-store");
          outgoing.end(JSON.stringify({ error: { code: "CAPTURE_CUSTODY_SIZE_LIMIT" } }));
          return;
        }
        chunks.push(Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks);
      // For a rejected AI upload, cancel the reader without destroying the response socket.
      const requestBody = aiFormPost || filePut
        ? Readable.from(incoming.iterator({ destroyOnReturn: false }), { objectMode: false })
        : incoming;
      const request = new Request(
        standby ? incomingUrl.href : `http://${incoming.headers.host ?? "127.0.0.1"}${target}`,
        {
          method: incoming.method,
          headers: incoming.headers as HeadersInit,
          body: streamBody
            ? (Readable.toWeb(requestBody) as unknown as ReadableStream<Uint8Array>)
            : body.length ? body : undefined,
          ...(streamBody ? { duplex: "half" } as const : {}),
          signal: controller.signal,
        },
      );
      const response = await handle(request);
      if (outgoing.destroyed) return;
      if ((aiFormPost || filePut) && !incoming.readableEnded) {
        outgoing.setHeader("Connection", "close");
        void request.body?.cancel().catch(() => {});
      }

      outgoing.statusCode = response.status;
      response.headers.forEach((value, key) => outgoing.setHeader(key, value));
      const currencyRecoveryAge = lastCurrencyRecoveryScan === undefined ? -1 : Date.now() - lastCurrencyRecoveryScan;
      if (incoming.method === "GET" && incoming.url === "/health" && response.status === 200 &&
          currencyRecoveryAge >= 0 && currencyRecoveryAge < currencyRecoveryHealthMaxAgeMs) {
        outgoing.setHeader("X-OTR-MCP-Currency-Recovery", "ready");
        outgoing.setHeader("Cache-Control", "no-store");
      }
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } finally {
      outgoing.off("close", onClose);
    }
  });

  const cleanupSpool = () => {
    void startOptions.universalV3Intake?.cleanup().catch(() => {
      console.info("UNIVERSAL_V3_SPOOL_CLEANUP_FAILED");
    });
  };
  const spoolCleanup = startOptions.universalV3Intake
    ? setInterval(cleanupSpool, 60_000).unref()
    : undefined;
  server.on("close", () => {
    clearInterval(spoolCleanup);
    scanner?.stop();
    void publicationCatalogConnection?.close();
  });
  server.listen(
    environment.OTR_DEV_BACKEND_PORT,
    environment.OTR_DEV_BACKEND_NETWORK_MODE === "host" ? "127.0.0.1" : "0.0.0.0",
    () => {
      console.info(
        JSON.stringify({
          level: "info",
          event: "listening",
          port: environment.OTR_DEV_BACKEND_PORT,
          environment: "development",
        }),
      );
      scanner?.start();
      cleanupSpool();
    },
  );

  return server;
}
