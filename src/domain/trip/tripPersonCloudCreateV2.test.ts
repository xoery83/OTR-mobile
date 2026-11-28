import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  personCloudCreateCommandSchema,
  personCloudCreateCommandReceiptSchema,
  personCloudCreateSchema,
} from "./tripPersonCloudCreate";

const request = () => ({
  version: 2,
  operationId: randomUUID(),
  tripId: randomUUID(),
  personId: randomUUID(),
  dataOwnership: "CLOUD_SHARED_AUTHORED",
  displayName: "Traveler 中文",
  expectedEpoch: randomUUID(),
  expectedAccessRevision: 3,
});

it("separates existing-Trip v2 from the unchanged parent-bound v1", () => {
  const v2 = request();
  expect(personCloudCreateCommandSchema.parse(v2)).toEqual(v2);
  expect(personCloudCreateSchema.safeParse(v2).success).toBe(false);
  const { expectedEpoch: _, expectedAccessRevision: __, ...common } = v2;
  const v1 = { ...common, version: 1, tripCreateOperationId: randomUUID() };
  expect(personCloudCreateCommandSchema.parse(v1)).toEqual(
    personCloudCreateSchema.parse(v1),
  );
});

it.each([
  { role: "owner" },
  { tripCreateOperationId: randomUUID() },
  { grantGeneration: 1 },
  { expectedEpoch: "invalid" },
  { expectedAccessRevision: 0 },
  { expectedAccessRevision: 1.5 },
  { displayName: " name " },
])("rejects forged authority and invalid CAS: %j", (patch) => {
  expect(
    personCloudCreateCommandSchema.safeParse({ ...request(), ...patch }).success,
  ).toBe(false);
});

it("requires matching version and exact Person identity in a v2 receipt", () => {
  const r = request();
  const receipt = {
    receiptVersion: 2,
    actorAccountId: randomUUID(),
    request: r,
    person: {
      personId: r.personId,
      tripId: r.tripId,
      displayName: r.displayName,
      status: "unlinked",
      userId: null,
      participationActive: true,
      participationRevision: 0,
    },
    acceptedAt: "2026-11-23T00:00:00Z",
  };
  expect(personCloudCreateCommandReceiptSchema.parse(receipt)).toEqual(receipt);
  expect(
    personCloudCreateCommandReceiptSchema.safeParse({ ...receipt, receiptVersion: 1 })
      .success,
  ).toBe(false);
  expect(
    personCloudCreateCommandReceiptSchema.safeParse({
      ...receipt,
      person: { ...receipt.person, personId: randomUUID() },
    }).success,
  ).toBe(false);
});
