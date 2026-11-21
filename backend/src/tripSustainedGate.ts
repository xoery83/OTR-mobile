import type { CorePgLease } from "./tripCoreV2PgStorage";
export type CoreGateMode = {
  sustainedDev?: true;
  reviewedP1?: true;
  betaLifecycle?: true;
  flightJourney?: true;
};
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
    )
  ).rows[0];
}
