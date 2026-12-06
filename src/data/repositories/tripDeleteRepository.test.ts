import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { createApiClient } from "@/data/api/client";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  tripLifecycleRequestSchema,
  type TripLifecycleReceipt,
} from "@/domain/trip/tripLifecycleContract";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import { migrations } from "../db/migrations";
import { createTripDeleteRepository } from "./tripDeleteRepository";

vi.mock("../auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));

it.each(["transport loss", "unverified gateway conflict"])(
  "keeps one original delete across %s and hides the Trip only after receipt recovery",
  async (failure) => {
    using sqlite = new DatabaseSync(":memory:");
    for (const migration of migrations) sqlite.exec(migration.sql);
    const database = serializeDatabaseTransactions({
      async getFirstAsync<T>(query: string, ...parameters: unknown[]) {
        return (sqlite.prepare(query).get(...(parameters as never[])) ??
          null) as T | null;
      },
      async getAllAsync<T>(query: string, ...parameters: unknown[]) {
        return sqlite.prepare(query).all(...(parameters as never[])) as T[];
      },
      async runAsync(query: string, ...parameters: unknown[]) {
        return sqlite.prepare(query).run(...(parameters as never[])) as never;
      },
      async withTransactionAsync(work: () => Promise<void>) {
        sqlite.exec("BEGIN");
        try {
          await work();
          sqlite.exec("COMMIT");
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    });
    const actor = randomUUID();
    const tripId = randomUUID();
    const scope = { accountId: actor, generation: getAccountGeneration() };
    const hash = "a".repeat(64);
    let time = new Date("2026-12-07T00:00:00Z");
    let ownReceipt: TripLifecycleReceipt | null = null;
    let receiptVisible = false;
    let receiptTemporarilyForbidden = false;
    const fetcher = vi.fn<typeof fetch>(async (url, options) => {
      if (options?.method === "POST") {
        const request = tripLifecycleRequestSchema.parse(
          JSON.parse(String(options.body)),
        );
        ownReceipt = {
          request,
          operationId: request.operationId,
          tripId,
          actorAccountId: actor,
          resultMetadataRevision: 3,
          outcome: "APPLIED",
          state: "DELETED",
          committedAt: time.toISOString(),
        };
        if (failure === "unverified gateway conflict")
          return Response.json({ error: { code: "REVISION_CONFLICT" } }, { status: 409 });
        throw Error("lost response after accepted deletion");
      }
      if (String(url).includes("/delete-operations/")) {
        if (receiptTemporarilyForbidden)
          return Response.json(
            { error: { code: "TRIP_READ_FORBIDDEN" } },
            { status: 403 },
          );
        return receiptVisible
          ? Response.json(ownReceipt)
          : Response.json({ error: { code: "OPERATION_UNKNOWN" } }, { status: 404 });
      }
      return Response.json({
        version: "otr.lifecycle.read/1",
        actorAccountId: actor,
        tripId,
        metadataRevision: 2,
        graphHash: hash,
        state: "ACTIVE",
        availableActions: ["DELETE"],
        impact: {
          affectedItems: [],
          hasFinancialReferences: true,
          changesOriginalFiles: false,
          warnings: [],
        },
        observedAt: time.toISOString(),
      });
    });
    const reopen = () =>
      createTripDeleteRepository(
        database,
        async () => actor,
        () =>
          createApiClient({
            baseUrl: "http://localhost:3000",
            accessToken: "fixture",
            fetchImplementation: fetcher,
          }),
        () => time.toISOString(),
      );
    expect(await reopen().isPending(tripId)).toBe(false);
    const initial = await reopen().prepare(tripId);
    expect(initial.recovering).toBe(false);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM sync_operations").get()).toEqual({
      n: 0,
    });
    expect(await initial.execute()).toBe("PENDING");
    expect(ownReceipt).not.toBeNull();

    expect(await reopen().isPending(tripId)).toBe(true);
    receiptTemporarilyForbidden = true;
    const recovery = await reopen().prepare(tripId);
    expect(recovery.recovering).toBe(true);
    expect(await recovery.execute()).toBe("PENDING");
    const posts = () =>
      fetcher.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(posts()).toHaveLength(1);
    expect(
      sqlite.prepare("SELECT COUNT(*) AS n FROM trip_deletion_tombstones").get(),
    ).toEqual({ n: 0 });

    time = new Date(time.valueOf() + 300_000);
    receiptTemporarilyForbidden = false;
    receiptVisible = true;
    await reopen().resume(scope);
    expect(await reopen().isPending(tripId)).toBe(false);
    expect(posts()).toHaveLength(1);
    expect(
      sqlite.prepare("SELECT account_id,trip_id FROM trip_deletion_tombstones").all(),
    ).toEqual([{ account_id: actor, trip_id: tripId }]);
    expect(sqlite.prepare("SELECT id,status FROM sync_operations").all()).toEqual([
      { id: ownReceipt!.operationId, status: "COMPLETED" },
    ]);
  },
);
