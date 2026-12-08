import { z } from "zod";
import { coreHash, coreUuid } from "@/domain/trip/tripCoreV2";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import {
  guestSourceCheckpointSchema,
  guestTripP1RecordsSchema,
  verifyGuestTripP1Records,
} from "./guestTripP1SourceSchema";

const canonical = (value: unknown) => canonicalCoreJson(value as Json);
export const guestTripP1ProjectionV2Schema = guestTripP1RecordsSchema.extend({
  schemaId: z.literal("otr.auth.guest-trip-p1-source/2"),
  capabilityVersion: z.literal("otr.auth.guest-trip-p1-partition/1"),
  sourceKind: z.literal("GUEST"),
  coverage: z.enum(["SERVER_TRIP_PERSON_P1_ONLY", "SERVER_TRIP_PERSON_MANUAL_P1_P6"]),
  cloudAuthority: z.literal(false),
  targetAccountId: coreUuid,
  adoptionId: coreUuid,
  inventorySha256: coreHash,
  sqliteVersion: z.number().int().positive().safe(),
  registrySha256: coreHash,
});
const bindingSchema = guestTripP1ProjectionV2Schema
  .pick({
    sourceGuestLocalId: true,
    targetAccountId: true,
    adoptionId: true,
    inventorySha256: true,
  })
  .extend({ tripIds: z.array(coreUuid) });
const registryProofSchema = bindingSchema.omit({ tripIds: true }).extend({
  sqliteVersion: z.number().int().positive().safe(),
  registrySha256: coreHash,
  projectionSha256: coreHash,
});
export type GuestTripP1ProjectionV2 = z.infer<typeof guestTripP1ProjectionV2Schema>;
export type GuestTripP1ProjectionRegistryQualifier = (
  source: GuestTripP1ProjectionV2,
) => Promise<z.infer<typeof registryProofSchema>>;

export async function readGuestTripP1ProjectionV2(
  input: unknown,
  expectedBinding: z.infer<typeof bindingSchema>,
) {
  const expected = bindingSchema.parse(expectedBinding);
  const checkpoint = guestSourceCheckpointSchema.parse(input);
  const source = guestTripP1ProjectionV2Schema.parse(
    JSON.parse(checkpoint.canonicalText),
  );
  if (
    canonical(source) !== checkpoint.canonicalText ||
    new TextEncoder().encode(checkpoint.canonicalText).byteLength !== checkpoint.bytes ||
    (await tripCoreSha256Hex(new TextEncoder().encode(checkpoint.canonicalText))) !==
      checkpoint.sha256
  )
    throw Error("GUEST_PROJECTION_CHECKPOINT_INTEGRITY");
  if (
    new Set(expected.tripIds).size !== expected.tripIds.length ||
    canonical(bindingSchema.omit({ tripIds: true }).strip().parse(source)) !==
      canonical(bindingSchema.omit({ tripIds: true }).strip().parse(expected)) ||
    canonical(source.trips.map((trip) => trip.create.tripId).sort()) !==
      canonical([...expected.tripIds].sort())
  )
    throw Error("GUEST_PROJECTION_BINDING");
  await verifyGuestTripP1Records(source, source.coverage === "SERVER_TRIP_PERSON_MANUAL_P1_P6");
  return { source, projectionSha256: checkpoint.sha256 };
}

// Recovery still requires its independent owning registry check.
export async function qualifyGuestTripP1ProjectionV2(
  input: unknown,
  expectedBinding: z.infer<typeof bindingSchema>,
  qualifyRegistry?: GuestTripP1ProjectionRegistryQualifier,
) {
  if (!qualifyRegistry) throw Error("GUEST_PROJECTION_REGISTRY_PORT_CLOSED");
  const { source, projectionSha256 } = await readGuestTripP1ProjectionV2(input, expectedBinding);
  const proof = registryProofSchema.parse(await qualifyRegistry(structuredClone(source)));
  const wanted = registryProofSchema.parse({
    ...bindingSchema.omit({ tripIds: true }).strip().parse(source),
    sqliteVersion: source.sqliteVersion,
    registrySha256: source.registrySha256,
    projectionSha256,
  });
  if (canonical(proof) !== canonical(wanted))
    throw Error("GUEST_PROJECTION_REGISTRY_PROOF");
  return source;
}
