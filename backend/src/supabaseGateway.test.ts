import { describe, expect, it, vi } from "vitest";
import { personalSettlementReviewResponseSchema } from "../../src/data/api/ledgerSettlementContracts";

import {
  createSupabaseDevGateway,
  normalizeSettlementSource,
  safeEconomicDateEdit,
  rateQuoteRowToDto,
  eligibleReferenceCandidate,
  personalPaymentBackendError,
  personalPaymentRowToDto,
  readDownloadableReceipt,
  deleteExpenseReceipt,
  ocrReceipt,
} from "./supabaseGateway";

it("does not use a Stage 4B guard fixture as the canonical Settlement head", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const headQueries: URL[] = [];
  const profileName = "旅".repeat(256);
  let tripName = "Owner";
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    let body: unknown = [];
    if (url.pathname.endsWith("/rpc/ledger_settlement_source_7_1")) {
      body = {
        journeyId: id,
        throughTimestamp: JSON.parse(String(init?.body)).through_timestamp_value,
        settlementCurrency: "NZD",
        settlementScale: 2,
        settingsRevision: 1,
        members: [{ memberId: id, displayNameSnapshot: tripName }],
        expenses: [],
      };
    } else if (url.pathname.endsWith("/rpc/ledger_settlement_member_names")) {
      expect(JSON.parse(String(init?.body))).toEqual({
        actor_user: id, target_journey: id, target_members: [id],
      });
      body = [{ memberId: id, displayName: profileName, source: "ACCOUNT_PROFILE" }];
    } else if (url.pathname.endsWith("/rpc/ledger_personal_financial_source_3b")) {
      body = {};
    } else if (url.pathname.endsWith("/journey_members")) {
      body = [{ id, role: "owner", display_name: tripName }];
    } else if (url.pathname.endsWith("/settlements")) {
      if (url.searchParams.has("limit")) headQueries.push(url);
      body = url.searchParams.has("algorithm_version")
        ? []
        : [{ id, revision: 1, input_digest: `stage4b-${id}` }];
    }
    return Response.json(body);
  });
  try {
    const gateway = createSupabaseDevGateway({
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      secretKey: "dev-test-secret",
      publishableKey: "dev-test-public",
    });
    const review = await gateway.readPersonalSettlementReview(id, id);
    expect(personalSettlementReviewResponseSchema.safeParse(review).success).toBe(true);
    expect(review.statement.settlementId).toBeNull();
    tripName = "";
    const fallbackReview = personalSettlementReviewResponseSchema.parse(
      await gateway.readPersonalSettlementReview(id, id),
    );
    expect(fallbackReview.coverage).toMatchObject([
      { memberId: id, displayName: profileName, displayNameSource: "ACCOUNT_PROFILE" },
    ]);
    expect(fallbackReview.statementFingerprint).toBe(review.statementFingerprint);
    expect(
      (await gateway.previewLedgerSettlement(id, id, "2026-09-28T00:00:00Z"))
        .confirmedSettlement,
    ).toBeNull();
    expect(headQueries.length).toBeGreaterThanOrEqual(2);
    expect(
      headQueries.every(
        (url) =>
          url.searchParams.get("algorithm_version") === "eq.ledger-settlement-greedy-v1",
      ),
    ).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  ["preview", "settlement_review_preview_source", "42501", "42501"],
  ["finalized aggregate", "settlement_review_finalized_head", "42P01", null],
  ["network", "settlement_review_preview_source", "", null],
  ["financial", "settlement_review_financial_source", "PGRST202", "PGRST202"],
  ["checkpoint", "settlement_review_checkpoint", "private malformed code", null],
  ["coverage", "settlement_review_coverage", "42P01", "42P01"],
])("identifies the %s Settlement review dependency without logging DB detail", async (failed, stage, code, databaseCode) => {
  const id = "10000000-0000-4000-8000-000000000001";
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const databaseFailure = () =>
      Response.json({ code, message: "private provider detail", details: id }, { status: 400 });
    if (failed === "finalized aggregate" && url.pathname.endsWith("/settlements"))
      return Response.json([{ id, revision: 1, input_digest: "a".repeat(64) }]);
    if (failed === "finalized aggregate" && url.pathname.endsWith("/settlement_inputs"))
      return databaseFailure();
    if (url.pathname.endsWith("/rpc/ledger_settlement_source_7_1")) {
      if (failed === "network") throw new TypeError("private transport detail");
      if (failed === "preview") return databaseFailure();
      return Response.json({
        journeyId: id,
        throughTimestamp: JSON.parse(String(init?.body)).through_timestamp_value,
        settlementCurrency: "NZD",
        settlementScale: 2,
        settingsRevision: 1,
        members: [{ memberId: id, displayNameSnapshot: "Owner" }],
        expenses: [],
      });
    }
    if (url.pathname.endsWith("/rpc/ledger_personal_financial_source_3b"))
      return failed === "financial" ? databaseFailure() : Response.json({});
    if (url.pathname.endsWith("/journey_members"))
      return Response.json([{ id, role: "owner", display_name: "Owner" }]);
    if (url.pathname.endsWith("/ledger_settlement_review_checkpoints")) {
      const checkpoint = url.searchParams.has("reviewer_user_id");
      if ((checkpoint && failed === "checkpoint") || (!checkpoint && failed === "coverage"))
        return databaseFailure();
    }
    return Response.json([]);
  });
  try {
    const gateway = createSupabaseDevGateway({
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      secretKey: "dev-test-secret",
      publishableKey: "dev-test-public",
    });
    await expect(gateway.readPersonalSettlementReview(id, id)).rejects.toMatchObject({
      cause: { stage, databaseCode },
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("reads bounded Ledger capability facts and retries if a settlement finalizes in flight", async () => {
  const actor = "10000000-0000-4000-8000-000000000001";
  const trip = "10000000-0000-4000-8000-000000000002";
  const at = "2026-11-30T00:00:00.000000Z";
  const requests: URL[] = [];
  let status = "linked";
  let settlementExists = true;
  let finalizeOnRead = false;
  let sequence = 1;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname.endsWith("/rpc/read_trip_person_snapshot_v1")) {
      expect(init?.body).toBe(JSON.stringify({ target_trip: trip }));
      return Response.json({
        observedAt: at, personCount: 1, members: [{
          id: actor, user_id: actor, role: "owner", status, display_name: "Owner",
          updated_at: at, participation_active: true, participation_revision: 1,
        }],
      });
    }
    if (url.pathname.endsWith("/ledger_settings")) {
      expect(url.searchParams.get("journey_id")).toBe(`eq.${trip}`);
      return Response.json({ revision: 1 });
    }
    if (url.pathname.endsWith("/ledger_changes")) {
      expect(url.searchParams.get("journey_id")).toBe(`eq.${trip}`);
      return Response.json([{ sequence }]);
    }
    if (url.pathname.endsWith("/settlements")) {
      expect(url.searchParams.get("journey_id")).toBe(`eq.${trip}`);
      expect(url.searchParams.get("algorithm_version")).toBe("eq.ledger-settlement-greedy-v1");
      expect(url.searchParams.get("limit")).toBe("1");
      const found = settlementExists;
      if (finalizeOnRead) {
        finalizeOnRead = false;
        settlementExists = true;
        sequence += 1;
      }
      return Response.json(found ? [{ id: actor }] : []);
    }
    throw new Error("Unexpected Ledger aggregate read.");
  });
  try {
    const gateway = createSupabaseDevGateway({
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      secretKey: "dev-test-secret",
      publishableKey: "dev-test-public",
    });
    await expect(gateway.readLedgerCapabilityFacts!(actor, trip)).resolves.toMatchObject({
      actorAccountId: actor, tripId: trip, hasFinalizedSettlement: true,
      capabilities: { canRead: true, canCreateExpense: true, canFinalizeSettlement: true },
    });
    expect(requests).toHaveLength(7);

    status = "unlinked";
    settlementExists = false;
    await expect(gateway.readLedgerCapabilityFacts!(actor, trip)).resolves.toMatchObject({
      actorAccountId: actor, tripId: trip, hasFinalizedSettlement: false,
      capabilities: { canRead: false, canCreateExpense: false, canFinalizeSettlement: false },
    });
    expect(requests).toHaveLength(14);

    status = "linked";
    finalizeOnRead = true;
    await expect(gateway.readLedgerCapabilityFacts!(actor, trip)).resolves.toMatchObject({
      hasFinalizedSettlement: true,
    });
    expect(requests).toHaveLength(28);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("Expense attachment read permission", () => {
  function service(member: boolean, deleted = false) {
    return {
      from(table: string) {
        const builder = {
          select: () => builder,
          eq: () => builder,
          is: () => builder,
          maybeSingle: async () => ({
            error: null,
            data:
              table === "receipt_assets"
                ? {
                    id: "receipt",
                    expense_id: "expense",
                    created_by: "uploader",
                    deleted_at: deleted ? "2026-09-27T00:00:00Z" : null,
                  }
                : null,
          }),
          limit: async () => ({
            error: null,
            data: table === "journey_members" && member ? [{ id: "membership" }] : [],
          }),
        };
        return builder;
      },
    };
  }
  it("allows a Journey reader who did not upload the active Expense attachment", async () => {
    await expect(
      readDownloadableReceipt(service(true) as never, "reader", "journey", "receipt"),
    ).resolves.toMatchObject({ created_by: "uploader" });
  });
  it("denies a nonmember and denies tombstoned content", async () => {
    await expect(
      readDownloadableReceipt(service(false) as never, "outsider", "journey", "receipt"),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      readDownloadableReceipt(
        service(true, true) as never,
        "reader",
        "journey",
        "receipt",
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("Expense attachment tombstone mutation", () => {
  it("is idempotent and preserves the receipt row and object path", async () => {
    const row = {
      id: "receipt",
      local_id: "local",
      journey_id: "journey",
      expense_id: "expense",
      deleted_at: null as string | null,
      object_path: "private/original",
      mime_type: "image/jpeg",
      size_bytes: 3,
      sha256: "a".repeat(64),
      upload_status: "UPLOADED",
      ocr_status: "PENDING",
      ocr_suggestion: null,
      created_at: "now",
      updated_at: "now",
    };
    const service = {
      from(table: string) {
        const builder = {
          select: () => builder,
          eq: () => builder,
          is: () => builder,
          update: (patch: { deleted_at: string }) => {
            row.deleted_at = patch.deleted_at;
            return builder;
          },
          maybeSingle: async () => ({
            error: null,
            data: table === "receipt_assets" ? row : null,
          }),
          limit: async () => ({ error: null, data: [] }),
        };
        return builder;
      },
    };
    const first = await deleteExpenseReceipt(service as never, "journey", "receipt");
    const retry = await deleteExpenseReceipt(service as never, "journey", "receipt");
    expect(first.idempotentReplay).toBe(false);
    expect(retry.idempotentReplay).toBe(true);
    expect(retry.entity).toMatchObject({
      deletedAt: row.deleted_at,
      objectPath: "private/original",
    });
  });
});

it("rejects direct OCR on an already linked Expense attachment", async () => {
  const service = {
    from() {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({
          error: null,
          data: {
            id: "receipt",
            expense_id: "expense",
            deleted_at: null,
          },
        }),
      };
      return builder;
    },
  };
  await expect(
    ocrReceipt(service as never, {} as never, "uploader", "journey", "receipt", "retry"),
  ).rejects.toMatchObject({ status: 409, code: "EXPENSE_SCAN_NOT_AVAILABLE" });
});

describe("Phase C reference candidate eligibility", () => {
  const expense = {
    economicDate: "2026-07-12",
    original: { minor: 10000, currency: "EUR", scale: 2 },
  } as Parameters<typeof eligibleReferenceCandidate>[0];
  const quote: NonNullable<Parameters<typeof eligibleReferenceCandidate>[2]> = {
    id: "quote",
    journeyId: "journey",
    economicDate: "2026-07-12",
    referenceDate: "2026-07-10",
    effectiveDate: "2026-07-10",
    quoteCurrency: "EUR",
    baseCurrency: "NZD",
    policyVersion: "ECB_DAILY_V1",
    provider: "ECB",
    sourceReference:
      "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html",
    providerReference:
      "https://api.frankfurter.dev/v2/providers/ecb/rate/EUR/NZD?date=2026-07-12",
    expiresAt: "2026-10-17T00:00:00Z",
    decimalRate: "1.9608",
    observedAt: "2026-09-17T00:00:00Z",
  };
  const now = new Date("2026-09-17T00:00:00Z");

  it("accepts a real Friday reference for a Sunday economic date", () => {
    expect(
      eligibleReferenceCandidate(
        expense,
        { economicDate: "2026-07-12" },
        quote,
        "NZD",
        now,
      ),
    ).toBe(true);
  });
  it.each([
    [{ economicDate: "2026-07-11" }, "request date"],
    [{ referenceDate: "2026-07-13", effectiveDate: "2026-07-13" }, "future reference"],
    [{ referenceDate: "2026-07-04", effectiveDate: "2026-07-04" }, "over seven days"],
    [{ baseCurrency: "USD" }, "old Journey currency"],
    [{ quoteCurrency: "USD" }, "wrong direction"],
    [{ provider: "OTHER" }, "unapproved source"],
    [{ expiresAt: "2026-09-16T00:00:00Z" }, "expired candidate"],
  ])("rejects %s (%s)", (change, _label) => {
    expect(
      eligibleReferenceCandidate(
        expense,
        { economicDate: "2026-07-12" },
        { ...quote, ...change },
        "NZD",
        now,
      ),
    ).toBe(false);
  });
  it("rejects a forged request economic date", () => {
    expect(
      eligibleReferenceCandidate(
        expense,
        { economicDate: "2026-07-15" },
        quote,
        "NZD",
        now,
      ),
    ).toBe(false);
  });
});

const productionUrl = "https://bobwhxjxqpehzecwmwqe.supabase.co";

describe("B2 decimal projection", () => {
  it("takes generated numeric text rather than a rounded PostgREST JSON number", () => {
    const quote = rateQuoteRowToDto({
      id: "quote",
      journey_id: "journey",
      quote_currency: "EUR",
      base_currency: "NZD",
      decimal_rate: 1.9808,
      decimal_rate_text: "1.980800000000000001",
      effective_date: "2026-07-15",
      economic_date: "2026-07-15",
      reference_date: "2026-07-15",
      policy_version: "ECB_DAILY_V1",
      observed_at: "2026-09-17T00:00:00Z",
      provider: "ECB",
      provider_reference: "api",
      source_reference: "source",
      expires_at: "2026-10-17T00:00:00Z",
    });
    expect(quote.decimalRate).toBe("1.980800000000000001");
  });
});

describe("normalizeSettlementSource", () => {
  it("keeps PostgreSQL numeric valuation rates canonical as strings", () => {
    const source = {
      expenses: [{ valuation: { decimalRate: 2 } }],
    } as unknown as Parameters<typeof normalizeSettlementSource>[0];

    expect(normalizeSettlementSource(source).expenses[0]?.valuation?.decimalRate).toBe(
      "2",
    );
  });
});

describe("economic date compatibility", () => {
  it("invalidates a cross-currency valuation when an old edit omits the date", () => {
    const current = {
      economicDate: "2026-07-15",
      occurredAt: "2026-07-15T00:30:00Z",
    } as Parameters<typeof safeEconomicDateEdit>[0];
    const submitted = {
      occurredAt: current.occurredAt,
      businessStatus: "ACCEPTED" as const,
      valuation: { policy: "REFERENCE_RATE" as const },
      splits: [{ settlementMinor: 100 }],
    } as Parameters<typeof safeEconomicDateEdit>[1];
    expect(safeEconomicDateEdit(current, submitted)).toMatchObject({
      economicDate: null,
      businessStatus: "RATE_REQUIRED",
      valuation: null,
      splits: [{ settlementMinor: null }],
    });
    expect(
      safeEconomicDateEdit(
        { ...current, economicDate: null },
        {
          ...submitted,
          economicDate: null,
          valuation: { ...submitted.valuation!, policy: "SAME_CURRENCY" },
        },
      ).valuation?.policy,
    ).toBe("SAME_CURRENCY");
  });
});

describe("Supabase Dev gateway target guard", () => {
  it("rejects the Production project before creating a client", () => {
    expect(() =>
      createSupabaseDevGateway({
        url: productionUrl,
        publishableKey: "synthetic",
        secretKey: "synthetic",
      }),
    ).toThrow("approved Supabase Dev project");
  });
});

describe("Settlement 2.0 Personal Payment gateway projection", () => {
  it("maps the Phase 1A row without deriving the entered equivalent", () => {
    expect(
      personalPaymentRowToDto({
        id: "74000000-0000-4000-8000-000000000001",
        journey_id: "10000000-0000-4000-8000-000000000001",
        owner_user_id: "20000000-0000-4000-8000-000000000001",
        owner_member_id: "30000000-0000-4000-8000-000000000001",
        counterparty_member_id: "30000000-0000-4000-8000-000000000002",
        direction: "PAID",
        amount_minor: 30_000,
        currency: "NZD",
        scale: 2,
        occurred_at: "2026-09-22T00:00:00Z",
        economic_date: "2026-09-22",
        economic_date_source: "LEGACY_DERIVED_UTC",
        note: null,
        recorded_equivalent_minor: 17_250,
        recorded_equivalent_currency: "AUD",
        recorded_equivalent_scale: 2,
        reference_rate_decimal: "0.575000000000000000",
        reference_rate_date: "2026-09-21",
        reference_source: "ECB",
        reference_provenance: { informational: true },
        revision: 1,
        created_at: "2026-09-22T00:00:00Z",
        updated_at: "2026-09-22T00:00:00Z",
        deleted_at: null,
      }),
    ).toMatchObject({
      recordedEquivalentMinor: 17_250,
      recordedEquivalentCurrency: "AUD",
      referenceRateDecimal: "0.575000000000000000",
      economicDateSource: "LEGACY_DERIVED_UTC",
    });
  });

  it.each([
    ["REVISION_CONFLICT", 409],
    ["IDEMPOTENCY_CONFLICT", 409],
    ["TRIP_WRITE_FORBIDDEN", 403],
    ["PERSONAL_PAYMENT_WRITE_FORBIDDEN", 403],
    ["ENTITY_NOT_FOUND", 404],
    ["PERSONAL_PAYMENT_SELF_COUNTERPARTY", 422],
  ])("maps %s to stable status %s", (message, status) => {
    expect(personalPaymentBackendError(message)).toMatchObject({
      message: expect.any(String),
      status,
    });
  });
});

it("recovers a committed MCP currency change after Review fails without resubmitting it", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const events: string[] = [];
  let pending = true;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const endpoint = url.pathname.split("/").at(-1);
    if (endpoint === "ledger_journey_currency_changes") {
      return Response.json(pending ? [{ id, journey_id: id }] : []);
    }
    if (endpoint === "journey_members")
      return Response.json({ user_id: id });
    if (endpoint === "ledger_acknowledge_mcp_currency_followup") {
      events.push("acknowledge");
      expect(JSON.parse(String(init?.body))).toEqual({ p_change: id, p_current_owner: id });
      pending = false;
      return Response.json("ACKNOWLEDGED");
    }
    if (endpoint === "ledger_list_personal_settlement_payments_1a")
      return Response.json([{ id, deleted_at: null }]);
    if (endpoint === "ledger_ensure_personal_payment_fx_projection_1c") {
      events.push("retarget");
      expect(JSON.parse(String(init?.body))).toEqual({
        target_payment: id,
        requested_target_currency: null,
      });
      return Response.json([]);
    }
    if (endpoint === "ledger_commit_journey_currency")
      throw new Error("Recovery attempted to resubmit the currency change");
    if (endpoint === "ledger_resolve_personal_payment_fx_projections_1c")
      return Response.json(0);
    return Response.json([]);
  });
  const config = {
    url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
    secretKey: "dev-test-secret",
    publishableKey: "dev-test-public",
    recoverMcpJourneyCurrencyFollowup: true,
  };
  try {
    const firstWorker = createSupabaseDevGateway(config);
    vi.spyOn(firstWorker, "refreshLedgerReview").mockRejectedValue(new Error("Review unavailable"));
    await expect(firstWorker.acquirePendingRateQuotes!()).rejects.toThrow("Review unavailable");
    expect(events).toEqual(["retarget"]);
    expect(pending).toBe(true);

    const restartedWorker = createSupabaseDevGateway(config);
    vi.spyOn(restartedWorker, "refreshLedgerReview").mockImplementation(async () => {
      events.push("review");
      return { findings: [], actions: [] };
    });
    await expect(restartedWorker.acquirePendingRateQuotes!()).resolves.toMatchObject({
      journeyCurrencyFollowupWork: 1,
    });
    expect(events).toEqual(["retarget", "retarget", "review", "acknowledge"]);
    await expect(restartedWorker.acquirePendingRateQuotes!()).resolves.toMatchObject({
      journeyCurrencyFollowupWork: 0,
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("continues past a full batch of blocked currency follow-ups on the next scan", async () => {
  const ids = Array.from({ length: 6 }, (_, i) => `10000000-0000-4000-8000-00000000000${i + 1}`);
  const ready = ids[5];
  const acknowledged: string[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const endpoint = url.pathname.split("/").at(-1);
    if (endpoint === "ledger_journey_currency_changes") {
      const cursor = url.searchParams.get("id")?.replace("gt.", "") ?? "";
      return Response.json(ids.filter((id) => id > cursor).slice(0, 5)
        .map((id) => ({ id, journey_id: id })));
    }
    if (endpoint === "journey_members")
      return Response.json(url.searchParams.get("trip_id") === "eq." + ready ? { user_id: ready } : null);
    if (endpoint === "ledger_acknowledge_mcp_currency_followup") {
      acknowledged.push(JSON.parse(String(init?.body)).p_change);
      return Response.json("ACKNOWLEDGED");
    }
    return Response.json([]);
  });
  try {
    const gateway = createSupabaseDevGateway({
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      secretKey: "dev-test-secret",
      publishableKey: "dev-test-public",
      recoverMcpJourneyCurrencyFollowup: true,
    });
    vi.spyOn(gateway, "refreshLedgerReview").mockResolvedValue({ findings: [], actions: [] });
    await expect(gateway.acquirePendingRateQuotes!()).rejects.toThrow("follow-up owner unavailable");
    await expect(gateway.acquirePendingRateQuotes!()).resolves.toMatchObject({ journeyCurrencyFollowupWork: 1 });
    expect(acknowledged).toEqual([ready]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses guarded Review only for Currency follow-up or the isolated Review candidate", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const reconciliations: unknown[] = [];
  let legacyReads = 0;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const endpoint = new URL(input).pathname.split("/").at(-1);
    if (endpoint === "journey_members") return Response.json([{ id }]);
    if (endpoint === "ledger_review_findings") legacyReads++;
    if (endpoint === "reconcile_ledger_deterministic_review")
      reconciliations.push(JSON.parse(String(init?.body)));
    if (endpoint === "read_ledger_review_projection_v2") return Response.json({ findings: [], actions: [] });
    return Response.json([]);
  });
  const config = {
    url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
    secretKey: "dev-test-secret",
    publishableKey: "dev-test-public",
  };
  try {
    await createSupabaseDevGateway(config).refreshLedgerReview(id, id);
    expect(legacyReads).toBe(1);
    expect(reconciliations).toEqual([]);
    const ordinary = createSupabaseDevGateway({ ...config, recoverMcpJourneyCurrencyFollowup: true });
    await ordinary.refreshLedgerReview(id, id);
    expect(legacyReads).toBe(2);
    expect(reconciliations).toEqual([]);
    await ordinary.refreshLedgerReview(id, id, "CURRENCY_FOLLOWUP");
    expect(legacyReads).toBe(2);
    expect(reconciliations).toEqual([{
      p_journey_id: id,
      p_expense_revisions: {},
      p_members: { [id]: true },
      p_findings: [],
    }]);
    await createSupabaseDevGateway({ ...config, atomicLedgerReview: true }).refreshLedgerReview(id, id);
    expect(legacyReads).toBe(2);
    expect(reconciliations).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("does not enter the public currency writer while Native recovery is unavailable", async () => {
  const execute = vi.fn();
  const gateway = createSupabaseDevGateway({
    url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
    secretKey: "dev-test-secret",
    publishableKey: "dev-test-public",
    executeMcpJourneyCurrency: true,
    mcpCurrencyRecoveryReady: async () => false,
  });
  await expect(gateway.executeCandidateJourneyCurrency!(
    "account", "trip", "original", { proposedCurrency: "EUR", baseSettingsRevision: 2, previewDigest: "a".repeat(64) }, execute,
  )).rejects.toMatchObject({ status: 503, code: "MCP_WRITE_UNAVAILABLE_QUERY_ORIGINAL" });
  expect(execute).not.toHaveBeenCalled();
});
