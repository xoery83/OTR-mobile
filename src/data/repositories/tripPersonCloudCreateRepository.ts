import {
  localPersonCreateKind,
  localPersonCreateSchema,
} from "@/domain/trip/localTripPerson";
import { createAuthenticatedApiClient } from "../api/authenticatedClient";
import { ApiClientError } from "../api/client";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { tripCoreSha256Hex } from "./tripCoreSha256";
import { structuredTripCreateRequestSchema } from "@/domain/trip/tripStructuredDestinationContract";
import type { LedgerReadDatabase } from "./ledgerReadRepository";
import {
  captureAccountRequestContext,
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import { requireLocalTripPersonCreator, requireStructuredTripPersonCreator } from "./localTripPersonRepository";
import { createTripPersonRepository } from "./tripPersonRepository";
import {
  personCloudCreateKind,
  personCloudCreateSchema,
  personCloudCreateCommandSchema,
  personCloudCreateCommandReceiptSchema,
  personCloudCreateV2Schema,
  rosterSnapshotSchema,
  type PersonCloudCreate,
  type PersonCloudCreateCommand,
  type PersonCloudCreateCommandReceipt,
} from "@/domain/trip/tripPersonCloudCreate";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { announceLedgerQueueWorkAvailable } from "../sync/ledgerQueueActivity";
import {
  createTripCoreV2Repository,
  type CoreAcceptedSnapshot,
} from "./tripCoreV2Repository";
import {
  structuredTripCreateResultSchema,
  type TripCreateWireResult,
} from "@/domain/trip/tripCreateWireContract";
import {
  createTripPersonEditorDraft,
  type TripPersonDraftStorage,
} from "./tripPersonEditorDraft";
const json = (v: unknown) => canonicalCoreJson(v as Json);
type ParentReadEvidence = {
  receipt: TripCreateWireResult;
  snapshot: CoreAcceptedSnapshot;
};

async function requireServerParentCreator(
  database: LedgerReadDatabase,
  scope: AccountRequestContext,
  parent: ParentReadEvidence,
) {
  const receipt = structuredTripCreateResultSchema.parse(parent.receipt);
  if (
    receipt.actorAccountId !== scope.accountId ||
    receipt.tripId !== scope.tripId ||
    parent.snapshot.actor.accountId !== scope.accountId ||
    parent.snapshot.actor.tripId !== scope.tripId ||
    parent.snapshot.actor.personId !== receipt.ownerPersonId ||
    parent.snapshot.certificate.epoch !== receipt.coreEpoch
  )
    throw Error("PERSON_PARENT_CONTEXT_MISMATCH");
  // This is local roster continuity, not a new permission grant. The server still authorizes the mutation.
  const current = await database.getFirstAsync(
    `SELECT a.member_id FROM ledger_actor_context a
     JOIN ledger_members m ON m.id=a.member_id AND m.journey_id=a.journey_id
     JOIN trip_core_read_certificates c ON c.account_id=a.user_id AND c.trip_id=a.journey_id
     JOIN trip_core_scopes s ON s.account_id=c.account_id AND s.trip_id=c.trip_id
     WHERE a.user_id=? AND a.journey_id=? AND a.member_id=? AND a.role='owner'
       AND m.role='owner' AND m.status='linked' AND c.complete=1
       AND c.epoch=? AND c.manifest_sha256=?
       AND s.revoked=0 AND s.access_revision=c.access_revision`,
    scope.accountId,
    scope.tripId,
    receipt.ownerPersonId,
    receipt.coreEpoch,
    parent.snapshot.certificate.manifest_sha256,
  );
  if (!current) throw Error("PERSON_PARENT_CONTEXT_CHANGED");
  return { operationId: receipt.operationId, personId: receipt.ownerPersonId };
}

export async function readExistingTravelerAuthority(
  database: LedgerReadDatabase,
  scope: AccountRequestContext,
  account: () => Promise<string>,
  { allowOfflineLegacy = false, refreshMissing = true, reuseReceipt = true, localOnly = false } = {},
) {
  await assertAccountRequestContext(scope, account);
  const repository = createTripCoreV2Repository(database, account, tripCoreSha256Hex);
  let accepted = await repository.readAcceptedPeopleConnections(scope).catch((error: unknown) => {
    if (!allowOfflineLegacy && error instanceof Error && error.message === "CORE_READ_ACCESS_MISMATCH") return null;
    throw error;
  });
  if (!accepted?.people.some((person) => person.isCurrentActor && person.connected)) {
    if (allowOfflineLegacy || !refreshMissing || localOnly) return null;
    const { refreshTripFromCloud } = await import("../sync/tripDownstreamCoordinator");
    await refreshTripFromCloud(scope.tripId, scope);
    accepted = await repository.readAcceptedPeopleConnections(scope);
  }
  const currentActor = accepted?.people.find((person) => person.isCurrentActor && person.connected);
  if (reuseReceipt && accepted && currentActor) {
    // Keep the established offline Owner path. A prior v2 receipt is usable for other local
    // saves only if it proves the same access revision. Online delegated checks use the roster.
    const local = await database.getFirstAsync<{ role: 'owner' | 'organizer' }>(
      `SELECT a.role FROM trip_person_cloud_create_receipts r
       JOIN ledger_actor_context a ON a.user_id=r.account_id AND a.journey_id=r.trip_id
       JOIN ledger_members m ON m.id=a.member_id AND m.journey_id=a.journey_id
       JOIN trip_core_person_bindings p ON p.account_id=r.account_id AND p.trip_id=r.trip_id
         AND p.person_id=a.member_id AND p.linked_account_id=r.account_id AND p.active=1 AND p.participating=1
       WHERE r.account_id=? AND r.trip_id=?
         AND json_extract(r.receipt_json,'$.receiptVersion')=2
         AND json_extract(r.request_json,'$.expectedEpoch')=?
         AND a.member_id=? AND (a.role='owner' OR
           (?=1 AND a.role='organizer' AND json_extract(r.request_json,'$.expectedAccessRevision')=?))
         AND m.status='linked' AND COALESCE(m.participation_active,1)=1
       LIMIT 1`,
      scope.accountId, scope.tripId, accepted.certificate.epoch, currentActor.personId,
      allowOfflineLegacy ? 1 : 0, accepted.certificate.access_revision,
    );
    await assertAccountRequestContext(scope, account);
    if (local) return {
      personId: currentActor.personId,
      certificate: accepted.certificate,
      retainedRole: local.role,
    };
  }
  if (localOnly) return null;

  let roster;
  try {
    const options = allowOfflineLegacy ? {} : { timeoutMs: 30_000 };
    roster = await createAuthenticatedApiClient(options, undefined, scope).get(
      `/v2/trips/${scope.tripId}/people`,
      rosterSnapshotSchema,
      { "OTR-Person-Create-Version": "2" },
    );
  } catch (error) {
    await assertAccountRequestContext(scope, account);
    if (
      error instanceof ApiClientError &&
      ([404, 503].includes(error.status ?? 0) ||
        (allowOfflineLegacy && ["network", "timeout"].includes(error.kind)))
    )
      return null;
    throw error;
  }
  await assertAccountRequestContext(scope, account);
  if (roster.existingPersonV2 !== true) return null;
  if (roster.actorAccountId !== scope.accountId || roster.tripId !== scope.tripId || !roster.complete)
    throw Error("PERSON_CREATE_FORBIDDEN");
  if (!accepted || !currentActor) throw Error("PERSON_CREATE_CONTEXT_CHANGED");
  const actor = roster.people.find((person) => person.personId === currentActor.personId);
  if (
    !actor?.participationActive ||
    !["OWNER", "ORGANIZER"].includes(actor.role ?? "")
  )
    throw Error("PERSON_CREATE_FORBIDDEN");
  const current = await repository.readAcceptedPeopleConnections(scope);
  if (
      !current || current.certificate.epoch !== accepted.certificate.epoch ||
      current.certificate.access_revision !== accepted.certificate.access_revision ||
      current.certificate.manifest_sha256 !== accepted.certificate.manifest_sha256 ||
      current.certificate.applied_generation !== accepted.certificate.applied_generation ||
      !current.people.some(person => person.isCurrentActor && person.connected && person.personId === currentActor.personId)
  )
    throw Error("PERSON_CREATE_CONTEXT_CHANGED");
  return {
    personId: currentActor.personId,
    certificate: current.certificate,
    retainedRole: null,
    rosterPersonIds: roster.people.map(({ personId }) => personId),
  };
}

// UI authoring stays bound to the opening Account/Trip across asynchronous DB access.
export async function saveAuthoredTripTraveler(
  origin: AccountRequestContext,
  input: Readonly<Pick<PersonCloudCreate, "operationId" | "personId" | "displayName">>,
) {
  return saveTripTraveler(origin, input);
}

export async function saveLocalCreatorTripTraveler(
  origin: AccountRequestContext,
  input: Readonly<Pick<PersonCloudCreate, "operationId" | "personId" | "displayName">>,
) {
  return saveTripTraveler(origin, input, undefined, true);
}

export async function recoverStaleTripTraveler(
  origin: AccountRequestContext,
  personId: string,
  operationId: string,
  isCurrent: () => boolean,
) {
  const { requireAdoptedUserId } = await import("../auth/authRepository");
  await assertAccountRequestContext(origin, requireAdoptedUserId);
  const { readInitializedDatabase } = await import("../db/database");
  const database = await readInitializedDatabase();
  return createTripPersonCloudCreateRepository(database, requireAdoptedUserId)
    .recoverStaleForExistingTrip(origin, personId, operationId, isCurrent);
}

export async function readServerParentPeopleContext(origin: AccountRequestContext) {
  const scope = Object.freeze({ ...origin });
  const { requireAdoptedUserId } = await import("../auth/authRepository");
  const account = async () => {
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    return scope.accountId;
  };
  await account();
  const { readInitializedDatabase } = await import("../db/database");
  const database = await readInitializedDatabase();
  const existing = await readExistingTravelerAuthority(database, scope, account);
  if (existing) return {
    context: scope, ownerPersonId: existing.personId, authority: existing,
  } as const;
  const { ensureJourneyLedgerActor } = await import("../sync/ledgerReportingCoordinator");
  await ensureJourneyLedgerActor(scope.tripId, scope);
  await account();
  const { createTripCreateTransport } = await import("../sync/tripCreateTransport");
  const transport = createTripCreateTransport(account);
  if (!transport.parentReceipt) throw Error("PERSON_PARENT_READER_CLOSED");
  const parent = await transport.parentReceipt(scope);
  await account();
  if (!parent) throw Error("PERSON_PARENT_RECEIPT_REQUIRED");
  const creator = await createTripPersonCloudCreateRepository(
    database,
    account,
  ).readServerParentCreator(scope.tripId, parent);
  await account();
  return { context: scope, ownerPersonId: creator.personId, parent } as const;
}

type ServerParentPeopleProof = Awaited<ReturnType<typeof readServerParentPeopleContext>>;

export async function saveServerParentTripTraveler(
  origin: AccountRequestContext,
  input: Readonly<Pick<PersonCloudCreate, "operationId" | "personId" | "displayName">>,
  qualify: () => Promise<ServerParentPeopleProof>,
) {
  return saveTripTraveler(origin, input, qualify);
}

async function saveTripTraveler(
  origin: AccountRequestContext,
  input: Readonly<Pick<PersonCloudCreate, "operationId" | "personId" | "displayName">>,
  qualify?: () => Promise<ServerParentPeopleProof>,
  localCreatorOnly = false,
) {
  const scope = Object.freeze({ ...origin });
  const draft = Object.freeze({ ...input });
  const { requireAdoptedUserId } = await import("../auth/authRepository");
  const account = async () => {
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    return scope.accountId;
  };
  await account();
  const { readInitializedDatabase } = await import("../db/database");
  const database = await readInitializedDatabase();
  const repository = createTripPersonCloudCreateRepository(database, account);
  const request = {
    ...draft,
    tripId: scope.tripId,
    dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
  };
  // If Save already queued this action, keep its original wire version and CAS.
  let result = await readRetainedTraveler(database, scope, account, request);
  if (!result && localCreatorOnly) {
    const proof = await requireStructuredTripPersonCreator(database, scope, account);
    const existing = await readExistingTravelerAuthority(database, scope, account, { localOnly: true });
    result = existing?.personId === proof.personId
      ? await repository.createForExistingTrip(scope, request, existing)
      : await repository.createAuthored(request, true);
  }
  if (!result) {
    const serverProof = await qualify?.();
    await account();
    if (serverProof &&
        (serverProof.context.accountId !== scope.accountId || serverProof.context.tripId !== scope.tripId ||
          serverProof.context.generation !== scope.generation))
      throw Error("PERSON_CREATE_CONTEXT_CHANGED");
    if (serverProof?.authority) {
      result = await repository.createForExistingTrip(scope, request, serverProof.authority);
    } else if (serverProof?.parent) {
      result = await repository.createAuthoredFromParentReceipt(request, serverProof.parent);
    } else {
      const existing = await readExistingTravelerAuthority(database, scope, account, { allowOfflineLegacy: true });
      result = existing
        ? await repository.createForExistingTrip(scope, request, existing)
        : await repository.createAuthored(request);
    }
  }
  const people = await createTripPersonRepository(database, account).listTripPersons(
    scope.tripId,
  );
  await account();
  return { request: result, people };
}

export async function retainAuthoredCloudTravelerWithinTransaction(
  database: LedgerReadDatabase,
  scope: AccountRequestContext,
  account: () => Promise<string>,
  input: Omit<PersonCloudCreate, "version" | "tripCreateOperationId">,
  clock = () => new Date().toISOString(),
  parent?: ParentReadEvidence,
  localCreatorOnly = false,
) {
  if (input.tripId !== scope.tripId || input.dataOwnership !== "CLOUD_SHARED_AUTHORED")
    throw Error("PERSON_EXPLICIT_AUTHORING_REQUIRED");
  await assertAccountRequestContext(scope, account);
  if (
    !(await database.getFirstAsync(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='trip_person_cloud_create_receipts'",
    ))
  )
    throw Error("PERSON_RECEIPT_STORAGE_REQUIRED");
  let creator: { operationId: string; personId: string };
  if (parent) {
    creator = await requireServerParentCreator(database, scope, parent);
  } else {
    const local = await (localCreatorOnly ? requireStructuredTripPersonCreator : requireLocalTripPersonCreator)(database, scope, account);
    if (!localCreatorOnly) structuredTripCreateRequestSchema.parse({
      ...JSON.parse(local.payload),
      operationId: local.operationId,
    });
    creator = local;
  }
  const request = personCloudCreateSchema.parse({
    ...input,
    version: 1,
    tripCreateOperationId: creator.operationId,
  });
  return retainCloudTraveler(
    database, scope, account, request, creator.personId, clock,
    parent ? null : creator.operationId,
  );
}

async function readRetainedTraveler(
  database: LedgerReadDatabase,
  scope: AccountRequestContext,
  account: () => Promise<string>,
  input: Pick<PersonCloudCreate, "operationId" | "tripId" | "personId" | "displayName">,
) {
  const prior = await database.getFirstAsync<{
    payload_json: string;
    owner_user_id: string;
    entity_type: string;
    operation_type: string;
    entity_id: string;
    trip_id: string;
    idempotency_key: string;
  }>("SELECT * FROM sync_operations WHERE id=?", input.operationId);
  if (prior) {
    const request = personCloudCreateCommandSchema.parse(JSON.parse(prior.payload_json));
    if (
      prior.entity_id !== input.personId ||
      prior.trip_id !== input.tripId ||
      prior.idempotency_key !== input.operationId ||
      prior.owner_user_id !== scope.accountId ||
      prior.entity_type !== "TRIP_PERSON" ||
      prior.operation_type !== personCloudCreateKind ||
      request.operationId !== input.operationId ||
      request.personId !== input.personId ||
      request.tripId !== input.tripId ||
      request.displayName !== input.displayName ||
      prior.payload_json !== json(request)
    )
      throw Error("PERSON_OPERATION_COLLISION");
    const person = await database.getFirstAsync<{
      journey_id: string;
      display_name: string;
    }>("SELECT journey_id,display_name FROM ledger_members WHERE id=?", input.personId);
    if (
      !person ||
      person.journey_id !== input.tripId ||
      person.display_name !== input.displayName
    )
      throw Error("PERSON_LOCAL_READBACK_CONFLICT");
    await assertAccountRequestContext(scope, account);
    return request;
  }
  return null;
}

async function retainCloudTraveler<T extends PersonCloudCreateCommand>(
  database: LedgerReadDatabase,
  scope: AccountRequestContext,
  account: () => Promise<string>,
  request: T,
  actorPersonId: string,
  clock: () => string,
  dependency: string | null,
): Promise<T> {
  if (request.personId === actorPersonId) throw Error("PERSON_CREATOR_ID_RESERVED");
  const prior = await readRetainedTraveler(database, scope, account, request);
  if (prior) {
    if (json(prior) !== json(request)) throw Error("PERSON_OPERATION_COLLISION");
    return request;
  }
  if (
    await database.getFirstAsync(
      "SELECT id FROM ledger_members WHERE id=?",
      request.personId,
    )
  )
    throw Error("PERSON_ID_COLLISION");
  const now = clock();
  await database.runAsync(
    "INSERT INTO ledger_members(id,journey_id,display_name,role,status,updated_at) VALUES(?,?,?,NULL,'local',?)",
    request.personId,
    request.tripId,
    request.displayName,
    now,
  );
  await enqueueCloudTraveler(database, scope, request, dependency, now);
  await assertAccountRequestContext(scope, account);
  return request;
}

async function enqueueCloudTraveler(
  database: LedgerReadDatabase,
  scope: AccountRequestContext,
  request: PersonCloudCreateCommand,
  dependency: string | null,
  now: string,
) {
  await database.runAsync(
    "INSERT INTO sync_operations(id,trip_id,entity_type,entity_id,operation_type,idempotency_key,payload_json,owner_user_id,status,attempt_count,dependency_operation_id,last_error_code,created_at,updated_at) VALUES(?,?,'TRIP_PERSON',?,?,?,?,?,?,0,?,?,?,?)",
    request.operationId,
    request.tripId,
    request.personId,
    personCloudCreateKind,
    request.operationId,
    json(request),
    scope.accountId,
    dependency ? "DEPENDENCY_BLOCKED" : "PENDING",
    dependency,
    dependency ? "PERSON_CREATE_DEPENDENCY" : null,
    now,
    now,
  );
}

type ExistingPersonQueueRow = {
  id: string;
  entity_id: string;
  payload_json: string;
  status: string;
  dependency_operation_id: string | null;
  receipt_json: string | null;
};

async function readExistingPersonQueue(
  database: Pick<LedgerReadDatabase, "getAllAsync">,
  scope: Pick<AccountRequestContext, "accountId" | "tripId">,
  epoch: string,
  accessRevision: number,
  operationId: string | null = null,
) {
  const rows = await database.getAllAsync<ExistingPersonQueueRow>(
    `SELECT op.id,op.entity_id,op.payload_json,op.status,op.dependency_operation_id,r.receipt_json
     FROM sync_operations op
     LEFT JOIN trip_person_cloud_create_receipts r ON r.account_id=op.owner_user_id
       AND r.trip_id=op.trip_id AND r.operation_id=op.id AND r.person_id=op.entity_id
       AND r.request_json=op.payload_json
     WHERE op.owner_user_id=? AND op.trip_id=? AND op.entity_type='TRIP_PERSON'
       AND op.operation_type=? AND op.idempotency_key=op.id
       AND op.status IN ('PENDING','PROCESSING','RETRYABLE','DEPENDENCY_BLOCKED','COMPLETED')
       AND (? IS NULL OR op.id=?)
       AND CASE WHEN json_valid(op.payload_json) THEN
         json_extract(op.payload_json,'$.version')=2
         AND json_extract(op.payload_json,'$.expectedEpoch')=?
         AND json_extract(op.payload_json,'$.expectedAccessRevision')>=?
       ELSE 0 END
     ORDER BY json_extract(op.payload_json,'$.expectedAccessRevision'),
       (op.status='COMPLETED') DESC, op.created_at, op.id`,
    scope.accountId, scope.tripId, personCloudCreateKind, operationId, operationId, epoch, accessRevision,
  );
  return rows.flatMap((row) => {
    const decoded = personCloudCreateV2Schema.safeParse(JSON.parse(row.payload_json));
    if (!decoded.success ||
        decoded.data.operationId !== row.id || decoded.data.tripId !== scope.tripId ||
        decoded.data.personId !== row.entity_id || json(decoded.data) !== row.payload_json)
      return [];

    if (row.status === "COMPLETED") {
      let receipt;
      try {
        receipt = personCloudCreateCommandReceiptSchema.parse(JSON.parse(row.receipt_json ?? "null"));
      } catch {
        return [];
      }
      if (receipt.receiptVersion !== 2 || receipt.actorAccountId !== scope.accountId ||
          json(receipt.request) !== row.payload_json)
        return [];
    }
    return [{
      request: decoded.data,
      completed: row.status === "COMPLETED",
      dependencyOperationId: row.dependency_operation_id,
    }];
  });
}

export async function hasAcceptedPersonQueueDependency(
  database: Pick<LedgerReadDatabase, "getAllAsync">,
  scope: Pick<AccountRequestContext, "accountId" | "tripId">,
  request: Extract<PersonCloudCreateCommand, { version: 2 }>,
  dependencyOperationId: string,
) {
  const [predecessor] = await readExistingPersonQueue(
    database, scope, request.expectedEpoch, request.expectedAccessRevision - 1,
    dependencyOperationId,
  );
  return Boolean(predecessor?.completed &&
    predecessor.request.expectedAccessRevision + 1 === request.expectedAccessRevision);
}

export function createTripPersonCloudCreateRepository(
  database: LedgerReadDatabase,
  account: () => Promise<string>,
  clock = () => new Date().toISOString(),
  draftStorage?: TripPersonDraftStorage,
) {
  async function createForExistingTrip(
    scope: AccountRequestContext,
    input: Omit<PersonCloudCreate, "version" | "tripCreateOperationId">,
    authority: NonNullable<Awaited<ReturnType<typeof readExistingTravelerAuthority>>>,
    recovery?: { original: Extract<PersonCloudCreateCommand, { version: 2 }>; isCurrent(): boolean },
  ) {
    const request = personCloudCreateV2Schema.parse({
      ...input,
      version: 2,
      expectedEpoch: authority.certificate.epoch,
      expectedAccessRevision: authority.certificate.access_revision,
    });
    if (request.tripId !== scope.tripId) throw Error("PERSON_QUEUE_BINDING");
    const retained = await withAccountApplyGate(async () => {
      let result = request;
      await database.withTransactionAsync(async () => {
        await assertAccountRequestContext(scope, account);
        if (recovery && !recovery.isCurrent()) throw Error("PEOPLE_CONTEXT_CHANGED");
        const current = await database.getFirstAsync(
          `SELECT 1 FROM trip_core_read_certificates c
           JOIN trip_core_scopes s ON s.account_id=c.account_id AND s.trip_id=c.trip_id
           JOIN trip_core_person_bindings p ON p.account_id=c.account_id AND p.trip_id=c.trip_id
           WHERE c.account_id=? AND c.trip_id=? AND c.complete=1 AND c.epoch=?
             AND c.access_revision=? AND c.manifest_sha256=? AND c.applied_generation=?
             AND s.revoked=0 AND s.access_revision=c.access_revision
             AND p.person_id=? AND p.linked_account_id=c.account_id AND p.active=1 AND p.participating=1
             AND (? IS NULL OR EXISTS (
               SELECT 1 FROM ledger_actor_context a
               JOIN ledger_members m ON m.id=a.member_id AND m.journey_id=a.journey_id
               WHERE a.user_id=c.account_id AND a.journey_id=c.trip_id AND a.member_id=p.person_id
                 AND a.role=? AND m.status='linked'
                 AND COALESCE(m.participation_active,1)=1
             ))`,
          scope.accountId, scope.tripId, request.expectedEpoch, request.expectedAccessRevision,
          authority.certificate.manifest_sha256, authority.certificate.applied_generation, authority.personId,
          authority.retainedRole, authority.retainedRole,
        );
        if (!current) {
          const revoked = await database.getFirstAsync(
            "SELECT 1 FROM trip_core_scopes WHERE account_id=? AND trip_id=? AND revoked=1",
            scope.accountId, scope.tripId,
          );
          throw Error(revoked ? "CORE_ACCESS_REVOKED" : "PERSON_CREATE_CONTEXT_CHANGED");
        }
        const prior = await readRetainedTraveler(database, scope, account, request);
        if (prior) {
          if (prior.version !== 2) throw Error("PERSON_OPERATION_COLLISION");
          result = prior;
          return;
        }

        if (recovery) {
          const { original } = recovery;
          const eligible = await database.getFirstAsync(
            `SELECT 1 FROM sync_operations old JOIN ledger_members m
               ON m.id=old.entity_id AND m.journey_id=old.trip_id
             WHERE old.id=? AND old.owner_user_id=? AND old.trip_id=? AND old.idempotency_key=old.id
               AND old.entity_type='TRIP_PERSON' AND old.operation_type=? AND old.entity_id=?
               AND old.status='CONFLICT' AND old.last_error_code='PERSON_CREATE_STALE'
               AND old.claim_owner IS NULL AND old.lease_expires_at IS NULL AND old.payload_json=?
               AND m.display_name=? AND m.status='local' AND m.role IS NULL
               AND m.participation_revision IS NULL AND m.participation_active IS NULL
               AND NOT EXISTS(SELECT 1 FROM trip_person_cloud_create_receipts r
                 WHERE r.account_id=old.owner_user_id AND r.trip_id=old.trip_id AND r.person_id=old.entity_id)
               AND NOT EXISTS(SELECT 1 FROM trip_core_person_bindings p
                 WHERE p.account_id=old.owner_user_id AND p.trip_id=old.trip_id AND p.person_id=old.entity_id)
               AND NOT EXISTS(SELECT 1 FROM sync_operations active
                 WHERE active.owner_user_id=old.owner_user_id AND active.trip_id=old.trip_id
                   AND active.entity_id=old.entity_id AND active.entity_type='TRIP_PERSON'
                   AND active.operation_type=? AND active.id<>old.id
                   AND active.status NOT IN ('CONFLICT','FAILED'))`,
            original.operationId, scope.accountId, scope.tripId, personCloudCreateKind,
            request.personId, json(original), request.displayName, personCloudCreateKind,
          );
          if (!eligible) throw Error("PERSON_RECOVERY_CONTEXT_CHANGED");
        }

        // A verified v2 Person create advances access exactly once. Reserve the
        // next revision for the new request and wait for its original predecessor.
        let dependency: string | null = null;
        let expectedAccessRevision = request.expectedAccessRevision;
        const queue = await readExistingPersonQueue(database, scope, request.expectedEpoch, 1);
        if (recovery && queue.some((operation) => !operation.completed))
          throw Error("PERSON_RECOVERY_WAITING");
        const reachable = new Map<string, number>();
        for (const queued of queue) {
          const revision = queued.request.expectedAccessRevision;
          if (revision > expectedAccessRevision) break;
          if (!queued.completed && queued.dependencyOperationId &&
              reachable.get(queued.dependencyOperationId) !== revision - 1) continue;
          reachable.set(queued.request.operationId, revision);
          if (revision === expectedAccessRevision) {
            dependency = queued.request.operationId;
            expectedAccessRevision++;
          }
        }
        const ordered = personCloudCreateV2Schema.parse({ ...request, expectedAccessRevision });
        if (recovery) {
          if (!recovery.isCurrent()) throw Error("PEOPLE_CONTEXT_CHANGED");
          await enqueueCloudTraveler(database, scope, ordered, dependency, clock());
          await assertAccountRequestContext(scope, account);
          if (!recovery.isCurrent()) throw Error("PEOPLE_CONTEXT_CHANGED");
          result = ordered;
        } else {
          result = await retainCloudTraveler(database, scope, account, ordered, authority.personId, clock, dependency);
        }
      });
      return result;
    });
    announceLedgerQueueWorkAvailable();
    return retained;
  }
  return {
    drafts: draftStorage ? createTripPersonEditorDraft(draftStorage, account) : undefined,
    createForExistingTrip: (
      scope: AccountRequestContext,
      input: Omit<PersonCloudCreate, "version" | "tripCreateOperationId">,
      authority: NonNullable<Awaited<ReturnType<typeof readExistingTravelerAuthority>>>,
    ) => createForExistingTrip(scope, input, authority),
    async recoverStaleForExistingTrip(
      scope: AccountRequestContext,
      personId: string,
      operationId: string,
      isCurrent: () => boolean,
    ) {
      coreUuid.parse(personId);
      coreUuid.parse(operationId);
      await assertAccountRequestContext(scope, account);
      if (!isCurrent()) throw Error("PEOPLE_CONTEXT_CHANGED");
      const old = await database.getFirstAsync<{ id: string; payload_json: string }>(
        `SELECT id,payload_json FROM sync_operations
         WHERE owner_user_id=? AND trip_id=? AND entity_id=? AND entity_type='TRIP_PERSON'
           AND operation_type=? AND idempotency_key=id AND status='CONFLICT'
           AND last_error_code='PERSON_CREATE_STALE'
         ORDER BY created_at DESC,id DESC LIMIT 1`,
        scope.accountId, scope.tripId, personId, personCloudCreateKind,
      );
      if (!old) throw Error("PERSON_RECOVERY_CONTEXT_CHANGED");
      const original = personCloudCreateV2Schema.parse(JSON.parse(old.payload_json));
      if (original.operationId !== old.id || operationId === old.id ||
          original.tripId !== scope.tripId || original.personId !== personId ||
          json(original) !== old.payload_json)
        throw Error("PERSON_RECOVERY_CONTEXT_CHANGED");
      const input = {
        operationId, personId, tripId: scope.tripId, displayName: original.displayName,
        dataOwnership: original.dataOwnership,
      };
      const existing = await readRetainedTraveler(database, scope, account, input);
      if (existing) return existing;

      const { createPersonCloudTransport } = await import("../sync/tripPersonCloudCreateSync");
      const receipt = await createPersonCloudTransport(account, isCurrent).receipt(scope, original.operationId);
      if (receipt !== null) throw Error("PERSON_ORIGINAL_RECEIPT_PRESENT");
      const { createCoreV2Transport } = await import("../api/tripCoreV2Transport");
      const core = createTripCoreV2Repository(database, account, tripCoreSha256Hex);
      const transport = createCoreV2Transport(account, tripCoreSha256Hex);
      await core.refresh(scope, {
        collection: async (context) => {
          if (!isCurrent()) throw Error("PEOPLE_CONTEXT_CHANGED");
          const snapshot = await transport.collection(context);
          if (!isCurrent()) throw Error("PEOPLE_CONTEXT_CHANGED");
          return snapshot;
        },
      });
      const authority = await readExistingTravelerAuthority(database, scope, account, {
        reuseReceipt: false, refreshMissing: false,
      });
      if (!authority?.rosterPersonIds || authority.rosterPersonIds.includes(personId) ||
          authority.personId === personId || authority.certificate.epoch !== original.expectedEpoch ||
          authority.certificate.access_revision <= original.expectedAccessRevision)
        throw Error("PERSON_RECOVERY_CONTEXT_CHANGED");
      return createForExistingTrip(scope, input, authority, { original, isCurrent });
    },
    async readServerParentCreator(tripId: string, rawParent: unknown) {
      const receipt = structuredTripCreateResultSchema.parse(rawParent);
      const scope = await captureAccountRequestContext(tripId, account);
      const snapshot = await createTripCoreV2Repository(
        database,
        account,
        tripCoreSha256Hex,
      ).acceptedSnapshot(scope);
      if (!snapshot) throw Error("PERSON_PARENT_COLLECTION_REQUIRED");
      const creator = await requireServerParentCreator(database, scope, {
        receipt,
        snapshot,
      });
      await assertAccountRequestContext(scope, account);
      return creator;
    },
    // Only an owning reader supplies this receipt. Never synthesize a local CREATE_TRIP queue or replay Create.
    async createAuthoredFromParentReceipt(
      rawInput: Omit<PersonCloudCreate, "version" | "tripCreateOperationId">,
      rawParent: unknown,
    ) {
      const input = Object.freeze({ ...rawInput });
      const receipt = structuredTripCreateResultSchema.parse(rawParent);
      const scope = await captureAccountRequestContext(input.tripId, account);
      if (receipt.actorAccountId !== scope.accountId || receipt.tripId !== scope.tripId)
        throw Error("PERSON_PARENT_CONTEXT_MISMATCH");
      const snapshot = await createTripCoreV2Repository(
        database,
        account,
        tripCoreSha256Hex,
      ).acceptedSnapshot(scope);
      if (!snapshot) throw Error("PERSON_PARENT_COLLECTION_REQUIRED");
      let request: PersonCloudCreate | undefined;
      await withAccountApplyGate(() =>
        database.withTransactionAsync(async () => {
          request = await retainAuthoredCloudTravelerWithinTransaction(
            database,
            scope,
            account,
            input,
            clock,
            { receipt, snapshot },
          );
        }),
      );
      announceLedgerQueueWorkAvailable();
      return request!;
    },
    async createAuthored(
      input: Omit<PersonCloudCreate, "version" | "tripCreateOperationId">,
      localCreatorOnly = false,
    ) {
      // This explicit method is called only for the current Add Traveler action. Never scan/promote old local names.
      if (input.dataOwnership !== "CLOUD_SHARED_AUTHORED")
        throw Error("PERSON_EXPLICIT_AUTHORING_REQUIRED");
      const scope = await captureAccountRequestContext(input.tripId, account);
      let request: PersonCloudCreate | undefined;
      await withAccountApplyGate(() =>
        database.withTransactionAsync(async () => {
          request = await retainAuthoredCloudTravelerWithinTransaction(
            database,
            scope,
            account,
            input,
            clock,
            undefined,
            localCreatorOnly,
          );
        }),
      );
      announceLedgerQueueWorkAvailable();
      return request!;
    },
    // Explicit confirmation only: preserves the old local intent and every Person reference.
    async confirmLocalShared(input: {
      tripId: string;
      localOperationId: string;
      operationId: string;
      confirmedDisplayNameSha256: string;
      dataOwnership: "CLOUD_SHARED_AUTHORED";
    }) {
      input = { ...input };
      coreUuid.parse(input.tripId);
      coreUuid.parse(input.localOperationId);
      coreUuid.parse(input.operationId);
      if (
        input.dataOwnership !== "CLOUD_SHARED_AUTHORED" ||
        input.localOperationId === input.operationId ||
        !/^[a-f0-9]{64}$/.test(input.confirmedDisplayNameSha256)
      )
        throw Error("PERSON_EXPLICIT_CONFIRMATION_REQUIRED");
      const scope = await captureAccountRequestContext(input.tripId, account);
      let request: PersonCloudCreate | undefined;
      await withAccountApplyGate(() =>
        database.withTransactionAsync(async () => {
          await assertAccountRequestContext(scope, account);
          const creator = await requireLocalTripPersonCreator(database, scope, account);
          const old = await database.getFirstAsync<{
            owner_user_id: string;
            trip_id: string;
            entity_id: string;
            entity_type: string;
            operation_type: string;
            idempotency_key: string;
            payload_json: string;
            status: string;
            attempt_count: number;
            claim_owner: string | null;
            lease_expires_at: string | null;
            last_request_id: string | null;
            last_attempt_at: string | null;
            first_failed_at: string | null;
            next_attempt_at: string | null;
            last_error_code: string | null;
            created_at: string;
            updated_at: string;
          }>(
            "SELECT * FROM sync_operations WHERE id=? AND owner_user_id=? AND trip_id=?",
            input.localOperationId,
            scope.accountId,
            scope.tripId,
          );
          if (!old || old.payload_json.length > 8192)
            throw Error("PERSON_LOCAL_CONFIRMATION_MISMATCH");
          const local = localPersonCreateSchema.parse(JSON.parse(old.payload_json));
          if (
            old.entity_type !== "TRIP_PERSON" ||
            old.operation_type !== localPersonCreateKind ||
            old.idempotency_key !== input.localOperationId ||
            local.operationId !== input.localOperationId ||
            local.accountId !== scope.accountId ||
            local.tripId !== scope.tripId ||
            local.personId !== old.entity_id ||
            local.personId === creator.personId ||
            local.tripCreateOperationId !== creator.operationId ||
            (await tripCoreSha256Hex(new TextEncoder().encode(local.displayName))) !==
              input.confirmedDisplayNameSha256
          )
            throw Error("PERSON_LOCAL_CONFIRMATION_MISMATCH");
          structuredTripCreateRequestSchema.parse({
            ...JSON.parse(creator.payload),
            operationId: creator.operationId,
          });
          request = personCloudCreateSchema.parse({
            version: 1,
            operationId: input.operationId,
            tripId: scope.tripId,
            personId: local.personId,
            tripCreateOperationId: creator.operationId,
            displayName: local.displayName,
            dataOwnership: input.dataOwnership,
          });
          const prior = await database.getFirstAsync<{
            owner_user_id: string;
            trip_id: string;
            entity_id: string;
            entity_type: string;
            operation_type: string;
            idempotency_key: string;
            payload_json: string;
          }>("SELECT * FROM sync_operations WHERE id=?", input.operationId);
          const other = await database.getFirstAsync<{ id: string }>(
            "SELECT id FROM sync_operations WHERE entity_type='TRIP_PERSON' AND operation_type=? AND entity_id=? AND id<>? LIMIT 1",
            personCloudCreateKind,
            local.personId,
            input.operationId,
          );
          if (other) throw Error("PERSON_CONFIRMATION_OPERATION_COLLISION");
          if (prior) {
            if (
              old.status !== "COMPLETED" ||
              old.last_error_code !== "PERSON_SHARED_CONFIRMED" ||
              prior.owner_user_id !== scope.accountId ||
              prior.trip_id !== scope.tripId ||
              prior.entity_id !== local.personId ||
              prior.entity_type !== "TRIP_PERSON" ||
              prior.operation_type !== personCloudCreateKind ||
              prior.idempotency_key !== input.operationId ||
              prior.payload_json !== json(request)
            )
              throw Error("PERSON_CONFIRMATION_OPERATION_COLLISION");
            await assertAccountRequestContext(scope, account);
            return;
          }
          const person = await database.getFirstAsync<{
            display_name: string;
            status: string;
            role: string | null;
            participation_revision: number | null;
            participation_active: number | null;
          }>(
            "SELECT * FROM ledger_members WHERE id=? AND journey_id=?",
            local.personId,
            scope.tripId,
          );
          if (
            old.status !== "DEPENDENCY_BLOCKED" ||
            old.attempt_count !== 0 ||
            old.last_error_code !== "PERSON_CREATE_HOSTED_UNAVAILABLE" ||
            old.claim_owner !== null ||
            old.lease_expires_at !== null ||
            old.last_request_id !== null ||
            old.last_attempt_at !== null ||
            old.first_failed_at !== null ||
            old.next_attempt_at !== null ||
            old.updated_at !== old.created_at ||
            !person ||
            person.display_name !== local.displayName ||
            person.status !== "local" ||
            person.role !== null ||
            person.participation_revision !== null ||
            person.participation_active !== null
          )
            throw Error("PERSON_LOCAL_CONFIRMATION_UNSAFE");
          const now = clock();
          const changed = await database.runAsync(
            "UPDATE sync_operations SET status='COMPLETED',failure_category=NULL,last_error_code='PERSON_SHARED_CONFIRMED',updated_at=? WHERE id=? AND owner_user_id=? AND trip_id=? AND entity_type='TRIP_PERSON' AND operation_type='TRIP_PERSON_CREATE' AND entity_id=? AND idempotency_key=? AND status='DEPENDENCY_BLOCKED' AND attempt_count=0 AND claim_owner IS NULL AND lease_expires_at IS NULL AND payload_json=?",
            now,
            input.localOperationId,
            scope.accountId,
            scope.tripId,
            local.personId,
            input.localOperationId,
            old.payload_json,
          );
          if (changed.changes !== 1) throw Error("PERSON_LOCAL_CONFIRMATION_CAS");
          await database.runAsync(
            "INSERT INTO sync_operations(id,trip_id,entity_type,entity_id,operation_type,idempotency_key,payload_json,owner_user_id,status,attempt_count,dependency_operation_id,last_error_code,created_at,updated_at) VALUES(?,?,'TRIP_PERSON',?,?,?,?,?,'DEPENDENCY_BLOCKED',0,?,'PERSON_CREATE_DEPENDENCY',?,?)",
            request.operationId,
            scope.tripId,
            request.personId,
            personCloudCreateKind,
            request.operationId,
            json(request),
            scope.accountId,
            creator.operationId,
            now,
            now,
          );
          await assertAccountRequestContext(scope, account);
        }),
      );
      announceLedgerQueueWorkAvailable();
      return request!;
    },
    async resume(context: AccountRequestContext, operationId: string) {
      return withAccountApplyGate(async () => {
        let ready = false;
        await database.withTransactionAsync(async () => {
          await assertAccountRequestContext(context, account);
          const row = await database.getFirstAsync<{
            payload_json: string;
            entity_id: string;
            idempotency_key: string;
            dependency_operation_id: string | null;
          }>(
            "SELECT * FROM sync_operations WHERE id=? AND owner_user_id=? AND trip_id=? AND entity_type='TRIP_PERSON' AND operation_type=?",
            operationId,
            context.accountId,
            context.tripId,
            personCloudCreateKind,
          );
          if (!row) throw Error("PERSON_QUEUE_BINDING");
          const request = personCloudCreateCommandSchema.parse(JSON.parse(row.payload_json));
          if (
            request.operationId !== operationId ||
            row.idempotency_key !== operationId ||
            request.personId !== row.entity_id ||
            request.tripId !== context.tripId
          )
            throw Error("PERSON_QUEUE_BINDING");
          if (request.version === 2) {
            if (row.dependency_operation_id === null) {
              ready = true;
              return;
            }
            const accepted = await hasAcceptedPersonQueueDependency(
              database, context, request, row.dependency_operation_id,
            );
            await assertAccountRequestContext(context, account);
            if (!accepted) return;
            await database.runAsync(
              `UPDATE sync_operations SET status='PENDING',last_error_code=NULL,
                failure_category=NULL,updated_at=?
               WHERE id=? AND owner_user_id=? AND trip_id=? AND status='DEPENDENCY_BLOCKED'
                 AND dependency_operation_id=? AND payload_json=?`,
              clock(), operationId, context.accountId, context.tripId,
              row.dependency_operation_id, row.payload_json,
            );
            await assertAccountRequestContext(context, account);
            ready = true;
            return;
          }
          await database.runAsync(
            "UPDATE sync_operations SET status='PENDING',last_error_code=NULL,failure_category=NULL,updated_at=? WHERE id=? AND owner_user_id=? AND status='DEPENDENCY_BLOCKED' AND dependency_operation_id=? AND EXISTS(SELECT 1 FROM sync_operations parent WHERE parent.id=? AND parent.owner_user_id=? AND parent.trip_id=? AND parent.operation_type='CREATE_TRIP' AND parent.status='COMPLETED')",
            clock(),
            operationId,
            context.accountId,
            request.tripCreateOperationId,
            request.tripCreateOperationId,
            context.accountId,
            context.tripId,
          );
          await assertAccountRequestContext(context, account);
          ready = true;
        });
        return ready;
      });
    },
    async accept(receiptInput: PersonCloudCreateCommandReceipt, scope: AccountRequestContext) {
      const receipt = personCloudCreateCommandReceiptSchema.parse(receiptInput);
      if (
        receipt.actorAccountId !== scope.accountId ||
        receipt.request.tripId !== scope.tripId
      )
        throw Error("PERSON_RECEIPT_CONTEXT");
      await withAccountApplyGate(() =>
        database.withTransactionAsync(async () => {
          await assertAccountRequestContext(scope, account);
          const row = await database.getFirstAsync<{
            payload_json: string;
            entity_type: string;
            operation_type: string;
            owner_user_id: string;
            entity_id: string;
            trip_id: string;
            idempotency_key: string;
          }>("SELECT * FROM sync_operations WHERE id=?", receipt.request.operationId);
          if (
            !row ||
            row.owner_user_id !== scope.accountId ||
            row.entity_type !== "TRIP_PERSON" ||
            row.operation_type !== personCloudCreateKind ||
            row.entity_id !== receipt.request.personId ||
            row.trip_id !== scope.tripId ||
            row.idempotency_key !== receipt.request.operationId ||
            row.payload_json !== json(receipt.request)
          )
            throw Error("PERSON_RECEIPT_INTENT_MISMATCH");
          const person = await database.getFirstAsync<{
            display_name: string;
            status: string;
            participation_revision: number | null;
          }>(
            "SELECT display_name,status,participation_revision FROM ledger_members WHERE id=? AND journey_id=?",
            receipt.person.personId,
            scope.tripId,
          );
          if (
            !person ||
            person.display_name !== receipt.person.displayName ||
            !["local", "unlinked"].includes(person.status) ||
            (person.participation_revision !== null &&
              person.participation_revision !== 0)
          )
            throw Error("PERSON_LOCAL_READBACK_CONFLICT");
          const prior = await database.getFirstAsync<{ receipt_json: string }>(
            "SELECT receipt_json FROM trip_person_cloud_create_receipts WHERE account_id=? AND operation_id=?",
            scope.accountId,
            receipt.request.operationId,
          );
          if (prior && prior.receipt_json !== json(receipt))
            throw Error("PERSON_RECEIPT_COLLISION");
          if (!prior)
            await database.runAsync(
              "INSERT INTO trip_person_cloud_create_receipts(account_id,operation_id,trip_id,person_id,request_json,receipt_json,accepted_at) VALUES(?,?,?,?,?,?,?)",
              scope.accountId,
              receipt.request.operationId,
              scope.tripId,
              receipt.request.personId,
              json(receipt.request),
              json(receipt),
              receipt.acceptedAt,
            );
          // No User ID, role grant, invitation or account link is inferred from a name.
          await database.runAsync(
            "UPDATE ledger_members SET status='unlinked',participation_active=1,participation_revision=0,updated_at=? WHERE id=? AND journey_id=? AND display_name=? AND status IN ('local','unlinked')",
            clock(),
            receipt.person.personId,
            scope.tripId,
            receipt.person.displayName,
          );
          await assertAccountRequestContext(scope, account);
        }),
      );
    },
  };
}
