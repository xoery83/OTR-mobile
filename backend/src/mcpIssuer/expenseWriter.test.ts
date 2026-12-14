import { expect, it, vi } from "vitest";
import { BackendError } from "../app";
import { assertMcpIssuerExpenseWriterReady, bindMcpIssuerExpenseWriter, bindMcpIssuerJourneyCurrencyWriter, bindMcpIssuerPaymentRecordWriter, type PreparedExpenseWrite, type PreparedPaymentRecordWrite } from "./expenseWriter";

const args = {
  actor_user: "subject",
  target_journey: "trip",
  target_expense: "expense",
  envelope_value: { idempotencyKey: "original-key", commandId: "command-id" },
  reason_value: null,
  prepared_revision: 4,
  historical_base_value: null,
  eligibility_value: "DIRECT",
  response_body_value: { canonical: true },
  rate_snapshot_value: null,
  resolution_value: null,
} as PreparedExpenseWrite;
const wireBody = { envelope: args.envelope_value };
const signal = new AbortController().signal;

it("checks the raw owner admission on the exact transaction and commits returned durable conflicts", async () => {
  const returned = { error: { code: "REVISION_CONFLICT" } };
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("mcp_issuer_execute_typed_expense_with_evidence") ? [{ result: { data: returned, freshBusinessMutation: false } }] : [],
  }));
  const lease = { query, retire: vi.fn() };
  const admit = vi.fn(async () => true);
  const writer = bindMcpIssuerExpenseWriter({ withLease: (fn) => fn(lease) }, { admit, wireBody, signal });
  expect(await writer(args)).toEqual({ data: returned, error: null, freshBusinessMutation: false });
  expect(admit).toHaveBeenCalledExactlyOnceWith("subject", {
    operationId: "original-key",
    tripId: "trip",
  }, wireBody, lease);
  expect(query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN", expect.stringContaining("mcp_issuer_execute_typed_expense_with_evidence"), "COMMIT",
  ]);
});

it.each([
  [false, { status: 401, code: "MCP_WRITE_ADMISSION_DENIED" }],
  [new BackendError(503, "MCP_WRITE_UNAVAILABLE_QUERY_ORIGINAL", "Unavailable"), {
    status: 503, code: "MCP_WRITE_UNAVAILABLE_QUERY_ORIGINAL",
  }],
] as const)("rolls back before Expense SQL when live authorization returns %s", async (admission, expected) => {
  const query = vi.fn(async (_sql: string) => ({ rows: [] }));
  const lease = { query, retire: vi.fn() };
  const writer = bindMcpIssuerExpenseWriter({ withLease: (fn) => fn(lease) }, {
    admit: async () => {
      if (admission instanceof Error) throw admission;
      return admission;
    }, wireBody, signal,
  });
  await expect(writer(args)).rejects.toMatchObject(expected);
  expect(query.mock.calls).toEqual([["BEGIN"], ["ROLLBACK"]]);
});

it("distinguishes a pre-commit CAS rejection from an uncertain commit response", async () => {
  const pg = Object.assign(new Error("REVISION_CONFLICT"), { code: "P0001" });
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("mcp_issuer_execute_typed_expense_with_evidence"))
      return { rows: [{ result: { data: { receipt: "original" }, freshBusinessMutation: true } }] };
    if (sql === "COMMIT") throw pg;
    return { rows: [] };
  });
  const lease = { query, retire: vi.fn() };
  const writer = bindMcpIssuerExpenseWriter({ withLease: (fn) => fn(lease) }, {
    admit: async () => true, wireBody, signal,
  });
  query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(pg);
  expect(await writer(args)).toEqual({ data: null, error: { code: "P0001", message: "REVISION_CONFLICT" } });
  expect(query.mock.calls.at(-1)).toEqual(["ROLLBACK"]);
  await expect(writer(args)).rejects.toBe(pg);
  expect(query.mock.calls.at(-1)).toEqual(["ROLLBACK"]);
});

