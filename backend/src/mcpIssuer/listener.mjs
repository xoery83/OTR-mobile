import { createServer } from "node:https";
import { once } from "node:events";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export async function startMcpIssuerCandidateListeners({
  candidate,
  issuerEndpoint,
  resourceEndpoint,
  drainTimeoutMs = 5000,
}) {
  const resource = new URL(resourceEndpoint.url);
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
  const resourceServer = createServer(resourceEndpoint.tls, async (req, res) => {
    if (!admit(res, resourceServer)) return;
    const controller = new AbortController();
    const closed = () => controller.abort();
    res.once("close", closed);
    try {
      if (
        req.headers.host !== resource.host ||
        !req.url?.startsWith("/") ||
        req.url.startsWith("//")
      ) {
        res.writeHead(400).end();
        return;
      }
      const url = new URL(req.url, resource.origin);
      if (url.origin !== resource.origin || req.url !== url.pathname + url.search) {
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
      const response = await candidate.resourceHttp(request);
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
  const issuerServer = createServer(issuerEndpoint.tls, (req, res) => {
    if (admit(res, issuerServer)) return candidate.issuerHttp(req, res);
  });
  const servers = [issuerServer, resourceServer];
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
    accepting = true;
    return {
      close: () => close(drainTimeoutMs),
      issuerAddress: issuerServer.address(),
      resourceAddress: resourceServer.address(),
    };
  } catch (error) {
    await close(0);
    throw error;
  }
}
