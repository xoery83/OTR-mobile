import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { createDevBackendHandler, type DevBackendGateway } from "./app";
import { universalBoundary } from "./universalImport";
import { initializeUniversalTaskDatabase } from "./universalTaskBootstrap";
import { createUniversalV3Execution, loadUniversalV3Runtime } from "./universalV3Execution";
import * as persistenceHost from "./universalPersistenceHost";
import type { universalContinuousSelectionSchema } from "./universalRegisteredTaskDraft";
import type { z } from "zod";
import * as decoders from "./universalV3Decoders";
import * as pgConnector from "./tripCoreV2PgConnection";
import * as custodyRuntime from "./flightPrivateCustody";
import * as storeConfig from "./universalContinuousConfig";
import * as gatewayRuntime from "./supabaseGateway";
import { createUniversalV3Intake } from "./universalV3Intake";
import { assertCustodyPayload } from "./externalIntegrationPersistence";
import { buildUniversalV3TaskDraft } from "./universalV3TaskDraft";
import { createIntelligenceContinuationRepository } from "../../src/data/repositories/intelligenceContinuationRepository";
import { captureAccountRequestContext } from "../../src/data/auth/accountRequestContext";
import { universalV3ExecutionStatus, universalV3Manifest } from "../../src/data/api/universalV3Contracts";
import { planUniversalV3Review, universalV3MissingFields } from "../../src/data/operations/universalV3Review";
import type { CaptureJobReadModel } from "../../src/domain/capture/captureSubmission";
import type { CoreAcceptedSnapshot } from "../../src/data/repositories/tripCoreV2Repository";
import { coreClosedCapabilities } from "../../src/domain/trip/tripCoreV2Commands";
import { applyCoreCommand, emptyCoreGraph, type CoreActor } from "../../src/domain/trip/tripCoreV2Mutation";
import { localImportDocumentId } from "../../src/domain/trip/universalImportIdentity";

type Stores = Parameters<typeof createUniversalV3Execution>[0]["stores"];
type Pin = { reference: string; sha256: string; byteCount: number };
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

