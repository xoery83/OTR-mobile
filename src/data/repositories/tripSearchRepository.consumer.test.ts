// Portable network-none Reference-local synthetic producer, not real Auth/Hosted evidence.
import { expect, it, vi } from "vitest";
import { fixture, sha256 } from "./__fixtures__/captureBatchAssessment";
import { createTripCoreV2Repository } from "./tripCoreV2Repository";
import { createTripRepository } from "./tripRepository";
import { createTripSearchRepository } from "./tripSearchRepository";
import { migrations } from "../db/migrations";
import {
  referenceTripV1Full,
  seedReferenceTripV1Full,
  createReferenceTripV1LocalProducer,
} from "./__fixtures__/referenceTripV1";
vi.mock("../auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));

it("opens all accepted families through the owning Details route using only Item identity", async () => {
  const f = fixture(true, migrations.at(-1)!.id),
    account = f.getAccount;
  const core = createTripCoreV2Repository(f.db, account, sha256);
  const trips = createTripRepository(f.db, account, core);
  const saved = await seedReferenceTripV1Full(trips, core);
  const context = await core.captureContext(saved.id);
  const intents = await core.pending(context);
  expect(intents).toHaveLength(16);
  const producer = await createReferenceTripV1LocalProducer(
    await account(),
    sha256,
    true,
  );
  for (const intent of intents) {
    const result = await producer.execute(intent.command);
    expect(result.receipt.outcome).toBe("APPLIED");
    await core.applyReceipt(context, result.receipt);
  }
  const bundle = await producer.collection();
  await core.install(await core.beginRefresh(context, 1), bundle.manifest, bundle.pages);
  const reader = createTripSearchRepository(f.db, core, account);
  let page = await reader.page({
    query: "Reference",
    tripId: referenceTripV1Full.trip.tripId,
    category: "ITINERARY",
  });
  const flights = await reader.page({
    query: "Synthetic",
    tripId: referenceTripV1Full.trip.tripId,
    category: "ITINERARY",
  });
  for (const family of ["P1", "P2", "P3", "P4", "P5", "P6"]) {
    const search = family === "P2" ? flights : page;
    const results = search.results.filter((result) => result.family === family);
    expect(results.length, family).toBeGreaterThan(0);
    for (const result of results) {
      if (family === "P5") expect(result.transportSubtype).toBeTruthy();
      else expect(result.transportSubtype).toBeUndefined();
      expect(await reader.resolve(result, search.proofs[0]), result.title).toEqual({
        kind: "ITEM_DETAIL_ROUTE",
        family,
        itemId: result.id,
        tripId: result.tripId,
      });
    }
  }
  f.reopen();
  page = await reader.page({
    query: "Reference Booking-only activity",
    tripId: referenceTripV1Full.trip.tripId,
    category: "ITINERARY",
  });
  expect(await reader.resolve(page.results[0], page.proofs[0])).toMatchObject({
    kind: "ITEM_DETAIL_ROUTE",
    family: "P6",
    itemId: page.results[0].id,
  });
});
