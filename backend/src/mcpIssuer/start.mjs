import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
// The build emits the runtime bundle beside this launcher.
// eslint-disable-next-line import/no-unresolved
import * as api from "./index.mjs";

const filename = process.env.OTR_MCP_ISSUER_CONFIG_MODULE;
if (!filename || !isAbsolute(filename)) {
  console.error("MCP issuer requires its approved, separately mounted config module");
  process.exit(78);
}

let closeDependencies;
try {
  const config = await import(pathToFileURL(filename).href);
  const mounted = await config.default(api);
  const { options, issuerEndpoint, resourceEndpoint, nativeEndpoint } = mounted;
  closeDependencies = mounted.closeDependencies;

  const candidate = api.createMcpIssuerCandidate({
    ...options,
    browserUi: options.browserUi && {
      ...options.browserUi,
      javascript: await readFile(new URL("./browser.mjs", import.meta.url)),
    },
  });
  if (!await candidate.journeyCurrencyReady()) throw Error("MCP_CURRENCY_APPROVAL_NOT_READY");
  const listeners = await api.startMcpIssuerCandidateListeners({
    candidate,
    issuerEndpoint,
    resourceEndpoint,
    nativeEndpoint,
    observeRevocationResponse(status) {
      console.info(JSON.stringify({ event: "mcp_issuer_revocation_response", status }));
    },
  });
  mounted.startDependencies?.();
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    try {
      await listeners.close();
    } finally {
      await closeDependencies?.();
    }
  }
  const stop = () => {
    void close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  console.info(JSON.stringify({ event: "mcp_issuer_listeners_ready" }));
} catch (error) {
  await Promise.resolve().then(() => closeDependencies?.()).catch(() => {});
  const reason = error?.message === "MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY"
    ? "MCP_CANDIDATE_EXPENSE_WRITER_NOT_READY"
    : undefined;
  console.error(JSON.stringify({ event: "mcp_issuer_candidate_startup_failed", reason }));
  process.exit(78);
}
