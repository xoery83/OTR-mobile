import { expect, it, vi } from "vitest";
import type { CorePgConnection } from "./tripCoreV2PgStorage";
import { runAuthQaCloseControl } from "./authQaCloseControl";
function fixture(values: (boolean | Error)[]) {
  const leases: string[][] = [],
    pins: unknown[][] = [];
  const connection: CorePgConnection = {
    async withLease(work) {
      const trace: string[] = [];
      leases.push(trace);
      return work({
        retire: vi.fn(),
        async query(sql: string, args: unknown[] = []) {
          trace.push(sql);
          if (sql.startsWith("SELECT")) {
            pins.push(args);
            const closed = values.shift();
            if (closed instanceof Error) throw closed;
            return { rows: [{ closed }] };
          }
          return { rows: [] };
        },
      });
    },
  };
  return { connection, leases, pins };
}
it("close is followed by independent READ ONLY verification with exact QA pins", async () => {
  const f = fixture([true, true]);
  expect(await runAuthQaCloseControl(f.connection, true)).toEqual({
    status: "AUTH_QA_POLICY_CLOSED",
    closed: true,
  });
  expect(f.leases.map((trace) => [trace[0], trace.at(-1)])).toEqual([
    ["BEGIN", "COMMIT"],
    ["BEGIN READ ONLY", "COMMIT"],
  ]);
  expect(f.pins).toEqual([[true], [false]]);
});
it("verify cannot issue a closing mutation and reports ACTIVE accurately", async () => {
  const f = fixture([false]);
  expect(await runAuthQaCloseControl(f.connection, false)).toEqual({
    status: "AUTH_QA_POLICY_ACTIVE",
    closed: false,
  });
  expect(f.leases).toHaveLength(1);
  expect(f.leases[0][0]).toBe("BEGIN READ ONLY");
  expect(f.pins[0][0]).toBe(false);
});
it("ambiguous close cannot report CLOSED or continue to another write", async () => {
  const f = fixture([]);
  await expect(runAuthQaCloseControl(f.connection, true)).rejects.toThrow(
    "AUTH_QA_CLOSURE_UNCONFIRMED",
  );
  expect(f.leases).toHaveLength(1);
  expect(f.leases[0].at(-1)).toBe("ROLLBACK");
});

it.each([
  ["40001", "AUTH_QA_CLOSE_CAS_FAILED"],
  ["PT409", "AUTH_QA_CLOSE_CAS_FAILED"],
  ["40001", "could not serialize access due to concurrent update"],
] as const)("preserves the operator SQL failure and permits read-only reconciliation (%s)", async (code, message) => {
  const failure = Object.assign(new Error(message), { code });
  const f = fixture([failure, false]);
  await expect(runAuthQaCloseControl(f.connection, true)).rejects.toBe(failure);
  expect(f.leases.map((trace) => [trace[0], trace.at(-1)])).toEqual([["BEGIN", "ROLLBACK"]]);
  await expect(runAuthQaCloseControl(f.connection, false)).resolves.toMatchObject({
    status: "AUTH_QA_POLICY_ACTIVE",
  });
  expect(f.pins).toEqual([[true], [false]]);
  expect(f.leases[1][0]).toBe("BEGIN READ ONLY");
});
