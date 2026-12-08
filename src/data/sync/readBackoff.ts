import { ApiClientError } from "../api/client";

export function readRetryDeadline(
  failures: number,
  error: unknown,
  now = Date.now(),
  random = Math.random(),
) {
  const baseDelay = 15_000 * 2 ** Math.min(failures, 3);
  const jitteredDeadline = now + Math.round(baseDelay * (0.5 + random));
  return Math.max(
    jitteredDeadline,
    error instanceof ApiClientError ? error.retryAfterAt ?? 0 : 0,
  );
}
