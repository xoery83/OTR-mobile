import { createServer } from "node:https";
import { once } from "node:events";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export async function startMcpIssuerCandidateListeners({
  candidate,
  issuerEndpoint,
  resourceEndpoint,
}) {
  const resource = new URL(resourceEndpoint.url);
  const resourceServer = createServer(resourceEndpoint.tls, async (req, res) => {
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
  const issuerServer = createServer(issuerEndpoint.tls, candidate.issuerHttp);
  const servers = [issuerServer, resourceServer];
  async function close() {
    await Promise.all(
      servers.map(
        (server) =>
          new Promise((resolve) => {
            server.close(resolve);
            server.closeAllConnections();
          }),
      ),
    );
  }
  try {
    await Promise.all(
      servers.map(async (server, i) => {
        const endpoint = i === 0 ? issuerEndpoint : resourceEndpoint;
        server.requestTimeout = 30000;
        server.headersTimeout = 8000;
        server.listen(endpoint.port, endpoint.bindHost);
        await once(server, "listening");
      }),
    );
    return {
      close,
      issuerAddress: issuerServer.address(),
      resourceAddress: resourceServer.address(),
    };
  } catch (error) {
    await close();
    throw error;
  }
}
