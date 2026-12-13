import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { CorePgConnection } from "./tripCoreV2PgStorage";
import { createTargetedMemberLinkAuthority } from "./tripTargetedMemberLink";

it.each([false, true])(
  "ends the existing Core lease even when search fails (%s)",
  async (fail) => {
    const scope = { actorAccountId: randomUUID(), tripId: randomUUID() };
    const accountId = randomUUID();
    const query = vi.fn(async (sql: string) => {
      if (sql.startsWith("SELECT")) {
        if (fail) throw Error("search failed");
        return { rows: [{ result: [{ accountId, rank: 0 }] }] };
      }
      return { rows: [] };
    });
    const connection: CorePgConnection = {
      async withLease(work) {
        try {
          return await work({ query, retire: vi.fn() });
        } finally {
          if (query.mock.calls.at(-1)?.[0] !== "ROLLBACK")
            throw Error("CORE_TRANSACTION_UNFINISHED");
        }
      },
    };
    const atomic = vi.fn();
    const effects = { source: vi.fn(), finalize: vi.fn() };
    const search = createTargetedMemberLinkAuthority(
      { atomic },
      effects,
      connection,
    )(scope, {
      action: "SEARCH",
      query: "Celine",
    });
    if (fail) await expect(search).rejects.toThrow("search failed");
    else await expect(search).resolves.toEqual([{ accountId, rank: 0 }]);
    expect(query.mock.calls.map(([sql]) => sql.split(" ", 1)[0])).toEqual([
      "BEGIN",
      "SELECT",
      "ROLLBACK",
    ]);
    expect(atomic).not.toHaveBeenCalled();
  },
);
