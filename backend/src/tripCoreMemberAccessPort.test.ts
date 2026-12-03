import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createCoreMemberAccessPort } from "./tripCoreMemberAccess";
import {
  actor,
  trip,
  memberCommand,
  memberReceipt,
} from "./__fixtures__/tripCoreMemberAccess";
import type { CorePgConnection } from "./tripCoreV2PgStorage";
const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const setupSql = "BEGIN ISOLATION LEVEL READ COMMITTED; SET LOCAL statement_timeout='5000ms'; SET LOCAL lock_timeout='1000ms'; SET LOCAL idle_in_transaction_session_timeout='5000ms'";
const receiptSql = "SELECT public.trip_core_member_access($1::uuid,$2::uuid,$3::text,$4::jsonb) AS result";
function fixture(raw: unknown, failure?: "setup" | "denied" | "commit", rollbackLost = false) {
  const queries: { sql: string; parameters?: readonly unknown[] }[] = [];
  const retire = vi.fn();
  const connection: CorePgConnection = {
    withLease: async (work) =>
      work({
        retire,
        query: async (sql, parameters) => {
          queries.push({ sql, parameters });
          if (sql === setupSql && failure === "setup") throw Error("SET_FAILED_AFTER_BEGIN");
          if (sql === receiptSql && failure === "denied")
            throw Object.assign(Error("NOT_VISIBLE"), { code: "42501" });
          if (sql === "COMMIT" && failure === "commit") throw Error("COMMIT_ACK_LOST");
          if (sql === "ROLLBACK" && rollbackLost) throw Error("ROLLBACK_ACK_LOST");
          return {
            rows: sql.startsWith("SELECT public.trip_core_member_access")
              ? [{ result: raw }]
              : [],
          };
        },
      }),
  };
  return { port: createCoreMemberAccessPort(connection, hash), queries, retire };
}
it("validates exact result before COMMIT in the same authoritative transaction", async () => {
  const q = memberCommand(),
    raw = {
      projection: "FULL",
      domainReceiptId: q.operationId,
      receipt: await memberReceipt(q),
    },
    f = fixture(raw);
  expect((await f.port.execute(actor, trip, q)).receipt).toEqual(raw.receipt);
  expect(f.queries.at(-1)?.sql).toBe("COMMIT");
  const rpc = f.queries.find((x) =>
    x.sql.startsWith("SELECT public.trip_core_member_access"),
  )!;
  expect(rpc.parameters?.slice(0, 3)).toEqual([actor, trip, "EXECUTE"]);
  expect(JSON.parse(rpc.parameters![3] as string).command).toEqual(q);
});
it("bad result aborts the effect and receipt together", async () => {
  const q = memberCommand(),
    raw = {
      projection: "FULL",
      domainReceiptId: q.operationId,
      receipt: await memberReceipt(q),
    },
    f = fixture({
      ...raw,
      receipt: { ...raw.receipt, actorAccountId: q.payload.targetAccountId },
    });
  await expect(f.port.execute(actor, trip, q)).rejects.toThrow();
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
  expect(f.queries.some((x) => x.sql === "COMMIT")).toBe(false);
});
it("lost commit acknowledgement never automatically resends or changes operation", async () => {
  const q = memberCommand(),
    f = fixture(
      {
        projection: "FULL",
        domainReceiptId: q.operationId,
        receipt: await memberReceipt(q),
      },
      "commit",
    );
  await expect(f.port.execute(actor, trip, q)).rejects.toThrow("COMMIT_ACK_LOST");
  expect(
    f.queries.filter((x) => x.sql.startsWith("SELECT public.trip_core_member_access")),
  ).toHaveLength(1);
});
it("commits a missing original receipt after one parameter-free setup query", async () => {
  const q = memberCommand(),
    f = fixture(null);
  expect(await f.port.readOperation(actor, trip, q.operationId)).toBeNull();
  expect(f.queries).toEqual([
    { sql: setupSql, parameters: undefined },
    { sql: receiptSql, parameters: [actor, trip, "RECEIPT", JSON.stringify({ operationId: q.operationId })] },
    { sql: "COMMIT", parameters: undefined },
  ]);
});
it("returns the validated original member receipt through the same scoped RPC", async () => {
  const q = memberCommand();
  const raw = { projection: "FULL", domainReceiptId: q.operationId, receipt: await memberReceipt(q) };
  const f = fixture(raw);
  expect(await f.port.readOperation(actor, trip, q.operationId)).toEqual(raw);
  expect(f.queries.map(({ sql }) => sql)).toEqual([setupSql, receiptSql, "COMMIT"]);
});
it("propagates receipt denial and rolls back without treating it as absent", async () => {
  const f = fixture(null, "denied");
  await expect(f.port.readOperation(actor, trip, memberCommand().operationId)).rejects.toMatchObject({
    message: "NOT_VISIBLE", code: "42501",
  });
  expect(f.queries.map(({ sql }) => sql)).toEqual([setupSql, receiptSql, "ROLLBACK"]);
  expect(f.retire).not.toHaveBeenCalled();
});
it.each([false, true])("rolls back partial setup before the member RPC (rollback lost: %s)", async (rollbackLost) => {
  const f = fixture(null, "setup", rollbackLost);
  await expect(f.port.readOperation(actor, trip, memberCommand().operationId))
    .rejects.toThrow("SET_FAILED_AFTER_BEGIN");
  expect(f.queries.map(({ sql }) => sql)).toEqual([setupSql, "ROLLBACK"]);
  expect(f.retire).toHaveBeenCalledTimes(rollbackLost ? 1 : 0);
});
it("access loss is scoped to B's own authenticated Account/Trip, never A's receipt", async () => {
  const q = memberCommand(),
    f = fixture({
      schemaId: "otr.trip.core-access-loss/1",
      accountId: q.payload.targetAccountId,
      tripId: trip,
      personId: q.payload.personId,
      state: "ACCESS_REVOKED",
      coreReference: { epoch: q.payload.coreEpoch, revision: 11, accessRevision: 8 },
    });
  await expect(f.port.observeAccessLoss(actor, trip)).rejects.toThrow(
    "MEMBER_ACCESS_RESULT_BINDING",
  );
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
});