it.each([true, false])("binds the original Payment Record key to the owning writer lease (%s)", async (allowed) => {
  const payment = {
    actor_user: "subject", target_journey: "trip", target_expense: "expense",
    idempotency_key_value: "original-payment-key", payload_hash_value: "a".repeat(64),
    payment_value: { ...wireBody, localId: "different-from-key" }, response_body_value: { serverId: "original-receipt" },
  } as unknown as PreparedPaymentRecordWrite;
  const returned = { ...payment.response_body_value as object, idempotentReplay: true };
  const query = vi.fn(async (sql: string, _params?: readonly unknown[]) => ({
    rows: sql.includes("mcp_issuer_add_payment_record") ? [{ result: returned }] : [],
  }));
  const lease = { query, retire: vi.fn() };
  const admit = vi.fn(async () => allowed);
  const writer = bindMcpIssuerPaymentRecordWriter({ withLease: (fn) => fn(lease) }, {
    admit, wireBody: payment.payment_value, signal,
  });
  if (allowed) {
    expect(await writer(payment)).toEqual({ data: returned, error: null });
    expect(query.mock.calls).toEqual([
      ["BEGIN"],
      [expect.stringContaining("mcp_issuer_add_payment_record"), [
        "subject", "trip", "expense", "original-payment-key", "a".repeat(64),
        JSON.stringify(payment.payment_value), JSON.stringify(payment.response_body_value),
      ]],
      ["COMMIT"],
    ]);
  } else {
    await expect(writer(payment)).rejects.toMatchObject({ status: 401, code: "MCP_WRITE_ADMISSION_DENIED" });
    expect(query.mock.calls).toEqual([["BEGIN"], ["ROLLBACK"]]);
  }
  expect(admit).toHaveBeenCalledExactlyOnceWith("subject", {
    operationId: "original-payment-key", tripId: "trip",
  }, payment.payment_value, lease);
});

it("delegates typed chain resolution only using its matched write lease", async () => {
  const decision = { contractVersion: 2, choice: "KEEP_SERVER", reason: "Verify original decision" };
  const returned = { resolutionReceipt: { operationId: "command-id", disposition: "KEPT_SERVER" } };
  const query = vi.fn(async (sql: string, _params?: readonly unknown[]) => ({
    rows: sql.includes("mcp_issuer_resolve_typed_expense") ? [{ result: returned }] : [],
  }));
  const lease = { query, retire: vi.fn() };
  const admit = vi.fn(async () => true);
  const connection = { withLease: <T>(fn: (tx: typeof lease) => Promise<T>) => fn(lease) };
  const plain = bindMcpIssuerExpenseWriter(connection, { admit, wireBody, signal });
  const resolve = bindMcpIssuerExpenseWriter(connection, {
    admit, wireBody: decision, signal, resolution: true,
  });
  await expect(plain({ ...args, resolution_value: decision })).rejects.toMatchObject({
    code: "MCP_EXPENSE_WRITER_CONTEXT_INVALID",
  });
  await expect(resolve(args)).rejects.toMatchObject({ code: "MCP_EXPENSE_WRITER_CONTEXT_INVALID" });
  expect(query).not.toHaveBeenCalled();
  expect(await resolve({ ...args, resolution_value: decision })).toEqual({ data: returned, error: null });
  expect(admit).toHaveBeenCalledExactlyOnceWith(
    "subject", { operationId: "original-key", tripId: "trip" }, decision, lease,
  );
  expect(query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN", expect.stringContaining("mcp_issuer_resolve_typed_expense"), "COMMIT",
  ]);
  expect(query.mock.calls[1][1]?.at(-1)).toBe(JSON.stringify(decision));
});

