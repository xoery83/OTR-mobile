import { expect, it, vi } from "vitest";
import Module from "node:module";
import { recordQaCoreTiming, recordQaLedgerTiming, recordQaMetadataTiming } from "./recordQaMetadataTiming";

it("keeps timing disabled by default, bounded and unable to fail the owning read", () => {
  const modules = Module as unknown as { _load(request: string, ...args: unknown[]): unknown };
  const original = modules._load;
  const write = vi.fn();
  const native = vi.fn(() => ({ File: class { exists = true; write = write; }, Paths: { document: "synthetic" } }));
  const load = vi.spyOn(modules, "_load").mockImplementation((request, ...args) =>
    request === "expo-file-system" ? native() : original.call(modules, request, ...args));
  vi.stubEnv("EXPO_PUBLIC_OTR_QA_METADATA_TIMING_TRIP", undefined);
  try {
    recordQaMetadataTiming("synthetic", "SYNC_REQUEST");
    expect(native).not.toHaveBeenCalled();
    vi.stubEnv("EXPO_PUBLIC_OTR_QA_METADATA_TIMING_TRIP", "synthetic");
    recordQaMetadataTiming("other-trip", "SYNC_REQUEST");
    expect(native).not.toHaveBeenCalled();
    for (let i = 0; i < 81; i++) recordQaMetadataTiming("synthetic", "SYNC_RESPONSE", i);
    const retained = JSON.parse(write.mock.lastCall![0]);
    expect(retained).toHaveLength(72);
    expect(retained[0]).toEqual({stage:"SYNC_RESPONSE",at:expect.any(Number),revision:9});
    expect(Object.keys(retained.at(-1))).toEqual(["stage", "at", "revision"]);
    write.mockImplementation(() => { throw Error("UNAVAILABLE"); });
    expect(() => recordQaMetadataTiming("synthetic", "SQLITE_COMMIT", 81)).not.toThrow();
  } finally { vi.unstubAllEnvs(); load.mockRestore(); }
});

it("records only diagnostic stage and numeric timing for the explicitly selected DEV Ledger Trip", () => {
  const modules = Module as unknown as { _load(request: string, ...args: unknown[]): unknown };
  const original = modules._load;
  const write = vi.fn();
  const paths: string[] = [];
  class File {
    exists = true;
    write = write;
    constructor(_document: string, filename: string) { paths.push(filename); }
  }
  const load = vi.spyOn(modules, "_load").mockImplementation((request, ...args) =>
    request === "expo-file-system" ? { File, Paths: { document: "synthetic" } } :
      original.call(modules, request, ...args));
  try {
    vi.stubEnv("EXPO_PUBLIC_OTR_QA_LEDGER_TIMING_TRIP", "synthetic");
    vi.stubEnv("EXPO_PUBLIC_OTR_NATIVE_QA_SCOPE", undefined);
    vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "off");
    recordQaLedgerTiming("synthetic", "READ_START");
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
    vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://example.test");
    recordQaLedgerTiming("synthetic", "READ_START");
    vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
    recordQaLedgerTiming("other", "CACHE_INSTALLED", { changes: 1 });
    expect(write).not.toHaveBeenCalled();

    const extra = { changes: 0, ignored: "fixture" };
    recordQaLedgerTiming("synthetic", "CACHE_INSTALLED", extra);
    recordQaLedgerTiming("synthetic", "DETAIL_STATE_COMMITTED", { revision: 4 });
    expect(paths).toEqual(["otr-qa-ledger-timing.json", "otr-qa-ledger-timing.json"]);
    expect(JSON.parse(write.mock.lastCall![0])).toEqual([
      { stage: "CACHE_INSTALLED", at: expect.any(Number), monotonicMs: expect.any(Number), changes: 0 },
      { stage: "DETAIL_STATE_COMMITTED", at: expect.any(Number), monotonicMs: expect.any(Number), revision: 4 },
    ]);
    vi.stubEnv("EXPO_PUBLIC_OTR_QA_CORE_TIMING_TRIP", "synthetic");
    recordQaCoreTiming("other", "CACHE_SETTLED", { changes: 0 });
    recordQaCoreTiming("synthetic", "CACHE_SETTLED", { changes: 0 });
    expect(paths.at(-1)).toBe("otr-qa-core-timing.json");
    expect(JSON.parse(write.mock.lastCall![0])).toEqual([
      { stage: "CACHE_SETTLED", at: expect.any(Number), monotonicMs: expect.any(Number), changes: 0 },
    ]);
    write.mockImplementation(() => { throw Error("UNAVAILABLE"); });
    expect(() => recordQaLedgerTiming("synthetic", "READ_START")).not.toThrow();
  } finally {
    vi.unstubAllEnvs();
    load.mockRestore();
  }
});
