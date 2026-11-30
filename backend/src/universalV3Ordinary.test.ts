import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { createDevBackendHandler, type DevBackendGateway } from "./app";
import { initializeUniversalTaskDatabase } from "./universalTaskBootstrap";
import { createUniversalV3Execution, loadUniversalV3Runtime } from "./universalV3Execution";
import * as custodyRuntime from "./flightPrivateCustody";
import * as storeConfig from "./universalContinuousConfig";
import * as gatewayRuntime from "./supabaseGateway";
import { createUniversalV3Intake } from "./universalV3Intake";
import { assertCustodyPayload } from "./externalIntegrationPersistence";
import { buildUniversalV3TaskDraft } from "./universalV3TaskDraft";
import { createIntelligenceContinuationRepository } from "../../src/data/repositories/intelligenceContinuationRepository";
import { captureAccountRequestContext } from "../../src/data/auth/accountRequestContext";
import { universalV3Manifest } from "../../src/data/api/universalV3Contracts";

type Stores = Parameters<typeof createUniversalV3Execution>[0]["stores"];
type Pin = { reference: string; sha256: string; byteCount: number };
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

it.each(["review without usage", "unknown", "delayed Analyze", "expired retained Task", "closed Provider cold read"] as const)(
  "uses the normal HTTP and durable Wake path without CP14/CP15 for %s",
  async (outcome) => {
    const root = await mkdtemp(join(tmpdir(), "otr-v3-ordinary-"));
    const database = join(root, "task.sqlite");
    let sql = new DatabaseSync(database);
    try {
      const actor = randomUUID(),
        reader = randomUUID(),
        trip = randomUUID();
      const analysis = randomUUID(),
        fileId = randomUUID(),
        documentId = randomUUID();
      const original = Buffer.from("Rail museum on 2026-12-14");
      const manifest = {
        version: "otr.import.local-first/1",
        tripId: trip,
        mode: "UNIVERSAL",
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
      } as DevBackendGateway;
      const bytes = new Map<string, Uint8Array>();
      const raw = new Map<string, { pin: Pin; binding: unknown }>();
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
        if (outcome === "unknown") throw Error("FIXTURE_CONNECTION_LOST");
        return {
          status: 200,
          redirected: false,
          body: (async function* () {
            yield Buffer.from(
              JSON.stringify({
                id: "fixture-deepseek-request",
                model: "deepseek-flash",
                choices: [
                  {
                    finish_reason: "stop",
                    message: {
                      content: JSON.stringify({
                        items: [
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
          validateImage: async () => {
            throw Error("UNEXPECTED_IMAGE");
          },
          async provision(scope, request, write) {
            const token =
              request.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
            return {
              selectProvider: legacySelect,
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
          coreConnection: { read: { capabilities: coreCapability } } as never,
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
      expect((await start()).status).toBe(202);
      expect((await upload(Buffer.alloc(original.length, 1))).status).toBe(422);
      expect(send).not.toHaveBeenCalled();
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
        expect((await (await get("", "editor", "&execution=1")).json()).state).toBe("NEEDS_ACTION");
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
      sql.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
