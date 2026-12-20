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
  personCloudCreateWireSchema,
  personCloudCreateWireReceiptSchema,
  personCloudCreateCommandReceiptSchema,
  personCloudCreateAdditiveSchema,
  personCloudCreateAdditiveRosterSchema,
  personCloudCreateVersionHeader,
  personCloudCreateV2Schema,
  rosterSnapshotSchema,
  type PersonCloudCreate,
  type PersonCloudCreateCommand,
  type PersonCloudCreateWire,
  type PersonCloudCreateWireReceipt,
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

type ObservedPersonRole = {
  personId: string;
  role: "owner" | "organizer" | "traveler" | null;
  displayName?: string;
};

export async function readExistingTravelerAuthority(
  database: LedgerReadDatabase,
  scope: AccountRequestContext,
  account: () => Promise<string>,
  { allowOfflineLegacy = false, refreshMissing = true, reuseReceipt = true, localOnly = false,
    excludePersonId, preferAdditive = false, onRosterRoles }: { allowOfflineLegacy?: boolean; refreshMissing?: boolean;
    reuseReceipt?: boolean; localOnly?: boolean; excludePersonId?: string; preferAdditive?: boolean;
    onRosterRoles?: (roles: ObservedPersonRole[]) => void } = {},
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
  if (!excludePersonId && reuseReceipt && accepted && currentActor) {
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
      additive: false,
    };
  }
  if (localOnly) return null;

  let roster;
  try {
    const options = allowOfflineLegacy ? {} : { timeoutMs: 30_000 };
    const path = `/v2/trips/${scope.tripId}/people`;
    const client = createAuthenticatedApiClient(options, undefined, scope);
    const additive = preferAdditive ? await client.get(path, personCloudCreateAdditiveRosterSchema, {
      [personCloudCreateVersionHeader]: "3",
    }) : null;
    roster = additive?.existingPersonV2 === true
      ? additive
      : await client.get(path, rosterSnapshotSchema, { [personCloudCreateVersionHeader]: "2" });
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
  if (excludePersonId && roster.people.some((person) => person.personId === excludePersonId)) return null;
  if (!accepted || !currentActor) throw Error("PERSON_CREATE_CONTEXT_CHANGED");
  const actor = roster.people.find((person) => person.personId === currentActor.personId);
  const current = await repository.readAcceptedPeopleConnections(scope);
  if (
      !current || current.certificate.epoch !== accepted.certificate.epoch ||
      current.certificate.access_revision !== accepted.certificate.access_revision ||
      current.certificate.manifest_sha256 !== accepted.certificate.manifest_sha256 ||
      current.certificate.applied_generation !== accepted.certificate.applied_generation ||
      !current.people.some(person => person.isCurrentActor && person.connected && person.personId === currentActor.personId)
  )
    throw Error("PERSON_CREATE_CONTEXT_CHANGED");
  if (onRosterRoles) onRosterRoles(roster.people.map(person => ({
    personId: person.personId,
    role: person.role === "OWNER" ? "owner" : person.role === "ORGANIZER" ? "organizer" : person.role === "MEMBER" ? "traveler" : null,
    ...(person.memberMappingStatus === "VERIFIED" && person.ledgerMemberId === person.personId
      ? { displayName: person.displayName } : {}),
  })));
  if (
    !actor?.participationActive ||
    !["OWNER", "ORGANIZER"].includes(actor.role ?? "")
  )
    throw Error("PERSON_CREATE_FORBIDDEN");
  return {
    personId: currentActor.personId, certificate: current.certificate, retainedRole: null,
    additive: "additivePersonV3" in roster && roster.additivePersonV3 === true,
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

export async function readServerParentPeopleContext(origin: AccountRequestContext, preferAdditive = false) {
  const scope = Object.freeze({ ...origin });
  const { requireAdoptedUserId } = await import("../auth/authRepository");
  const account = async () => {
    await assertAccountRequestContext(scope, requireAdoptedUserId);
    return scope.accountId;
  };
  await account();
  const { readInitializedDatabase } = await import("../db/database");
  const database = await readInitializedDatabase();
  const existing = await readExistingTravelerAuthority(database, scope, account, {
    preferAdditive, reuseReceipt: !preferAdditive,
  });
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

export type ExistingTravelerAuthority = NonNullable<
  Awaited<ReturnType<typeof readExistingTravelerAuthority>>
>;

type ServerParentPeopleProof = Awaited<ReturnType<typeof readServerParentPeopleContext>>;

export async function saveExistingTripTravelerLocally(
  origin: AccountRequestContext,
  input: Readonly<Pick<PersonCloudCreate, "operationId" | "personId" | "displayName">>,
  authority?: ExistingTravelerAuthority,
) {
  const { requireAdoptedUserId } = await import("../auth/authRepository");
  await assertAccountRequestContext(origin, requireAdoptedUserId);
  const { readInitializedDatabase } = await import("../db/database");
  const database = await readInitializedDatabase();
  const repository = createTripPersonCloudCreateRepository(database, requireAdoptedUserId);
  const request = await repository.createLocallyForExistingTrip(origin, {
    ...input,
    tripId: origin.tripId,
    dataOwnership: "CLOUD_SHARED_AUTHORED",
  }, authority);
  if (!request) return null;
  const people = await createTripPersonRepository(database, requireAdoptedUserId).listTripPersons(origin.tripId);
  await assertAccountRequestContext(origin, requireAdoptedUserId);
  return { request, people };
}

export async function saveServerParentTripTraveler(
  origin: AccountRequestContext,
  input: Readonly<Pick<PersonCloudCreate, "operationId" | "personId" | "displayName">>,
  qualify: () => Promise<ServerParentPeopleProof>,
  additive = false,
) {
  return saveTripTraveler(origin, input, qualify, false, additive);
}

async function saveTripTraveler(
  origin: AccountRequestContext,
  input: Readonly<Pick<PersonCloudCreate, "operationId" | "personId" | "displayName">>,
  qualify?: () => Promise<ServerParentPeopleProof>,
  localCreatorOnly = false,
  additive = false,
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
      result = additive
        ? await repository.createLocallyForExistingTrip(scope, request, serverProof.authority)
        : null;
      result ??= await repository.createForExistingTrip(scope, request, serverProof.authority);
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
    const request = personCloudCreateWireSchema.parse(JSON.parse(prior.payload_json));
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

async function retainCloudTraveler<T extends PersonCloudCreateWire>(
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
  request: PersonCloudCreateWire,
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

async function nextExistingPersonVersion(
  database: Pick<LedgerReadDatabase, "getAllAsync">,
  scope: AccountRequestContext,
  epoch: string,
  accessRevision: number,
) {
  // A verified v2 Person create advances access exactly once. Reserve the
  // next revision for the new request and wait for its original predecessor.
  let dependency: string | null = null;
  let expectedAccessRevision = accessRevision;
  const queue = await readExistingPersonQueue(database, scope, epoch, 1);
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
  return { dependency, expectedAccessRevision };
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

type PersonV2Command = Extract<PersonCloudCreateCommand, { version: 2 }>;

async function additivePersonReplacement(
  scope: Pick<AccountRequestContext, "accountId" | "tripId">,
  original: PersonV2Command,
) {
  const digest = await tripCoreSha256Hex(new TextEncoder().encode(json([
    "otr.person-create-replacement/1", scope.accountId, scope.tripId, original.personId, original.operationId,
  ])));
  const operationId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  return personCloudCreateAdditiveSchema.parse({
    version: 3, operationId, tripId: original.tripId, personId: original.personId,
    dataOwnership: original.dataOwnership, displayName: original.displayName, expectedEpoch: original.expectedEpoch,
  });
}

export async function readUnsentTravelerWithReplacedDependency(
  database: Pick<LedgerReadDatabase, "getFirstAsync">,
  scope: Pick<AccountRequestContext, "accountId" | "tripId">,
  operationId: string,
) {
  const row = await database.getFirstAsync<{
    childPayload: string; childPerson: string; parentPayload: string; parentId: string; parentPerson: string;
  }>(
    `SELECT child.payload_json AS childPayload, child.entity_id AS childPerson,
            parent.payload_json AS parentPayload, parent.id AS parentId, parent.entity_id AS parentPerson
     FROM sync_operations child JOIN sync_operations parent
       ON parent.id=child.dependency_operation_id AND parent.owner_user_id=child.owner_user_id
       AND parent.trip_id=child.trip_id AND parent.entity_type=child.entity_type
       AND parent.operation_type=child.operation_type AND parent.idempotency_key=parent.id
     WHERE child.id=? AND child.owner_user_id=? AND child.trip_id=?
       AND child.entity_type='TRIP_PERSON' AND child.operation_type=? AND child.idempotency_key=child.id
       AND child.status='DEPENDENCY_BLOCKED' AND child.last_error_code='PERSON_CREATE_DEPENDENCY'
       AND child.attempt_count=0 AND child.last_attempt_at IS NULL AND child.last_request_id IS NULL
       AND child.first_failed_at IS NULL AND child.next_attempt_at IS NULL
       AND child.claim_owner IS NULL AND child.lease_expires_at IS NULL
       AND child.id<>parent.id AND child.entity_id<>parent.entity_id
       AND json_valid(child.payload_json) AND json_valid(parent.payload_json)
       AND ((parent.status='CONFLICT' AND parent.last_error_code='PERSON_CREATE_STALE' AND parent.last_attempt_at IS NOT NULL)
         OR (parent.status='DEPENDENCY_BLOCKED' AND parent.last_error_code='PERSON_CREATE_DEPENDENCY'
           AND parent.attempt_count=0 AND parent.last_attempt_at IS NULL AND parent.last_request_id IS NULL))
       AND parent.claim_owner IS NULL AND parent.lease_expires_at IS NULL
       AND NOT EXISTS(SELECT 1 FROM sync_operations other WHERE other.owner_user_id=child.owner_user_id
         AND other.trip_id=child.trip_id AND other.entity_type=child.entity_type
         AND other.operation_type=child.operation_type AND other.entity_id=child.entity_id AND other.id<>child.id)
       AND NOT EXISTS(SELECT 1 FROM trip_person_cloud_create_receipts receipt
         WHERE receipt.account_id=child.owner_user_id AND receipt.trip_id=child.trip_id
         AND (receipt.person_id=child.entity_id OR receipt.operation_id=parent.id))`,
    operationId, scope.accountId, scope.tripId, personCloudCreateKind,
  );
  if (!row) return null;
  const child = personCloudCreateV2Schema.safeParse(JSON.parse(row.childPayload));
  const parent = personCloudCreateV2Schema.safeParse(JSON.parse(row.parentPayload));
  if (!child.success || !parent.success ||
      child.data.operationId !== operationId || parent.data.operationId !== row.parentId ||
      child.data.tripId !== scope.tripId || parent.data.tripId !== scope.tripId ||
      child.data.personId !== row.childPerson || parent.data.personId !== row.parentPerson ||
      json(child.data) !== row.childPayload || json(parent.data) !== row.parentPayload ||
      parent.data.expectedEpoch !== child.data.expectedEpoch ||
      parent.data.expectedAccessRevision + 1 !== child.data.expectedAccessRevision) return null;
  const expected = await additivePersonReplacement(scope, parent.data);
  const verified = await database.getFirstAsync<{ receipt: string }>(
    `SELECT receipt.receipt_json AS receipt
     FROM sync_operations successor JOIN trip_person_cloud_create_receipts receipt
       ON receipt.account_id=successor.owner_user_id AND receipt.trip_id=successor.trip_id
       AND receipt.operation_id=successor.id AND receipt.person_id=successor.entity_id
       AND receipt.request_json=successor.payload_json
     WHERE successor.id=? AND successor.owner_user_id=? AND successor.trip_id=?
       AND successor.entity_id=? AND successor.idempotency_key=successor.id
       AND successor.entity_type='TRIP_PERSON' AND successor.operation_type=? AND successor.status='COMPLETED'
       AND successor.dependency_operation_id IS NULL AND successor.payload_json=?
       AND json_valid(receipt.receipt_json)`,
    expected.operationId, scope.accountId, scope.tripId, expected.personId, personCloudCreateKind, json(expected),
  );
  if (!verified) return null;
  const receipt = personCloudCreateWireReceiptSchema.safeParse(JSON.parse(verified.receipt));
  return receipt.success && receipt.data.receiptVersion === 3 &&
    receipt.data.actorAccountId === scope.accountId && json(receipt.data.request) === json(expected)
    ? child.data : null;
}

export function createTripPersonCloudCreateRepository(
  database: LedgerReadDatabase,
  account: () => Promise<string>,
  clock = () => new Date().toISOString(),
  draftStorage?: TripPersonDraftStorage,
) {
  async function assertDispatchScope(scope: AccountRequestContext) {
    await assertAccountRequestContext(scope, account);
    if (await database.getFirstAsync(
      "SELECT 1 FROM trip_core_scopes WHERE account_id=? AND trip_id=? AND revoked=1",
      scope.accountId, scope.tripId,
    )) throw Error("CORE_ACCESS_REVOKED");
    await assertAccountRequestContext(scope, account);
  }
  async function readRejectedTraveler(scope: AccountRequestContext, operationId: string) {
    const row = await database.getFirstAsync<{ personId: string; payload: string }>(
      `SELECT entity_id AS personId,payload_json AS payload FROM sync_operations
       WHERE id=? AND owner_user_id=? AND trip_id=? AND entity_type='TRIP_PERSON'
         AND operation_type=? AND idempotency_key=id AND status='CONFLICT'
         AND last_error_code='PERSON_CREATE_STALE' AND last_attempt_at IS NOT NULL
         AND claim_owner IS NULL AND lease_expires_at IS NULL`,
      operationId, scope.accountId, scope.tripId, personCloudCreateKind,
    );
    if (!row) return null;
    const request = personCloudCreateV2Schema.parse(JSON.parse(row.payload));
    if (request.operationId !== operationId || request.tripId !== scope.tripId ||
        request.personId !== row.personId || json(request) !== row.payload)
      throw Error("PERSON_QUEUE_BINDING");
    return request;
  }

  return {
    assertDispatchScope,
    async readRejectedTraveler(scope: AccountRequestContext, operationId: string) {
      await assertDispatchScope(scope);
      const request = await readRejectedTraveler(scope, operationId);
      await assertDispatchScope(scope);
      return request;
    },
    async readUnsentTravelerWithReplacedDependency(scope: AccountRequestContext, operationId: string) {
      await assertDispatchScope(scope);
      const request = await readUnsentTravelerWithReplacedDependency(database, scope, operationId);
      await assertDispatchScope(scope);
      return request;
    },
    async retainTravelerReplacement(
      scope: AccountRequestContext,
      original: PersonV2Command,
      authority: ExistingTravelerAuthority,
      mode: "STALE" | "UNSENT_DEPENDENT" = "STALE",
    ) {
      const { certificate } = authority;
      if (authority.retainedRole || !authority.additive || certificate.epoch !== original.expectedEpoch ||
          (mode === "STALE" && certificate.access_revision <= original.expectedAccessRevision) ||
          original.personId === authority.personId) return null;
      const request = await additivePersonReplacement(scope, original);
      let retained = false;
      await withAccountApplyGate(() => database.withTransactionAsync(async () => {
        await assertDispatchScope(scope);
        const current = mode === "UNSENT_DEPENDENT"
          ? await readUnsentTravelerWithReplacedDependency(database, scope, original.operationId)
          : await readRejectedTraveler(scope, original.operationId);
        if (!current || json(current) !== json(original)) return;
        const successor = await readRetainedTraveler(database, scope, account, request);
        if (successor) {
          if (json(successor) !== json(request)) throw Error("PERSON_OPERATION_COLLISION");
          retained = true;
          return;
        }
        const eligible = await database.getFirstAsync(
          `SELECT 1 FROM trip_core_read_certificates c
           JOIN trip_core_scopes s ON s.account_id=c.account_id AND s.trip_id=c.trip_id
           JOIN trip_core_person_bindings p ON p.account_id=c.account_id AND p.trip_id=c.trip_id
           JOIN ledger_members m ON m.journey_id=c.trip_id
           WHERE c.account_id=? AND c.trip_id=? AND c.complete=1 AND c.epoch=?
             AND c.access_revision=? AND c.manifest_sha256=? AND c.applied_generation=?
             AND s.revoked=0 AND s.access_revision=c.access_revision
             AND p.person_id=? AND p.linked_account_id=c.account_id AND p.active=1 AND p.participating=1
             AND m.id=? AND m.display_name=? AND m.status='local' AND m.role IS NULL
             AND m.participation_revision IS NULL
             AND NOT EXISTS(SELECT 1 FROM trip_core_person_bindings target
               WHERE target.account_id=c.account_id AND target.trip_id=c.trip_id AND target.person_id=m.id)
             AND NOT EXISTS(SELECT 1 FROM trip_person_cloud_create_receipts r
               WHERE r.account_id=c.account_id AND r.trip_id=c.trip_id AND r.person_id=m.id)
             AND NOT EXISTS(SELECT 1 FROM sync_operations op WHERE op.owner_user_id=c.account_id
               AND op.trip_id=c.trip_id AND op.entity_type='TRIP_PERSON' AND op.entity_id=m.id
               AND op.operation_type=? AND op.id<>?)`,
          scope.accountId, scope.tripId, certificate.epoch, certificate.access_revision,
          certificate.manifest_sha256, certificate.applied_generation, authority.personId,
          original.personId, original.displayName, personCloudCreateKind, original.operationId,
        );
        if (!eligible) return;
        await enqueueCloudTraveler(database, scope, request, null, clock());
        await assertDispatchScope(scope);
        retained = true;
      }));
      if (!retained) return null;
      announceLedgerQueueWorkAvailable();
      return request;
    },
    drafts: draftStorage ? createTripPersonEditorDraft(draftStorage, account) : undefined,
    async createLocallyForExistingTrip(
      scope: AccountRequestContext,
      input: Omit<PersonCloudCreate, "version" | "tripCreateOperationId">,
      authority?: ExistingTravelerAuthority,
    ) {
      coreUuid.parse(scope.tripId);
      if (input.tripId !== scope.tripId) throw Error("PERSON_QUEUE_BINDING");
      const result = await withAccountApplyGate<PersonCloudCreateWire | null>(async () => {
        let retained: PersonCloudCreateWire | null = null;
        await database.withTransactionAsync(async () => {
          await assertAccountRequestContext(scope, account);
          const existing = await readRetainedTraveler(database, scope, account, input);
          if (existing) {
            retained = existing;
            return;
          }
          const cached = await database.getFirstAsync<{
            epoch: string; personId: string; accessRevision: number; additive: number; manifestSha: string;
          }>(
            `SELECT c.epoch,c.access_revision AS accessRevision,p.person_id AS personId,c.manifest_sha256 AS manifestSha,
               EXISTS(SELECT 1 FROM trip_person_cloud_create_receipts r
                 WHERE r.account_id=c.account_id AND r.trip_id=c.trip_id
                   AND json_valid(r.request_json) AND json_valid(r.receipt_json)
                   AND json_extract(r.request_json,'$.expectedEpoch')=c.epoch
                   AND json_extract(r.receipt_json,'$.receiptVersion')=3) AS additive
             FROM trip_core_read_certificates c
             JOIN trip_core_scopes s ON s.account_id=c.account_id AND s.trip_id=c.trip_id
             JOIN trip_core_person_bindings p ON p.account_id=c.account_id AND p.trip_id=c.trip_id
             WHERE c.account_id=? AND c.trip_id=? AND c.complete=1
               AND s.revoked=0 AND s.access_revision=c.access_revision
               AND p.linked_account_id=c.account_id AND p.active=1 AND p.participating=1
               AND ((? IS NOT NULL AND p.person_id=? AND c.epoch=?
                 AND c.access_revision=? AND c.manifest_sha256=? AND c.applied_generation=?)
                 OR EXISTS (
                   SELECT 1 FROM ledger_actor_context actor
                   JOIN ledger_members member ON member.id=actor.member_id AND member.journey_id=actor.journey_id
                   WHERE actor.user_id=c.account_id AND actor.journey_id=c.trip_id AND actor.member_id=p.person_id
                   AND actor.role IN ('owner','organizer') AND member.status='linked'
                   AND COALESCE(member.participation_active,1)=1))`,
            scope.accountId, scope.tripId,
            authority?.personId ?? null, authority?.personId ?? null,
            authority?.certificate.epoch ?? null, authority?.certificate.access_revision ?? null,
            authority?.certificate.manifest_sha256 ?? null,
            authority?.certificate.applied_generation ?? null,
          );
          if (!cached) return;
          if (cached.additive || (authority?.additive && authority.personId === cached.personId &&
              authority.certificate.manifest_sha256 === cached.manifestSha)) {
            const request = personCloudCreateAdditiveSchema.parse({ ...input, version: 3, expectedEpoch: cached.epoch });
            retained = await retainCloudTraveler(database, scope, account, request, cached.personId, clock, null);
            return;
          }
          const { dependency, expectedAccessRevision } = await nextExistingPersonVersion(
            database, scope, cached.epoch, cached.accessRevision,
          );
          const request = personCloudCreateV2Schema.parse({
            ...input, version: 2, expectedEpoch: cached.epoch,
            expectedAccessRevision,
          });
          retained = await retainCloudTraveler(database, scope, account, request, cached.personId, clock, dependency);
        });
        return retained;
      });
      if (result) announceLedgerQueueWorkAvailable();
      return result;
    },
    async createForExistingTrip(
      scope: AccountRequestContext,
      input: Omit<PersonCloudCreate, "version" | "tripCreateOperationId">,
      authority: NonNullable<Awaited<ReturnType<typeof readExistingTravelerAuthority>>>,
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

          const { dependency, expectedAccessRevision } = await nextExistingPersonVersion(
            database, scope, request.expectedEpoch, request.expectedAccessRevision,
          );
          result = await retainCloudTraveler(
            database, scope, account,
            personCloudCreateV2Schema.parse({ ...request, expectedAccessRevision }),
            authority.personId, clock, dependency,
          );
        });
        return result;
      });
      announceLedgerQueueWorkAvailable();
      return retained;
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
          await assertDispatchScope(context);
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
          const request = personCloudCreateWireSchema.parse(JSON.parse(row.payload_json));
          if (
            request.operationId !== operationId ||
            row.idempotency_key !== operationId ||
            request.personId !== row.entity_id ||
            request.tripId !== context.tripId
          )
            throw Error("PERSON_QUEUE_BINDING");
          if (request.version === 3) {
            if (row.dependency_operation_id !== null) throw Error("PERSON_QUEUE_BINDING");
            ready = true;
            return;
          }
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
    async accept(receiptInput: PersonCloudCreateWireReceipt, scope: AccountRequestContext) {
      const receipt = personCloudCreateWireReceiptSchema.parse(receiptInput);
      if (
        receipt.actorAccountId !== scope.accountId ||
        receipt.request.tripId !== scope.tripId
      )
        throw Error("PERSON_RECEIPT_CONTEXT");
      await withAccountApplyGate(() =>
        database.withTransactionAsync(async () => {
          await assertDispatchScope(scope);
          const additive = receipt.receiptVersion === 3;
          const row = await database.getFirstAsync<{
            payload_json: string;
            entity_type: string;
            operation_type: string;
            owner_user_id: string;
            entity_id: string;
            trip_id: string;
            idempotency_key: string;
            dependency_operation_id: string | null;
          }>("SELECT * FROM sync_operations WHERE id=?", receipt.request.operationId);
          if (
            !row ||
            row.owner_user_id !== scope.accountId ||
            row.entity_type !== "TRIP_PERSON" ||
            row.operation_type !== personCloudCreateKind ||
            row.entity_id !== receipt.request.personId ||
            row.trip_id !== scope.tripId ||
            row.idempotency_key !== receipt.request.operationId ||
            row.payload_json !== json(receipt.request) ||
            (additive && row.dependency_operation_id !== null)
          )
            throw Error("PERSON_RECEIPT_INTENT_MISMATCH");
          if (!additive) {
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
          }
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
          if (additive) {
            // Fill only the original local placeholder. The immutable receipt
            // is valid even after the authoritative Person projection changes.
            await database.runAsync(
              `UPDATE ledger_members SET status='unlinked',participation_active=1,participation_revision=0,updated_at=?
               WHERE id=? AND journey_id=? AND display_name=? AND status='local' AND role IS NULL
                 AND participation_active IS NULL AND participation_revision IS NULL
                 AND NOT EXISTS(SELECT 1 FROM trip_core_person_bindings person
                   WHERE person.account_id=? AND person.trip_id=ledger_members.journey_id
                     AND person.person_id=ledger_members.id
                     AND (person.linked_account_id IS NOT NULL OR person.active=0 OR person.participating=0))`,
              clock(), receipt.person.personId, scope.tripId, receipt.person.displayName, scope.accountId,
            );
          } else {
            // No User ID, role grant, invitation or account link is inferred from a name.
            await database.runAsync(
              "UPDATE ledger_members SET status='unlinked',participation_active=1,participation_revision=0,updated_at=? WHERE id=? AND journey_id=? AND display_name=? AND status IN ('local','unlinked')",
              clock(),
              receipt.person.personId,
              scope.tripId,
              receipt.person.displayName,
            );
          }
          if (receipt.receiptVersion === 2) await database.runAsync(
            `UPDATE sync_operations SET status='COMPLETED',failure_category=NULL,last_error_code=NULL,updated_at=?
             WHERE id=? AND owner_user_id=? AND trip_id=? AND status='CONFLICT'
               AND last_error_code='PERSON_CREATE_STALE' AND payload_json=?`,
            clock(), receipt.request.operationId, scope.accountId, scope.tripId, row.payload_json,
          );
          await assertDispatchScope(scope);
        }),
      );
      if (receipt.receiptVersion === 3) announceLedgerQueueWorkAvailable();
    },
  };
}
