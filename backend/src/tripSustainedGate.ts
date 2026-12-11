import { z } from "zod";
import type { CorePgLease } from "./tripCoreV2PgStorage";
export const flightJourneyWriteScopeSchema = z.strictObject({
  accountId: z.uuid(),
  tripId: z.uuid(),
  closesAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
export function readFlightJourneyWriteScope(raw: string | undefined) {
  try {
    const scope = flightJourneyWriteScopeSchema.safeParse(JSON.parse(raw ?? "null"));
    return scope.success ? scope.data : undefined;
  } catch {
    return undefined;
  }
}
export type CoreGateMode = {
  sustainedDev?: true;
  reviewedP1?: true;
  betaLifecycle?: true;
  candidateNativeManual?: true;
  flightJourney?: true;
  flightJourneyRead?: true;
  flightJourneyWriteScope?: z.infer<typeof flightJourneyWriteScopeSchema>;
};
export function canWriteFlightJourney(
  mode: CoreGateMode | undefined,
  accountId: string,
  tripId: string,
) {
  const scope = flightJourneyWriteScopeSchema.safeParse(mode?.flightJourneyWriteScope);
  return (
    mode?.flightJourney === true &&
    scope.success &&
    scope.data.accountId === accountId &&
    scope.data.tripId === tripId &&
    Date.now() < scope.data.closesAt
  );
}
export async function readCoreGate(
  lease: CorePgLease,
  actor: string,
  trip: string,
  mode?: CoreGateMode,
  projection:
    | "runtime_enabled"
    | "runtime_enabled,enabled_commands"
    | "runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes"
    | "enabled_commands,enabled_families,enabled_admission_modes"
    | "enabled_families,enabled_admission_modes" = "enabled_commands,enabled_families,enabled_admission_modes",
) {
  return (
    await lease.query(
      mode?.sustainedDev
        ? "SELECT runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes FROM public.trip_sustained_core_capabilities($1::uuid,$2::uuid)"
        : `SELECT ${projection} FROM public.trip_core_activation_gate WHERE singleton`,
      mode?.sustainedDev ? [actor, trip] : undefined,
      "capability_read",
    )
  ).rows[0];
}

export async function readReviewedP1Gate(
  lease: CorePgLease,
  actor: string,
  trip: string,
) {
  return (
    await lease.query(
      "SELECT runtime_enabled,enabled_commands,enabled_families,enabled_admission_modes FROM public.trip_sustained_import_p1_capabilities($1::uuid,$2::uuid)",
      [actor, trip],
      "capability_read",
    )
  ).rows[0];
}
