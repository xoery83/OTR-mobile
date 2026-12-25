import {
  assertAccountRequestContext,
  captureAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import { readCommittedLocalPrincipal, requireActiveUserId } from "@/data/auth/authRepository";
import { readInitializedDatabase } from "@/data/db/database";
import type { TripPerson } from "@/domain/trip/person";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import {
  createLedgerReportingRepository,
  type LedgerReportingDatabase,
} from "./ledgerReportingRepository";
import { createLedgerSettlementRepository } from "./ledgerSettlementRepository";
import { readLocalAccountDisplayName } from "./defaultAccountProfileRepository";
import { createTripPersonRepository } from "./tripPersonRepository";
import { requireStructuredTripPersonCreator } from "./localTripPersonRepository";
import type { ExistingTravelerAuthority } from "./tripPersonCloudCreateRepository";

export type TripPreparationSetup = {
  context: AccountRequestContext;
  currency:
    | { state: "UNKNOWN" }
    | {
        state: "AVAILABLE";
        code: string;
        scale: number;
        permission: "OWNER" | "READ_ONLY";
        lock: "FINALIZED" | "NOT_OBSERVED" | "UNKNOWN";
      };
  members:
    | { state: "UNKNOWN" }
    | {
        state: "AVAILABLE";
        canManageTravelers?: true;
        existingTravelerAuthority?: ExistingTravelerAuthority;
        canAddTravelersOffline?: true;
        canManageLinkedMembers?: true;
        selfDisplayName?: string;
        people: {
          personId: string;
          displayName: string;
          localState?: TripPerson["localState"];
          isCurrentActor: boolean;
          role?: "owner" | "organizer" | "traveler";
          connection?: TripPerson["connection"];
        }[];
      };
  // Person rows expose observed connection state only. Invitation status comes from its own reader.
  invitations: "UNKNOWN";
  connections: "UNKNOWN";
};

type ReadSetupOptions = { refreshTravelerAuthority?: true };

export function createTripPreparationSetupRepository(
  database: LedgerReportingDatabase,
  account: () => Promise<string>,
) {
  return {
    read: async function read(
      tripId: string,
      options?: ReadSetupOptions,
      allowRosterRepair = true,
    ): Promise<TripPreparationSetup> {
      coreUuid.parse(tripId);
      const context = await captureAccountRequestContext(tripId, account);
      const setup = await withAccountApplyGate(async () => {
        const result: TripPreparationSetup = {
          context,
          currency: { state: "UNKNOWN" },
          members: { state: "UNKNOWN" },
          invitations: "UNKNOWN",
          connections: "UNKNOWN",
        };
        await database.withTransactionAsync(async () => {
          await assertAccountRequestContext(context, account);
          // These read-only projections share this transaction's verified Account.
          const scopedAccount = async () => context.accountId;
          const reporting = createLedgerReportingRepository(database, scopedAccount);
          const settlement = createLedgerSettlementRepository(database, scopedAccount);
          const persons = createTripPersonRepository(database, scopedAccount);
          const actor = await reporting.getActorContext(tripId).catch(() => null);
          if (actor?.memberId) {
            try {
              const [journey] = await reporting.listJourneys(tripId);
              if (journey?.hasActor) {
                let lock: "FINALIZED" | "NOT_OBSERVED" | "UNKNOWN" = "UNKNOWN";
                try {
                  lock = (await settlement.hasFinalized(tripId))
                    ? "FINALIZED"
                    : "NOT_OBSERVED";
                } catch {
                  // A failed local history read cannot certify an unlocked currency.
                }
                result.currency = {
                  state: "AVAILABLE",
                  code: journey.settlementCurrency,
                  scale: journey.settlementScale,
                  permission: actor.role === "owner" ? "OWNER" : "READ_ONLY",
                  lock,
                };
              }
            } catch {
              // Preserve independent member availability if Ledger settings cannot load.
            }
            try {
              const people = await persons.listTripPersons(tripId);
              const currentPerson = people.find((person) => person.personId === actor.memberId);
              if (currentPerson) {
                const bindings = await database.getAllAsync<{ person_id: string; linked: number; active: number }>(
                  `SELECT binding.person_id,binding.active,binding.linked_account_id IS NOT NULL AS linked
                   FROM trip_core_person_bindings binding
                   JOIN trip_core_read_certificates cert USING (account_id, trip_id)
                   JOIN trip_core_scopes scope USING (account_id, trip_id)
                   WHERE binding.account_id=? AND binding.trip_id=?
                     AND scope.revoked=0 AND cert.access_revision=scope.access_revision`,
                  context.accountId,
                  context.tripId,
                );
                const joined = new Set(bindings.filter(binding => binding.active && binding.linked).map(binding => binding.person_id));
                const removed = new Set(bindings.filter(binding => binding.active === 0).map(binding => binding.person_id));
                const observedRoles = await database.getAllAsync<{ id: string; role: string | null }>(
                  "SELECT id, role FROM ledger_members WHERE journey_id=? AND status='linked'",
                  context.tripId,
                );
                const roles = new Map(observedRoles.map(({ id, role }) => [id, role]));

                // Accepted Core bindings can precede the Ledger connection projection after Claim.
                const visible: Extract<TripPreparationSetup["members"], { state: "AVAILABLE" }>["people"] =
                  people.flatMap(person => {
                    const isCurrentActor = person.personId === actor.memberId;
                    if (!isCurrentActor && removed.has(person.personId)) return [];
                    const connectedByCore = !person.localState && joined.has(person.personId);
                    if (!person.displayName.trim() && !isCurrentActor && !connectedByCore) return [];
                    const connection = connectedByCore ? "CONNECTED" as const : person.connection;
                    const role = isCurrentActor ? actor.role : roles.get(person.personId);
                    return [{
                      personId: person.personId,
                      displayName: person.displayName,
                      ...(person.localState ? { localState: person.localState } : {}),
                      ...(connection ? { connection } : {}),
                      isCurrentActor,
                      ...(connection === "CONNECTED" && (role === "owner" || role === "organizer" || role === "traveler")
                        ? { role } : {}),
                    }];
                  });
                const managerRole = actor.role === "owner" || actor.role === "organizer";
                const canManageTravelers = managerRole &&
                  currentPerson.connection === "CONNECTED" &&
                  currentPerson.participation?.isParticipating !== false &&
                  !(await database.getFirstAsync(
                    "SELECT 1 FROM trip_core_scopes WHERE account_id=? AND trip_id=? AND revoked=1",
                    context.accountId,
                    context.tripId,
                  ));
                const offlineCreator = actor.role === "owner" &&
                  currentPerson.participation?.isParticipating !== false
                  ? await requireStructuredTripPersonCreator(database, context, account)
                      .catch(() => null)
                  : null;
                result.members = {
                  state: "AVAILABLE",
                  // Cached role controls presentation only. The action still checks current permission.
                  ...(canManageTravelers ? { canManageTravelers: true as const } : {}),
                  ...(offlineCreator?.personId === currentPerson.personId
                    ? { canAddTravelersOffline: true as const } : {}),
                  ...(canManageTravelers && actor.role === "owner"
                    ? { canManageLinkedMembers: true as const } : {}),
                  people: visible,
                };
              }
            } catch {
              // Unknown roster is not an empty roster or evidence of an invitation.
            }
          }
          await assertAccountRequestContext(context, account);
        });
        return result;
      });
      if (!options?.refreshTravelerAuthority || setup.members.state !== "AVAILABLE") return setup;

      const members = { ...setup.members };
      let staleRoster = false;
      if (!members.canManageLinkedMembers) delete members.canManageTravelers;
      try {
        const { readExistingTravelerAuthority } = await import("./tripPersonCloudCreateRepository");
        const authority = await readExistingTravelerAuthority(database, context, account, {
          refreshMissing: false, reuseReceipt: false, preferAdditive: true,
          onRosterRoles: observed => {
            const roster = new Map(observed.map(person => [person.personId, person]));
            members.people = members.people.map(person => {
              const matching = roster.get(person.personId);
              if (!person.localState && person.connection === "NOT_CONNECTED" &&
                  matching?.displayName && matching.displayName !== person.displayName)
                staleRoster = true;
              const role = person.connection === "CONNECTED" ? matching?.role : undefined;
              return role ? { ...person, role } : person;
            });
          },
        });
        if (authority && members.people.some(person =>
          person.isCurrentActor && person.personId === authority.personId)) {
          members.canManageTravelers = true;
          members.existingTravelerAuthority = authority;
        }
      } catch { /* Keep the roster readable when current management authority is unavailable. */ }

      if (staleRoster && allowRosterRepair) {
        try {
          // The scoped People read detects name changes outside the Ledger cursor.
          // Reuse the owning bootstrap so timestamps and pending edits merge normally.
          const { revalidateJourneyLedger } = await import("../sync/ledgerReportingCoordinator");
          await assertAccountRequestContext(context, account);
          await revalidateJourneyLedger(tripId, context);
          const refreshed = await read(tripId, options, false);
          await assertAccountRequestContext(context, account);
          return refreshed;
        } catch { /* Preserve the last readable roster if refresh fails. */ }
      }
      await assertAccountRequestContext(context, account);
      return { ...setup, members };
    },
  };
}

export async function readTripPreparationSetupRepository() {
  if ((await readCommittedLocalPrincipal())?.kind === "GUEST") {
    const { openGuestLocalWorkspace } = await import("../auth/guestLocalWorkspace");
    const { currency } = await openGuestLocalWorkspace();
    return { read: currency.readSetup, addGuestTraveler: currency.addTraveler };
  }
  const repository = createTripPreparationSetupRepository(
    await readInitializedDatabase(),
    requireActiveUserId,
  );
  return {
    async read(tripId: string, options?: ReadSetupOptions): Promise<TripPreparationSetup> {
      const setup = await repository.read(tripId, options);
      if (setup.members.state !== "AVAILABLE") return setup;
      const { listPersonManagementOverlay } = await import("./tripPersonManagementRepository");
      const [selfDisplayName, changes] = await Promise.all([
        readLocalAccountDisplayName(setup.context.accountId),
        listPersonManagementOverlay(tripId),
      ]);
      await assertAccountRequestContext(setup.context, requireActiveUserId);
      const byPerson = new Map(changes.map(change => [change.personId, change]));
      const people = setup.members.people.flatMap(person => {
        const change = byPerson.get(person.personId);
        if (!change || person.isCurrentActor) return [person];
        if (change.removed && change.state !== "FAILED") return [];
        const localState = change.state === "FAILED" ? "LOCAL_SYNC_BLOCKED" as const
          : change.state === "PENDING" ? "LOCAL_PENDING" as const : person.localState;
        return [{ ...person, localState,
          displayName: change.state === "FAILED" ? person.displayName : change.displayName ?? person.displayName }];
      });
      return { ...setup, members: { ...setup.members, people, ...(selfDisplayName ? { selfDisplayName } : {}) } };
    },
  };
}
