import { assertPublicMcpListenerBinding } from "./publicBinding.mjs";
import { createServer } from "node:https";
import { once } from "node:events";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export async function startMcpIssuerCandidateListeners({
  candidate,
  issuerEndpoint,
  resourceEndpoint,
  nativeEndpoint,
  observeRevocationResponse,
  drainTimeoutMs = 5000,
}) {
  assertPublicMcpListenerBinding(candidate, issuerEndpoint, resourceEndpoint);
  const resource = new URL(resourceEndpoint.url);
  const native = nativeEndpoint && new URL(nativeEndpoint.url);
  if (native && (
    nativeEndpoint.url !== native.origin || native.protocol !== "https:" ||
    native.origin === resource.origin || native.origin === candidate.issuer ||
    typeof nativeEndpoint.handle !== "function"
  )) throw new TypeError("The Native companion requires a separate HTTPS origin");
  let accepting = false;
  function admit(res, server) {
    if (!accepting) {
      res.writeHead(503, { Connection: "close", "Cache-Control": "no-store" }).end();
      return false;
    }
    res.once("finish", () => {
      if (!accepting) setImmediate(() => server.closeIdleConnections());
    });
    return true;
  }
  function createFetchServer(endpoint, origin, handle) {
    const server = createServer(endpoint.tls, async (req, res) => {
      if (!admit(res, server)) return;
      const controller = new AbortController();
      const closed = () => controller.abort();
      res.once("close", closed);
      try {
        if (
          req.headers.host !== origin.host ||
          !req.url?.startsWith("/") ||
          req.url.startsWith("//")
        ) {
          res.writeHead(400).end();
          return;
        }
        const url = new URL(req.url, origin.origin);
        if (url.origin !== origin.origin || req.url !== url.pathname + url.search) {
          res.writeHead(400).end();
          return;
        }
        const method = req.method ?? "GET";
        const hasBody = method !== "GET" && method !== "HEAD";
        const request = new Request(url, {
          method,
          headers: Object.entries(req.headers).flatMap(([key, value]) =>
            value === undefined
              ? []
              : [[key, Array.isArray(value) ? value.join(", ") : value]],
          ),
          signal: controller.signal,
          ...(hasBody ? { body: Readable.toWeb(req), duplex: "half" } : {}),
        });
        const response = await handle(request);
        if (!response) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (response.body) await pipeline(Readable.fromWeb(response.body), res);
        else res.end();
      } catch {
        if (!res.headersSent) res.writeHead(503, { "Cache-Control": "no-store" }).end();
        else res.destroy();
      } finally {
        res.off("close", closed);
      }
    });
    return server;
  }
  const resourceServer = createFetchServer(resourceEndpoint, resource, candidate.resourceHttp);
  const nativeServer = native && createFetchServer(nativeEndpoint, native, nativeEndpoint.handle);
  const issuerServer = createServer(issuerEndpoint.tls, (req, res) => {
    if (
      observeRevocationResponse &&
      req.method === "POST" &&
      req.headers.host === new URL(candidate.issuer).host &&
      req.url?.split("?", 1)[0] === "/token/revocation"
    ) {
      // Record transport only. HTTP 200 alone cannot prove a grant changed.
      res.once("close", () =>
        observeRevocationResponse(res.writableFinished ? res.statusCode : null),
      );
    }
    if (admit(res, issuerServer)) return candidate.issuerHttp(req, res);
  });
  const servers = nativeServer ? [issuerServer, resourceServer, nativeServer] : [issuerServer, resourceServer];
  const sockets = new Set();
  for (const server of servers) {
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    server.requestTimeout = 30000;
    server.headersTimeout = 8000;
  }

  let closing;
  function close(timeout) {
    if (closing) return closing;
    accepting = false;
    const deadline = setTimeout(() => {
      for (const socket of sockets) socket.destroy();
    }, timeout);
    closing = Promise.all(servers.map((server) =>
      new Promise((resolve) => server.close(() => resolve())),
    )).finally(() => clearTimeout(deadline));
    return closing;
  }

  try {
    issuerServer.listen(issuerEndpoint.port, issuerEndpoint.bindHost);
    await once(issuerServer, "listening");
    resourceServer.listen(resourceEndpoint.port, resourceEndpoint.bindHost);
    await once(resourceServer, "listening");
    if (nativeServer) {
      nativeServer.listen(nativeEndpoint.port, nativeEndpoint.bindHost);
      await once(nativeServer, "listening");
    }
    accepting = true;
    return {
      close: () => close(drainTimeoutMs),
      issuerAddress: issuerServer.address(),
      resourceAddress: resourceServer.address(),
      ...(nativeServer && { nativeAddress: nativeServer.address() }),
    };
  } catch (error) {
    await close(0);
    throw error;
  }
}
