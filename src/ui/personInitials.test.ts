import { expect, it } from "vitest";
import { personInitials } from "./personInitials";

it.each([
  [" Leon Li ", "LL"],
  ["Alex", "AL"],
  ["李小明", "李小"],
  ["e\u0301lodie Durand", "ÉD"],
  ["QA894IPAD", "QA"],
  ["ßa", "SA"],
  ["Q", "Q"],
  ["👤", undefined],
  ["", undefined],
])("formats the avatar for %j as %j", (name, expected) => {
  expect(personInitials(name)).toBe(expected);
});
