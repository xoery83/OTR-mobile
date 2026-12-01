import { ApiClientError } from "../api/client";

export function isCaptureRequestError(error: unknown): error is ApiClientError {
  return error instanceof ApiClientError;
}
