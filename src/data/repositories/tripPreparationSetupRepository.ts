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
  const reporting = createLedgerReportingRepository(database, account);
  const settlement = createLedgerSettlementRepository(database, account);
  const persons = createTripPersonRepository(database, account);
  return {
    async read(tripId: string, options?: ReadSetupOptions): Promise<TripPreparationSetup> {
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
          const actor = await reporting.getActorContext(tripId).catch(() => null);
          if (actor?.memberId) {
            try {
              const journey = (await reporting.listJourneys()).find(
                (item) => item.journeyId === tripId && item.hasActor,
              );
              if (journey) {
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
                const visible = people.filter(
                  (person) =>
                    person.displayName.trim() || person.personId === actor.memberId,
                );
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
                  people: visible.map(({ personId, displayName, localState, connection }) => ({
                    personId,
                    displayName,
                    ...(localState ? { localState } : {}),
                    ...(connection ? { connection } : {}),
                    isCurrentActor: personId === actor.memberId,
                  })),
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
      if (!options?.refreshTravelerAuthority || setup.members.state !== "AVAILABLE" ||
          setup.members.canAddTravelersOffline) return setup;

      const members = { ...setup.members };
      if (!members.canManageLinkedMembers) delete members.canManageTravelers;
      try {
        const { readExistingTravelerAuthority } = await import("./tripPersonCloudCreateRepository");
        const authority = await readExistingTravelerAuthority(database, context, account, { refreshMissing: false, reuseReceipt: false, preferAdditive: true });
        if (authority && members.people.some(person =>
          person.isCurrentActor && person.personId === authority.personId)) {
          members.canManageTravelers = true;
          members.existingTravelerAuthority = authority;
        }
      } catch { /* Keep the roster readable when current management authority is unavailable. */ }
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
      const selfDisplayName = await readLocalAccountDisplayName(setup.context.accountId);
      await assertAccountRequestContext(setup.context, requireActiveUserId);
      return selfDisplayName
        ? { ...setup, members: { ...setup.members, selfDisplayName } }
        : setup;
    },
  };
}
