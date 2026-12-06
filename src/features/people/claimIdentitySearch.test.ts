import { expect, it } from "vitest";
import { searchClaimPeople, suggestClaimPeople } from "./claimIdentitySearch";

const people = [{ personId: "a", displayName: "Caroline" },
  { personId: "b", displayName: "CAROLINE" }, { personId: "c", displayName: "Carol" },
  { personId: "d", displayName: "王小明" }];

it("shows all exact-name possibilities without picking a Person", () => {
  expect(suggestClaimPeople(people, "  Ｃａｒｏｌｉｎｅ ").map(person => person.personId)).toEqual(["a", "b"]);
  expect(suggestClaimPeople(people, "Car" )).toEqual([]);
  expect(suggestClaimPeople(people)).toEqual([]);
});

it("searches only the already admitted people by partial names", () => {
  expect(searchClaimPeople(people, "carol").map(person => person.personId)).toEqual(["a", "b", "c"]);
  expect(searchClaimPeople(people, "小明").map(person => person.personId)).toEqual(["d"]);
  expect(searchClaimPeople(people, "another traveler")).toEqual([]);
});