it.each(["review without usage", "unknown", "delayed Analyze", "expired retained Task", "closed Provider cold read",
  "form without cost guard", "form without price", "form without write access", "stale form edit",
  "metered form", "metered form unknown", "metered universal", "legacy waiting at structured rollout", "structured form", "structured universal", "structured inline relative", "structured Chinese activity", "structured budget closed before upload", "structured empty form", "structured reserve rejected"] as const)(
  "uses the normal HTTP and durable Wake path without CP14/CP15 for %s",
  async (outcome) => {
    const root = await mkdtemp(join(tmpdir(), "otr-v3-ordinary-"));
    const database = join(root, "task.sqlite");
    let sql = new DatabaseSync(database);
    let lifecycleSpy: ReturnType<typeof vi.spyOn> | undefined;
    const inline = outcome === "structured inline relative";
    if (inline) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-02T23:30:00.000Z"));
    }
    try {
      const actor = randomUUID(),
        reader = randomUUID(),
        trip = randomUUID();
      const analysis = randomUUID(),
        fileId = randomUUID();
      const chinese = outcome === "structured Chinese activity";
      const reviewedActivity = inline
        ? { title: "Rail museum", date: "2026-12-04", dateQuote: "tomorrow", time: "21:05", timeQuote: "9:05 PM" }
        : chinese
          ? { title: "接闺女", date: "2026-12-03", dateQuote: "12月3日", time: "16:00", timeQuote: "下午4点" }
          : null;
      const original = Buffer.from(chinese ? "12月3日，下午4点接闺女"
        : inline ? "Rail museum tomorrow at 9:05 PM; Hotel" : "Rail museum on 2026-12-14; Hotel");
      const documentId = reviewedActivity
        ? localImportDocumentId(actor, trip, sha(original))
        : randomUUID();
      const structured = outcome.startsWith("structured");
      const legacyCutover = outcome === "legacy waiting at structured rollout";
      let structuredProfileEnabled = structured;
      const budgetClosed = outcome === "structured budget closed before upload";
      const reserveRejected = outcome === "structured reserve rejected";
      let meterAvailable = true;
      const form = outcome.includes("form");
      const meteredUniversal = outcome === "metered universal" || outcome === "structured universal" || !!reviewedActivity || legacyCutover || budgetClosed || reserveRejected;
      const formMaySend = outcome === "metered form" || outcome === "metered form unknown" || (structured && form);
      const targetItemId = randomUUID();
      const formBinding = {
        family: "P3", formId: randomUUID(), draftSha256: "a".repeat(64),
        binding: { mode: "EDIT", targetItemId, targetRevision: 2 },
      } as const;
      const manifest = {
        version: "otr.import.local-first/1",
        tripId: trip,
        ...(form ? { mode: "TYPE_SCOPED", purpose: "FORM_ASSIST", family: "P3", form: formBinding }
          : { mode: "UNIVERSAL" }),
        ...(inline && { relativeDateInputId: fileId, requestTimeZone: "Pacific/Auckland" }),
        files: [
          {
            fileId,
            documentId,
            mediaType: "text/plain",
            length: original.length,
            sha256: sha(original),
          },
        ],
      };
      const gateway = {
        async validateAccessToken(token: string) {
          if (token === "editor") return { id: actor, accountClass: "NORMAL_ACCOUNT" };
          if (token === "reader") return { id: reader, accountClass: "NORMAL_ACCOUNT" };
          return null;
        },
        async canReadTrip(account: string, id: string) {
          return id === trip && (account === actor || account === reader);
        },
        async canWriteTrip(account: string, id: string) {
          return id === trip && account === actor;
        },
        ...(chinese && {
          readImportTripCalendar: async () => ({ startDate: "2026-12-01", endDate: "2026-12-05" }),
        }),
      } as DevBackendGateway;
      const bytes = new Map<string, Uint8Array>();
      const raw = new Map<string, { pin: Pin; binding: unknown }>();
      let formAuthorized = outcome !== "form without write access";
      let revokeDuringCustody = false;
      const retained = new Map<string, Pin>();
      const stores = {
        custody: {
          async put(input: Parameters<Stores["custody"]["put"]>[0]) {
            const { bytes: payload, ...rawPin } = input;
            const pin = assertCustodyPayload(rawPin, payload);
            bytes.set(pin.accountId + pin.reservationId, payload);
            return { reference: pin.reservationId };
          },
          async read(input: Parameters<Stores["custody"]["read"]>[0]) {
            if (revokeDuringCustody) formAuthorized = false;
            const found = bytes.get(input.accountId + input.reference);
            if (!found) throw Error("FIXTURE_PRIVATE_CUSTODY");
            assertCustodyPayload(
              {
                accountId: input.accountId,
                reservationId: input.reference,
                sha256: input.sha256,
                byteCount: input.byteCount,
              },
              found,
            );
            return found;
          },
        },
        retained: {
          async put(a: { attempt_id: string }, pin: Pin) {
            retained.set(a.attempt_id, pin);
          },
          async read(a: { attempt_id: string }) {
            return retained.get(a.attempt_id);
          },
        },
        async retainRaw(account: string, call: string, pin: Pin, binding: unknown) {
          raw.set(account + call, { pin, binding });
        },
        async readRaw(account: string, call: string) {
          return raw.get(account + call);
        },
      } as unknown as Stores;
      const send = vi.fn(async () => {
        if (outcome === "unknown" || outcome === "metered form unknown") throw Error("FIXTURE_CONNECTION_LOST");
        return {
          status: 200,
          redirected: false,
          body: (async function* () {
            yield Buffer.from(
              JSON.stringify({
                id: "fixture-deepseek-request",
                model: "deepseek-flash",
                ...((form || meteredUniversal) && { usage: {
                  prompt_tokens: 100, completion_tokens: 20, total_tokens: 120,
                  prompt_cache_hit_tokens: 0,
                } }),
                choices: [
                  {
                    finish_reason: "stop",
                    message: {
                      content: outcome === "structured empty form" ? " " : structured
                        ? JSON.stringify({ items: [
                          ...(!chinese ? [{ token: "hotel", kind: "P3", subtype: "ACCOMMODATION", fields: [
                            { path: "property.name", value: "Hotel", evidence: { kind: "TEXT", input: 0, quote: "Hotel" } },
                          ] }] : []),
                          { token: "museum", kind: "P1", subtype: "ACTIVITY", fields: [
                            { path: "activity.name", value: reviewedActivity?.title ?? "Rail museum",
                              evidence: { kind: "TEXT", input: 0, quote: reviewedActivity?.title ?? "Rail museum" } },
                            ...(reviewedActivity ? [
                              { path: "activity.date", value: reviewedActivity.date,
                                dateBasis: inline ? { relativeDays: 1 } : "TRIP_YEAR",
                                evidence: { kind: "TEXT", input: 0, quote: reviewedActivity.dateQuote } },
                              { path: "activity.time", value: reviewedActivity.time,
                                evidence: { kind: "TEXT", input: 0, quote: reviewedActivity.timeQuote } },
                            ] : []),
                          ] },
                        ], bookings: [], tickets: [] })
                        : JSON.stringify({
                        items: [
                          ...(form ? [{
                            kind: "P3", subtype: "ACCOMMODATION",
                            fields: { "property.name": "Hotel" }, inputs: [0],
                          }] : []),
                          {
                            kind: "P1",
                            subtype: "ACTIVITY",
                            fields: { "activity.name": "Rail museum" },
                            inputs: [0],
                          },
                        ],
                      }),
                    },
                  },
                ],
              }),
            );
          })(),
        };
      });
      const legacySelect = vi.fn(() => {
        throw Error("LEGACY_SCOPE_UNAVAILABLE");
      });
      const selection = {
        integrationId: "fixture", configVersion: 2, configurationSha256: "a".repeat(64),
        providerConfigId: randomUUID(),
        priceScheduleId: outcome === "form without price" ? null : randomUUID(),
        providerId: "DeepSeek", modelId: "deepseek-flash", modelVersion: "DeepSeek-V4.1-Flash",
        adapterVersion: "fixture", region: "fixture", route: "fixture",
        maxCostNanos: "1000000", taskLifetimeMs: 3600000,
      } satisfies z.infer<typeof universalContinuousSelectionSchema>;
      const selectFormProvider = vi.fn(async () => selection);
      const reserve = vi.fn(async () => {});
      if (reserveRejected) reserve.mockRejectedValueOnce(Error("CP14_INVALID_COMMAND"));
      const settle = vi.fn(async () => {});
      const complete = vi.fn(async () => {});
      const advisoryAccess = vi.fn(async (a: string, t: string, itemId?: string) => {
        if (!formAuthorized || t !== trip || (a !== actor && a !== reader)) return null;
        if (itemId === undefined) return { item: null };
        if (a !== actor || itemId !== targetItemId) return null;
        return { item: { family: "P3", revision: outcome === "stale form edit" ? 3 : 2 } };
      });
      if (form || meteredUniversal) {
        lifecycleSpy = vi.spyOn(persistenceHost, "createUniversalPersistenceHost").mockReturnValue({
          assertCurrent: async () => {},
          assertDurableStart: reserve,
          assertCompletion: complete,
          priceSchedule: async () => ({
            currency: "USD", inputNanosPerMillion: "1000000000",
            cachedInputNanosPerMillion: "100000000", outputNanosPerMillion: "2000000000",
          }),
          custody: {
            acquire: async () => ({ secret: "fixture-metered", assertCurrent: async () => {} }),
            retainResponse: async () => {},
            settle,
          },
        });
      }
      const coreCapability = vi.fn(() => {
        throw Error("CORE_GATE_UNAVAILABLE");
      });
      const starts: Promise<void>[] = [];
      const make = () => {
        const db = initializeUniversalTaskDatabase(sql);
        const intake = createUniversalV3Intake(db, join(root, "spool"));
        const execution = createUniversalV3Execution({
          db,
          intake,
          stores,
          send,
          ordinaryProvider: () => "fixture-key",
          ...(structuredProfileEnabled && { newTaskProfile: "structured" as const }),
          ...(meteredUniversal && meterAvailable && { accountMetered: true as const }),
          validateImage: async () => {
            throw Error("UNEXPECTED_IMAGE");
          },
          async provision(scope, request, write) {
            const token =
              request.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
            return {
              selectProvider: form || meteredUniversal ? selectFormProvider : legacySelect,
              ...((form || meteredUniversal) && meterAvailable && {
                assertFormBillingCurrent() {},
                persistence: {
                  costGuardEnabled: outcome !== "form without cost guard",
                } as NonNullable<Awaited<ReturnType<
                  Parameters<typeof createUniversalV3Execution>[0]["provision"]
                >>["persistence"]>,
              }),
              async assertCurrent() {
                const user = await gateway.validateAccessToken(token);
                const allowed = write ? gateway.canWriteTrip : gateway.canReadTrip;
                if (
                  user?.id !== scope.accountId ||
                  !(await allowed(scope.accountId, scope.tripId))
                )
                  throw Error("FIXTURE_FORBIDDEN");
              },
            };
          },
        });
        return createDevBackendHandler({
          gateway,
          coreConnection: { read: { capabilities: coreCapability, advisoryAccess } } as never,
          universalV3Intake: intake,
          universalV3Execution: {
            ...execution,
            start(...args: Parameters<typeof execution.start>) {
              const pending = execution.start(...args);
              starts.push(pending);
              return pending;
            },
          },
        });
      };
      let handle = make();
      const base = `http://localhost/v2/import-batches/${analysis}/interpretations/intake`;
      const get = (path = "", token = "editor", query = "") =>
        handle(
          new Request(`${base}${path}?tripId=${trip}${query}`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
        );
      const start = (token = "editor", batch = analysis) =>
        handle(
          new Request(`${base.replace(analysis, batch)}?tripId=${trip}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": batch },
            body: JSON.stringify(manifest),
          }),
        );
      const upload = (data: Buffer = original) =>
        handle(
          new Request(`${base}/files/${fileId}?tripId=${trip}`, {
            method: "PUT",
            headers: {
              Authorization: "Bearer editor",
              "Content-Type": "application/octet-stream",
              "Content-Length": String(data.length),
            },
            body: new Uint8Array(data),
          }),
        );

      expect(await (await get("/capability")).json()).toEqual({
        localFirst: true,
        existing: null,
      });
      expect(await (await get("/capability", "reader")).json()).toEqual({
        localFirst: false,
        existing: null,
      });
      expect((await start("reader")).status).toBe(403);
      expect((await start("invalid")).status).toBe(401);
      if (form) {
        const formQuery = "&form=" + encodeURIComponent(JSON.stringify(formBinding));
        expect(await (await get("/capability", "editor", formQuery)).json())
          .toEqual({ available: formMaySend });
        if (!formMaySend) {
          expect((await start()).status).toBe(503);
          expect((await upload()).status).toBe(404);
          expect(send).not.toHaveBeenCalled();
          expect(lifecycleSpy).not.toHaveBeenCalled();
          expect(sql.prepare("SELECT count(*) n FROM universal_material_intake").get()?.n).toBe(0);
          if (outcome !== "form without price") expect(selectFormProvider).not.toHaveBeenCalled();
          return;
        }
      }
      expect((await start()).status).toBe(202);
      expect((await upload(Buffer.alloc(original.length, 1))).status).toBe(422);
      expect(send).not.toHaveBeenCalled();
      if (form) {
        expect((await upload()).status).toBe(204);
        await Promise.all(starts);
        const formQuery = "&form=" + encodeURIComponent(JSON.stringify(formBinding));
        const execution = async () => (await (await get("", "editor", "&execution=1" + formQuery)).json());
        await vi.waitFor(() =>
          expect(sql.prepare("SELECT status FROM sync_operations").get()?.status).toBe("COMPLETED"),
        );
        const before = await execution();
        if (outcome === "metered form unknown") {
          expect(before).toMatchObject({ state: "OUTCOME_UNKNOWN" });
          expect(settle).not.toHaveBeenCalled();
        } else {
          if (outcome === "structured empty form")
            expect(before).toMatchObject({ state: "REVIEW_READY", candidates: [] });
          else {
            expect(before).toMatchObject({
              state: "REVIEW_READY", candidates: [
                { kind: "P3", fields: { "property.name": "Hotel" }, documentIds: [documentId] },
              ],
            });
            expect(before.candidates).toHaveLength(1);
          }
          expect(settle).toHaveBeenCalledWith(expect.objectContaining({ costNanos: "140000" }));
          expect(complete).toHaveBeenCalledOnce();
        }
        expect(lifecycleSpy).toHaveBeenCalledWith(expect.objectContaining({
          continuous: { priceScheduleId: selection.priceScheduleId, providerRequestSha256: expect.any(String) },
        }));
        expect(reserve).toHaveBeenCalledOnce();
        expect(reserve.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
        sql.close();
        sql = new DatabaseSync(database);
        handle = make();
        expect(await execution()).toEqual(before);
        expect((await get("", "editor", "&execution=1")).status).toBe(404);
        expect((await get("", "editor", "&execution=1&form=" +
          encodeURIComponent(JSON.stringify({ ...formBinding, draftSha256: "b".repeat(64) })))).status).toBe(404);
        expect((await start()).status).toBe(202);
        formAuthorized = false;
        expect((await get("", "editor", "&execution=1" + formQuery)).status).toBe(403);
        expect((await get("", "reader", "&execution=1" + formQuery)).status).toBe(404);
        expect(send).toHaveBeenCalledOnce();
        return;
      }
      if (meteredUniversal) {
        if (budgetClosed) {
          meterAvailable = false;
          structuredProfileEnabled = false;
          sql.close(); sql = new DatabaseSync(database); handle = make();
          expect((await upload()).status).toBe(204);
          await Promise.all(starts);
          expect(send).not.toHaveBeenCalled();
          expect(sql.prepare("SELECT count(*) n FROM intelligence_continuation_attempts").get()?.n).toBe(0);
          return;
        }
        if (legacyCutover) {
          structuredProfileEnabled = true;
          sql.close(); sql = new DatabaseSync(database); handle = make();
          expect((await start()).status).toBe(202);
          expect(sql.prepare("SELECT v3_manifest_json FROM universal_material_intake").get()?.v3_manifest_json)
            .not.toContain("interpretationProfile");
        }
        if (inline)
          expect(sql.prepare("SELECT v3_accepted_at FROM universal_material_intake").get()?.v3_accepted_at)
            .toBe("2026-12-02T23:30:00.000Z");
        expect((await upload()).status).toBe(204);
        if (reserveRejected) {
          const readExecution = async () => (await get("", "editor", "&execution=1")).json();
          await vi.waitFor(async () =>
            expect(await readExecution()).toMatchObject({ state: "OUTCOME_UNKNOWN" }));
          const task = sql.prepare("SELECT * FROM intelligence_continuations").get();
          const attempts = () => sql.prepare("SELECT * FROM intelligence_continuation_attempts").all();
          const before = attempts();
          expect(task?.schema_version).toBe(2);
          expect(before).toMatchObject([{
            task_id: task?.task_id,
            execution_observation: "NOT_STARTED",
            metering_disposition: "START_PENDING",
          }]);
          expect(reserve).toHaveBeenCalledOnce();
          expect(send).not.toHaveBeenCalled();

          sql.close();
          sql = new DatabaseSync(database);
          handle = make();
          expect(await readExecution()).toEqual({ state: "OUTCOME_UNKNOWN", taskId: task?.task_id });
          expect((await start()).status).toBe(202);
          expect((await upload()).status).toBe(204);
          await Promise.all(starts);
          expect(attempts()).toEqual(before);
          expect(sql.prepare("SELECT * FROM intelligence_continuations").get()).toEqual(task);
          expect(reserve).toHaveBeenCalledOnce();
          expect(send).not.toHaveBeenCalled();
          expect(settle).not.toHaveBeenCalled();
          return;
        }
        await vi.waitFor(() =>
          expect(sql.prepare("SELECT status FROM sync_operations").get()?.status).toBe("COMPLETED"));
        const task = sql.prepare("SELECT schema_version FROM intelligence_continuations").get();
        expect(task?.schema_version).toBe(structured ? 2 : 1);
        const execution = await (await get("", "editor", "&execution=1")).json();
        expect(execution).toMatchObject({ state: "REVIEW_READY", candidates: structured && !chinese
          ? [{ kind: "P3" }, { kind: "P1" }] : [{ kind: "P1" }] });
        if (reviewedActivity) {
          const ready = universalV3ExecutionStatus.parse(execution);
          if (ready.state !== "REVIEW_READY") throw Error("Fixture did not reach Review");
          const activityIndex = ready.candidates.findIndex(candidate => candidate.kind === "P1");
          const candidate = ready.candidates[activityIndex];
          expect(candidate.fields).toEqual({
            "activity.name": reviewedActivity.title,
            "activity.date": reviewedActivity.date,
            "activity.time": reviewedActivity.time,
          });
          sql.close(); sql = new DatabaseSync(database); handle = make();
          const cold = universalV3ExecutionStatus.parse(await (await get("", "editor", "&execution=1")).json());
          expect(cold).toEqual(ready);
          if (cold.state !== "REVIEW_READY") throw Error("Fixture did not recover Review");
          const personId = randomUUID();
          const coreActor: CoreActor = { accountId: actor, tripId: trip, personId, personIds: [personId],
            active: true, canManageShared: false };
          const model = {
            batch: { accountId: actor, batchId: analysis, context: { tripPrior: { id: trip } } },
            inputs: [{ kind: "TEXT", state: "ACCEPTED", contentSha256: sha(original),
              contentByteCount: original.length }],
          } as unknown as CaptureJobReadModel;
          const plan = (published: typeof candidate) => planUniversalV3Review({
            model, candidate: published, decision: { action: "NEW" }, admissionMode: "IMPORT",
            snapshot: { actor: coreActor, graph: emptyCoreGraph() } as CoreAcceptedSnapshot,
            capabilities: { ...coreClosedCapabilities, activationState: "ENABLED", enabledFamilies: ["P1"],
              enabledCommands: ["CREATE_ITEM"], enabledAdmissionModes: ["IMPORT"] },
          });
          expect(universalV3MissingFields(candidate)).toEqual([]);
          const saved = plan(candidate);
          expect(plan(cold.candidates[activityIndex])).toEqual(saved);
          expect(saved.commands.every(command => command.admission.mode === "IMPORT")).toBe(true);
          // Apply the authorized command as the existing Core mutation would.
          const graph = saved.commands.reduce((current, command) =>
            applyCoreCommand(current, command, coreActor, "2026-12-02T23:30:00Z", true).graph, emptyCoreGraph());
          expect(graph.itinerary_events).toMatchObject([{
            id: saved.targetId, title: reviewedActivity.title,
            start_local_date: reviewedActivity.date, start_local_time: reviewedActivity.time + ":00",
            field_state: { "itinerary_events.title": { origin: "PROVIDER", protected: false } },
          }]);
          expect(graph.trip_item_document_links).toMatchObject([{ item_id: saved.targetId, document_id: documentId }]);
        }
        expect(reserve).toHaveBeenCalledOnce();
        expect(settle).toHaveBeenCalledWith(expect.objectContaining({ costNanos: "140000" }));
        expect(send).toHaveBeenCalledOnce();
        for (const [path, query] of [["", "&execution=1"], ["/capability", ""]]) {
          formAuthorized = true;
          revokeDuringCustody = true;
          const response = await get(path, "editor", query);
          expect(await gateway.canReadTrip(actor, trip)).toBe(true);
          expect(formAuthorized).toBe(false);
          expect(response.status).toBe(404);
          expect(await response.json()).toEqual({ error: { code: "UNIVERSAL_V3_INTAKE_UNAVAILABLE" } });
        }
        expect(send).toHaveBeenCalledOnce();
        return;
      }
      if (outcome === "expired retained Task") {
        const db = initializeUniversalTaskDatabase(sql);
        const intake = createUniversalV3Intake(db, join(root, "spool"));
        const getAccountId = async () => actor;
        const ctx = await captureAccountRequestContext(trip, getAccountId);
        const neverAttempt = vi.fn(async () => { throw Error("UNEXPECTED_ATTEMPT"); });
        const repository = createIntelligenceContinuationRepository(db, {
          getAccountId, now: () => new Date().toISOString(), sha256: async bytes => sha(bytes),
          validateAdmission: async () => {}, validateImportIntakePins: intake.validateImportIntakePins,
          validateAttemptAdmission: neverAttempt, eligibleWait: async () => false,
          verifyRecovery: neverAttempt,
        });
        const draft = await buildUniversalV3TaskDraft({ accountId: actor, analysisId: analysis },
          universalV3Manifest.parse(manifest), [{ index: 0, sourceId: "S0", mime: "text/plain", modality: "TEXT",
            sha256: sha(original), bytes: original }], undefined,
          new Date(Date.now() - 90 * 60_000).toISOString());
        await repository.create(ctx, draft.task);
        const retained = sql.prepare("SELECT * FROM intelligence_continuations").get();
        expect((await upload()).status).toBe(204);
        await Promise.all(starts);
        expect(await (await get("", "editor", "&execution=1")).json()).toEqual({ state: "NEEDS_ACTION" });
        expect(await (await get("", "editor", "&execution=1&bindTask=1")).json())
          .toEqual({ state: "NEEDS_ACTION", taskId: draft.task.task_id });
        sql.close(); sql = new DatabaseSync(database); handle = make();
        expect((await start()).status).toBe(202);
        expect((await upload()).status).toBe(204);
        await Promise.all(starts);
        expect(sql.prepare("SELECT * FROM intelligence_continuations").get()).toEqual(retained);
        expect(sql.prepare("SELECT count(*) n FROM intelligence_continuation_attempts").get()?.n).toBe(0);
        expect(neverAttempt).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        return;
      }
      // A retained intake can outlive the execution budget before its last upload.
      const acceptedAt = new Date(Date.now() - 90 * 60_000).toISOString();
      if (outcome === "delayed Analyze")
        sql.prepare("UPDATE universal_material_intake SET v3_accepted_at=?")
          .run(acceptedAt);
      expect((await upload()).status).toBe(204);
      const expectedState = outcome === "unknown" ? "OUTCOME_UNKNOWN" : "REVIEW_READY";
      await vi.waitFor(async () => {
        const result = await (await get("", "editor", "&execution=1")).json();
        expect(result.state).toBe(expectedState);
        if (outcome !== "unknown")
          expect(result.candidates[0].documentIds).toEqual([documentId]);
      });
      expect(send).toHaveBeenCalledTimes(1);
      if (outcome === "delayed Analyze") {
        const task = sql.prepare(
          "SELECT created_at,policy_snapshot FROM intelligence_continuations",
        ).get();
        expect(Date.parse(String(task?.created_at))).toBeGreaterThan(Date.parse(acceptedAt));
        expect(Date.parse(JSON.parse(String(task?.policy_snapshot)).deadline))
          .toBeGreaterThan(Date.now());
        expect(sql.prepare("SELECT v3_accepted_at FROM universal_material_intake").get()
          ?.v3_accepted_at).toBe(acceptedAt);
      }
      expect(legacySelect).not.toHaveBeenCalled();
      expect(coreCapability).not.toHaveBeenCalled();
      expect((await get("", "reader", "&execution=1")).status).toBe(404);
      const attempt = sql
        .prepare(
          "SELECT request_sha256,reported_usage_summary FROM intelligence_continuation_attempts",
        )
        .get();
      expect(attempt?.request_sha256).toMatch(/^[0-9a-f]{64}$/);
      if (outcome !== "unknown")
        expect(JSON.parse(String(attempt?.reported_usage_summary)).usage_quality).toBe(
          "UNKNOWN",
        );

      await vi.waitFor(() => {
        const wake = sql.prepare("SELECT status FROM sync_operations").get();
        expect(wake?.status).toBe("COMPLETED");
      });
      if (outcome === "closed Provider cold read") {
        const originalStatus = await (await get("", "editor", "&execution=1")).json();
        const originalIntake = await (await get()).json();
        const spool = join(root, "universal-v3-spool");
        const expiredBlob = join(spool, "a".repeat(64));
        await mkdir(spool, { mode: 0o700 });
        await writeFile(expiredBlob, "retained", { mode: 0o400 });
        await utimes(expiredBlob, 1, 1);
        await chmod(database, 0o600);
        sql.close();
        sql = new DatabaseSync(database);
        const config = vi.spyOn(storeConfig, "readUniversalV3StoreConfig").mockResolvedValue({
          directory: root,
          identity: { store_id: randomUUID(), device: "0", inode: "0" },
          taskDatabase: database,
        } as unknown as Awaited<ReturnType<typeof storeConfig.readUniversalV3StoreConfig>>);
        const privateStore = vi.spyOn(custodyRuntime, "createFlightPrivateCustody")
          .mockResolvedValue({ ...stores, close: async () => {} });
        const auth = vi.spyOn(gatewayRuntime, "createSupabaseDevGateway").mockReturnValue(gateway);
        const sqliteExec = vi.spyOn(DatabaseSync.prototype, "exec");
        let runtime: Awaited<ReturnType<typeof loadUniversalV3Runtime>>;
        try {
          runtime = await loadUniversalV3Runtime({ OTR_DEV_UNIVERSAL_CONTINUOUS_HOST: "v3" });
          expect(runtime).toBeDefined();
          expect(sqliteExec).not.toHaveBeenCalled();
          await runtime?.intake.cleanup();
          expect(await readFile(expiredBlob, "utf8")).toBe("retained");
          expect(privateStore).toHaveBeenCalledWith(root, expect.any(Object), undefined, { readOnly: true });
          handle = createDevBackendHandler({
            gateway, universalV3Intake: runtime?.intake, universalV3Execution: runtime?.execution,
            coreConnection: { read: { advisoryAccess } } as never,
          });
          expect(await (await get("/capability")).json()).toEqual({
            localFirst: true, existing: originalStatus,
          });
          expect(await (await get("", "editor", "&execution=1")).json()).toEqual(originalStatus);
          expect(await (await get()).json()).toEqual(originalIntake);
          expect((await get("", "reader", "&execution=1")).status).toBe(404);
          expect((await start()).status).toBe(503);
          expect((await start("editor", randomUUID())).status).toBe(503);
          expect((await upload()).status).toBe(503);
          expect(await (await get("", "editor", "&execution=1")).json()).toEqual(originalStatus);
          expect(sql.prepare("SELECT count(*) AS count FROM universal_material_intake").get()?.count).toBe(1);
          expect(sql.prepare("SELECT * FROM intelligence_continuation_attempts").all()).toHaveLength(1);
          expect(send).toHaveBeenCalledOnce();
        } finally {
          await runtime?.close();
          sqliteExec.mockRestore();
          auth.mockRestore();
          privateStore.mockRestore();
          config.mockRestore();
        }
        return;
      }
      sql.close();
      sql = new DatabaseSync(database);
      handle = make();
      expect((await start()).status).toBe(202);
      expect((await upload()).status).toBe(204);
      expect((await (await get("", "editor", "&execution=1")).json()).state).toBe(
        expectedState,
      );
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      if (inline) vi.useRealTimers();
      lifecycleSpy?.mockRestore();
      sql.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);

it("ordinary v3 loader selects existing pricing for Form and Universal and forces transaction-local metering", async () => {
  const root = await mkdtemp(join(tmpdir(), "otr-v3-form-runtime-"));
  const database = join(root, "task.sqlite");
  const sql = new DatabaseSync(database);
  initializeUniversalTaskDatabase(sql);
  sql.close();
  await chmod(database, 0o600);
  const scope = { accountId: randomUUID(), tripId: randomUUID(), analysisId: randomUUID() };
  const otherAccount = randomUUID(), otherTrip = randomUUID();
  const form = {
    family: "P3", formId: randomUUID(), draftSha256: "a".repeat(64),
    binding: { mode: "CREATE" },
  } as const;
  const env = {
    OTR_DEV_UNIVERSAL_CONTINUOUS_HOST: "v3",
    OTR_DEV_DEEPSEEK_API_KEY: "synthetic-test-key",
    OTR_DEV_UNIVERSAL_REMOTE_TRANSPORT: "enabled",
    AI_COST_GUARD_ENABLED: "false",
  };
  let drift = false;
  const assertPinned = vi.fn(() => { if (drift) throw Error("FIXTURE_MOUNT_DRIFT"); });
  const taskPg = {
    host: "db.tuqigdxrvrerfewsxqgm.supabase.co", port: 5432, database: "postgres",
    password: "synthetic", ca: "synthetic",
  } as const;
  const config = {
    directory: root, taskDatabase: database,
    identity: { store_id: randomUUID(), device: "0", inode: "0" },
  } as unknown as Awaited<ReturnType<typeof storeConfig.readUniversalV3StoreConfig>>;
  const selection = {
    integrationId: "configured", configVersion: 2, configurationSha256: "a".repeat(64),
    providerConfigId: randomUUID(), priceScheduleId: randomUUID(),
    providerId: "DeepSeek", modelId: "deepseek-flash", modelVersion: "DeepSeek-V4.1-Flash",
    adapterVersion: "fixture", region: "fixture", route: "fixture",
    maxCostNanos: "1000000", taskLifetimeMs: 60000,
  };
  const query = vi.fn(async (statement: string) =>
    ({ rows: statement.startsWith("SELECT public.universal_import_select_v3") ? [{ selection }] : [] }),
  );
  vi.spyOn(pgConnector, "createModelTaskPgConnection").mockReturnValue({
    withLease: (work) => work({ query, retire() {} }),
  });
  const readConfig = vi.spyOn(storeConfig, "readUniversalV3StoreConfig");
  const sourceQuery = vi.fn(async (statement: string) => ({
    rows: statement.includes("find_sustained_universal_binding") ? [{ binding: null }] : [],
  }));
  const closeSource = vi.fn(async () => {});
  vi.spyOn(pgConnector, "createSourcePgConnection").mockReturnValue({
    withLease: (work) => work({ query: sourceQuery, retire() {} }),
    discardIdle: async () => {},
    close: closeSource,
  });
  vi.spyOn(decoders, "universalV3DecodersPresent").mockResolvedValue(true);
  vi.spyOn(custodyRuntime, "createFlightPrivateCustody").mockResolvedValue({ close: async () => {} } as Stores);
  vi.spyOn(gatewayRuntime, "createSupabaseDevGateway").mockReturnValue({
    validateAccessToken: async (token: string) => ({
      id: token === "other" ? otherAccount : scope.accountId,
      accountClass: "NORMAL_ACCOUNT",
    }),
    canWriteTrip: async () => true,
    canReadTrip: async () => true,
  } as unknown as DevBackendGateway);
  const request = new Request("https://fixture.invalid", { headers: { Authorization: "Bearer fixture" } });
  const authorize = vi.fn(async () => {});
  let runtime: Awaited<ReturnType<typeof loadUniversalV3Runtime>>;
  try {
    readConfig.mockResolvedValue(config);
    runtime = await loadUniversalV3Runtime(env);
    expect(await runtime!.execution.formAvailable(scope, request, form, authorize)).toBe(false);
    expect(await runtime!.execution.available(scope, request)).toBe(false);
    expect(query).not.toHaveBeenCalled();
    expect(runtime!.legacyReadPort(request, scope.accountId)).toBeUndefined();
    await runtime!.close();

    readConfig.mockResolvedValue({
      ...config, legacySource: { sourcePg: taskPg, assertCurrent: assertPinned },
    });
    runtime = await loadUniversalV3Runtime(env);
    const legacyRequest = new Request(
      `https://fixture.invalid/v2/import-batches/${scope.analysisId}/interpretations?tripId=${scope.tripId}`,
      { headers: { Authorization: "Bearer fixture" } },
    );
    const port = runtime!.legacyReadPort(legacyRequest, scope.accountId);
    if (!port) throw Error("FIXTURE_LEGACY_PORT_MISSING");
    await expect(port.execute(scope.accountId, scope.analysisId, {} as never)).rejects.toThrow("UNIVERSAL_READ_ONLY");
    expect(runtime!.legacyReadPort(new Request(legacyRequest, { method: "POST" }), scope.accountId)).toBeUndefined();
    await expect(port.readContext!(scope.accountId, scope.analysisId, otherTrip)).rejects.toThrow("UNIVERSAL_AUTH_REJECTED");
    expect(sourceQuery).not.toHaveBeenCalled();
    const legacyNotFound = await universalBoundary(legacyRequest, scope.accountId, async () => true, port);
    expect(legacyNotFound.status).toBe(404);
    expect(await legacyNotFound.json()).toEqual({ error: { code: "TASK_NOT_FOUND" } });
    expect(sourceQuery).toHaveBeenCalledWith(expect.stringContaining("find_sustained_universal_binding"),
      [scope.accountId, scope.tripId, scope.analysisId]);
    const retainedOwner = vi.spyOn(runtime!.intake, "hasLegacyTask").mockResolvedValueOnce(true);
    const missingOwnerSource = await universalBoundary(legacyRequest, scope.accountId, async () => true, port);
    expect(missingOwnerSource.status).toBe(503);
    expect(await missingOwnerSource.json()).toEqual({ error: { code: "UNIVERSAL_CONTEXT_UNAVAILABLE" } });
    expect(retainedOwner).toHaveBeenCalledExactlyOnceWith(scope);
    retainedOwner.mockRestore();
    const callsAfterRead = sourceQuery.mock.calls.length;
    const unavailable = runtime!.legacyReadPort(
      new Request(legacyRequest, { headers: { Authorization: "Bearer other" } }), scope.accountId,
    );
    await expect(unavailable?.readContext!(scope.accountId, scope.analysisId, scope.tripId)).rejects.toThrow("UNIVERSAL_AUTH_REJECTED");
    drift = true;
    const drifted = await universalBoundary(legacyRequest, scope.accountId, async () => true, port);
    expect(drifted.status).toBe(503);
    expect(sourceQuery.mock.calls).toHaveLength(callsAfterRead);
    drift = false;
    expect(await runtime!.execution.available(scope, request)).toBe(false);
    expect(query).not.toHaveBeenCalled();
    await runtime!.close();
    expect(closeSource).toHaveBeenCalledOnce();

    readConfig.mockResolvedValue({
      ...config, accountBilling: {
        taskPg, integrationId: "configured", assertCurrent: assertPinned,
      },
    });
    runtime = await loadUniversalV3Runtime(env);
    expect(await runtime!.execution.available(scope, request)).toBe(true);
    expect(await runtime!.execution.available({ ...scope, tripId: otherTrip }, request)).toBe(true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("public.universal_import_select_v3"),
      [scope.accountId, otherTrip, "configured"]);
    query.mockClear();
    const otherRequest = new Request(request.url, { headers: { Authorization: "Bearer other" } });
    expect(await runtime!.execution.formAvailable(
      { ...scope, accountId: otherAccount }, otherRequest, form, authorize,
    )).toBe(true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("public.universal_import_select_v3"),
      [otherAccount, scope.tripId, "configured"]);
    query.mockClear();
    expect(await runtime!.execution.formAvailable(scope, request, form, authorize)).toBe(true);
    expect(query.mock.calls).toEqual([
      ["BEGIN ISOLATION LEVEL READ COMMITTED"],
      [expect.stringContaining("'otr.ai_cost_guard', 'on', true"), [`${scope.accountId}/${scope.tripId}`]],
      [expect.stringContaining("public.universal_import_select_v3"), [scope.accountId, scope.tripId, "configured"]],
      ["COMMIT"],
    ]);
    expect(authorize).toHaveBeenCalledWith(form);
    Object.assign(selection, { priceScheduleId: null });
    await expect(runtime!.execution.formAvailable(scope, request, form, authorize))
      .rejects.toThrow("UNIVERSAL_FORM_PRICE_UNAVAILABLE");
    query.mockClear();
    env.OTR_DEV_UNIVERSAL_REMOTE_TRANSPORT = "";
    await expect(runtime!.execution.formAvailable(scope, request, form, authorize))
      .rejects.toThrow("UNIVERSAL_FORM_BILLING_CLOSED");
    env.OTR_DEV_UNIVERSAL_REMOTE_TRANSPORT = "enabled";
    drift = true;
    await expect(runtime!.execution.formAvailable(scope, request, form, authorize))
      .rejects.toThrow("FIXTURE_MOUNT_DRIFT");
    await expect(runtime!.execution.available(scope, request)).rejects.toThrow("FIXTURE_MOUNT_DRIFT");
    expect(query).not.toHaveBeenCalled();
  } finally {
    await runtime?.close();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});
