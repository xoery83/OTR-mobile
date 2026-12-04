import { z } from "zod";
import { coreUuid } from "../../src/domain/trip/tripCoreV2";
import type { CorePgLease } from "./tripCoreV2PgStorage";
const schema = z.strictObject({
  tripState: z.enum(["ACTIVE", "ARCHIVED", "DELETED"]),
  deletedItemIds: z.array(coreUuid).max(20000),
});
export function parseCoreLifecycleState(value: unknown) {
  return schema.parse(value);
}

export async function readCoreLifecycleState(
  lease: CorePgLease,
  actor: string,
  trip: string,
) {
  return parseCoreLifecycleState(
    (
      await lease.query(
        "SELECT public.trip_core_item_lifecycle_states($1::uuid,$2::uuid) AS result",
        [actor, trip],
        "lifecycle_read",
      )
    ).rows[0]?.result,
  );
}