it.each([true, false])("probes the isolated writer catalog before use (ready %s)", async (ready) => {
  const query = vi.fn(async (sql: string, _parameters?: readonly unknown[]) => {
    if (sql.includes("AS ready")) return { rows: [{ ready }] };
    if (sql.includes("pg_try_advisory_xact_lock")) return { rows: [{ acquired: true, pid: 55 }] };
    return { rows: [] };
  });
  const retire = vi.fn();
  const observesPlacement = vi.fn(async () => true);
  const check = assertMcpIssuerExpenseWriterReady(
    { withLease: (work) => work({ query, retire }) },
    "isolated_fixture",
    observesPlacement,
  );
  if (ready) await expect(check).resolves.toBeUndefined();
  else await expect(check).rejects.toThrow("MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY");
  expect(query.mock.calls).toEqual([
    ["BEGIN READ ONLY"],
    [expect.stringContaining("pg_is_in_recovery"), ["isolated_fixture", [
      expect.stringContaining("mcp_issuer_execute_typed_expense_with_evidence("),
      expect.stringContaining("mcp_issuer_add_payment_record("),
      expect.stringContaining("mcp_issuer_resolve_typed_expense("),
      expect.stringContaining("mcp_issuer_lock_write_binding("),
      expect.stringContaining("mcp_issuer_lock_write_consent("),
    ], false]],
    ...(ready ? [[expect.stringContaining("pg_try_advisory_xact_lock"), [expect.any(Number), expect.any(Number)]]] : []),
    [ready ? "COMMIT" : "ROLLBACK"],
  ]);
  if (ready) expect(observesPlacement).toHaveBeenCalledExactlyOnceWith(
    [...(query.mock.calls[2][1] ?? []), 55], expect.any(AbortSignal),
  );
  else expect(observesPlacement).not.toHaveBeenCalled();
  expect(retire).not.toHaveBeenCalled();
});

it.each([false, true])("refuses a missing database witness or an already held probe key (acquired=%s)", async (acquired) => {
  const query = vi.fn<import("../tripCoreV2PgStorage").CorePgLease["query"]>()
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ ready: true }] })
    .mockResolvedValueOnce({ rows: [{ acquired, pid: 55 }] })
    .mockResolvedValueOnce({ rows: [] });
  const observesPlacement = vi.fn(async () => false);
  await expect(assertMcpIssuerExpenseWriterReady(
    { withLease: (work) => work({ query, retire: vi.fn() }) },
    "isolated_fixture",
    observesPlacement,
  )).rejects.toThrow("MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY");
  expect(query.mock.calls.at(-1)).toEqual(["ROLLBACK"]);
  expect(observesPlacement).toHaveBeenCalledTimes(acquired ? 1 : 0);
});

it("retires the writer lease when the failed startup probe cannot roll back", async () => {
  const query = vi.fn<import("../tripCoreV2PgStorage").CorePgLease["query"]>()
    .mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(Error("probe error"))
    .mockRejectedValueOnce(Error("rollback error"));
  const retire = vi.fn();
  await expect(assertMcpIssuerExpenseWriterReady(
    { withLease: (work) => work({ query, retire }) },
    "isolated_fixture",
    vi.fn(async () => true),
  )).rejects.toThrow("MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY");
  expect(query.mock.calls.at(-1)).toEqual(["ROLLBACK"]);
  expect(retire).toHaveBeenCalledOnce();
});


it("uses the signed Consent session and validates the receipt before committing currency", async () => {
  const body = { proposedCurrency: "EUR", baseSettingsRevision: 3, previewDigest: "b".repeat(64) };
  const returned = {
    changeId: "7f97eb3f-3530-59a8-8454-d9c64fef75b2",
    settlementCurrency: "EUR", settlementScale: 2, settingsRevision: 4,
    affectedExpenses: 1, unresolvedExpenses: 0, idempotentReplay: false,
  };
  const query = vi.fn(async (sql: string, _params?: readonly unknown[]) => ({
    rows: sql.includes("mcp_issuer_commit_approved_journey_currency") ? [{ result: returned }] : [],
  }));
  const lease = { query, retire: vi.fn() };
  const admit = vi.fn(async () => true);
  const selectCurrencyScope = vi.fn(async () => { await query("SET LOCAL fixture_currency_scope"); });
  const writer = bindMcpIssuerJourneyCurrencyWriter({ withLease: (work) => work(lease) }, { sessionId: "session", clientId: "client" }, {
    admit, wireBody: body, signal,
  }, selectCurrencyScope);
  expect(await writer("account", "trip", "operation", body)).toEqual({ data: returned, error: null });
  expect(admit).toHaveBeenCalledExactlyOnceWith("account", { tripId: "trip", operationId: "operation" }, body, lease);
  expect(query.mock.calls).toEqual([
    ["BEGIN"],
    ["SET LOCAL fixture_currency_scope"],
    [expect.stringContaining("mcp_issuer_commit_approved_journey_currency"), [
      "session", "account", "client", "trip", "operation", JSON.stringify(body),
    ]],
    ["COMMIT"],
  ]);
});
