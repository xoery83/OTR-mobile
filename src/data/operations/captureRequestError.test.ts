import { expect, it } from "vitest";
import { ApiClientError } from "../api/client";
import { isCaptureRequestError } from "./captureRequestError";

it.each([401, 403, 404, 409, 503])("classifies the existing typed request error %s without broadening it", (status) => {
  const error = new ApiClientError("Original scoped read", "http", status);
  expect(isCaptureRequestError(error)).toBe(true);
  expect(isCaptureRequestError(Object.assign(new Error("Other scope"), { status }))).toBe(false);
  expect(isCaptureRequestError({ status })).toBe(false);
});

it("keeps network errors typed and unrelated failures unclassified", () => {
  expect(isCaptureRequestError(new ApiClientError("Offline", "network"))).toBe(true);
  expect(isCaptureRequestError(new Error("CORE_ACCESS_REVOKED"))).toBe(false);
  expect(isCaptureRequestError(null)).toBe(false);
});
