import { createRequestBoundary } from "../../../src/data/api/requestBoundary";
import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIPv4 } from "node:net";
import type { IncomingMessage } from "node:http";

// Only service-configured exact platform hosts and pinned IPv4 destinations.
// IPv6 and redirects stay closed until separately qualified.
function platformUrl(raw: string, pins: ReadonlyMap<string, readonly string[]>) {
  const u = new URL(raw);
  const approved = pins.get(u.hostname);
  if (
    u.protocol !== "https:" ||
    !approved ||
    u.username ||
    u.password ||
    u.port ||
    u.hash ||
    isIPv4(u.hostname)
  )
    throw Error("SOURCE_REJECTED");
  return u;
}
export function platformSource(
  raw: string,
  pins: ReadonlyMap<string, readonly string[]>,
  addresses: readonly string[],
) {
  const u = platformUrl(raw, pins);
  const approved = pins.get(u.hostname);
  if (!approved || !addresses.length) throw Error("SOURCE_REJECTED");
  for (const ip of addresses) {
    const [a, b, c] = ip.split(".").map(Number);
    if (
      !approved.includes(ip) ||
      !isIPv4(ip) ||
      [0, 10, 127].includes(a) ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    )
      throw Error("SOURCE_REJECTED");
  }
  return { url: u, address: addresses[0] };
}
export function createPlatformDownload(pins: ReadonlyMap<string, readonly string[]>) {
  return async function* download(
    raw: string,
    parent: AbortSignal,
    max: number,
    recheck: (signal: AbortSignal) => Promise<void>,
    expiresAt: number,
  ) {
    let response: IncomingMessage | undefined;
    let boundary: ReturnType<typeof createRequestBoundary> | undefined;
    try {
      parent.throwIfAborted();
      const host = platformUrl(raw, pins).hostname;
      const remaining = expiresAt - Date.now();
      if (!Number.isSafeInteger(remaining) || remaining <= 0)
        throw Error("SOURCE_REJECTED");
      // DNS and the grant check may outlive cancellation. Never let their
      // late resolution open a connection or keep the receive lease waiting.
      boundary = createRequestBoundary(Math.min(remaining, 90000), parent, () => {
        if (Date.now() >= expiresAt) throw Error("SOURCE_REJECTED");
      });
      const { signal } = boundary;
      const resolved = await boundary.run(() => lookup(host, { all: true, family: 4 }));
      const { url, address } = platformSource(
        raw,
        pins,
        resolved.map((a) => a.address),
      );
      await boundary.run(() => recheck(signal));
      boundary.assertCurrent();
      response = await new Promise<IncomingMessage>((resolve, reject) => {
        const req = get(
          url,
          {
            signal,
            agent: false,
            family: 4,
            lookup: (_name, _options, done) => done(null, address, 4),
            headers: { Accept: "application/pdf", "Accept-Encoding": "identity" },
          },
          resolve,
        );
        req.once("error", reject);
      });
      if (
        response.socket.remoteAddress !== address ||
        response.statusCode !== 200 ||
        (response.headers["content-encoding"] ?? "identity") !== "identity" ||
        Number(response.headers["content-length"] ?? 0) > max
      )
        throw Error("SOURCE_REJECTED");
      let length = 0;
      for await (const bytes of response) {
        boundary.assertCurrent();
        if ((length += bytes.length) > max) throw Error("SOURCE_REJECTED");
        yield bytes as Buffer;
      }
      boundary.assertCurrent();
      if (!response.complete || !length) throw Error("SOURCE_REJECTED");
    } catch {
      throw Error("PLATFORM_FILE_UNAVAILABLE");
    } finally {
      boundary?.close();
      response?.destroy();
    }
  };
}
