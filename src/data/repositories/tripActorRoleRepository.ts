import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { createAuthenticatedApiClient } from "../api/authenticatedClient";
import {
  tripActorRoleHeader,
  tripActorRoleRosterSchema,
  type TripActorRole,
} from "@/domain/trip/tripPersonCloudCreate";
import type { CoreActor } from "@/domain/trip/tripCoreV2Mutation";
import type {
  CoreAcceptedCertificate,
  CoreDatabase,
  createTripCoreV2Repository,
} from "./tripCoreV2Repository";

export async function readTripActorRole(
  database: Pick<CoreDatabase, "getFirstAsync">,
  actor: CoreActor,
  certificate: CoreAcceptedCertificate,
) {
  return (await database.getFirstAsync<{ role: TripActorRole["role"] }>(
    `SELECT role FROM trip_core_actor_role_observations
     WHERE account_id=? AND trip_id=? AND epoch=? AND access_revision=? AND person_id IS ?`,
    actor.accountId,
    actor.tripId,
    certificate.epoch,
    certificate.access_revision,
    actor.personId,
  ))?.role ?? null;
}

export async function refreshTripActorRole(
  database: CoreDatabase,
  core: Pick<ReturnType<typeof createTripCoreV2Repository>, "readAcceptedSnapshotWithinTransaction">,
  context: AccountRequestContext,
  account: () => Promise<string>,
) {
  await assertAccountRequestContext(context, account);
  const needsObservation = await database.getFirstAsync(
    `SELECT 1 FROM trip_core_read_certificates cert
     JOIN trip_core_scopes scope USING (account_id, trip_id)
     WHERE cert.account_id=? AND cert.trip_id=? AND scope.revoked=0
       AND cert.complete=1 AND cert.access_revision=scope.access_revision
       AND NOT EXISTS (
         SELECT 1 FROM trip_core_actor_role_observations role
         WHERE role.account_id=cert.account_id AND role.trip_id=cert.trip_id
           AND role.epoch=cert.epoch AND role.access_revision=cert.access_revision
           AND role.person_id IS (
             SELECT binding.person_id FROM trip_core_person_bindings binding
             WHERE binding.account_id=cert.account_id AND binding.trip_id=cert.trip_id
               AND binding.linked_account_id=cert.account_id AND binding.active=1
           )
       )`,
    context.accountId, context.tripId,
  );
  if (!needsObservation) return false;
  await assertAccountRequestContext(context, account);
  const client = createAuthenticatedApiClient({ timeoutMs: 5_000 }, undefined, context);
  const { actorRole, actorAccountId, tripId, complete } = await client.get(
    `/v2/trips/${context.tripId}/people`, tripActorRoleRosterSchema,
    { [tripActorRoleHeader]: "1" },
  );
  if (!complete || actorAccountId !== context.accountId || tripId !== context.tripId ||
      actorRole.actorAccountId !== actorAccountId || actorRole.tripId !== tripId)
    throw Error("TRIP_ACTOR_ROLE_SCOPE");
  return withAccountApplyGate(async () => {
    let changed = false;
    await database.withTransactionAsync(async () => {
      await assertAccountRequestContext(context, account);
      const current = await core.readAcceptedSnapshotWithinTransaction(context);
      if (!current || current.actor.personId !== actorRole.personId ||
          current.certificate.epoch !== actorRole.epoch ||
          current.certificate.access_revision !== actorRole.accessRevision)
        return;
      await database.runAsync(
        `INSERT INTO trip_core_actor_role_observations(account_id,trip_id,epoch,access_revision,person_id,role)
         VALUES(?,?,?,?,?,?) ON CONFLICT(account_id,trip_id) DO UPDATE SET
         epoch=excluded.epoch, access_revision=excluded.access_revision,
         person_id=excluded.person_id, role=excluded.role`,
        actorAccountId, tripId, actorRole.epoch, actorRole.accessRevision,
        actorRole.personId, actorRole.role,
      );
      await assertAccountRequestContext(context, account);
      changed = true;
    });
    return changed;
  });
}
