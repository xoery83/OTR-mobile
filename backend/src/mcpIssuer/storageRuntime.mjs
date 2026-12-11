import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const version = "1.109.0";

function validateCandidate({ node26, sourceRoot, databaseUrl, authJwtSecret, port }) {
  const db = new URL(databaseUrl);
  if (
    !isAbsolute(node26) ||
    !isAbsolute(sourceRoot) ||
    !["postgresql:", "postgres:"].includes(db.protocol) ||
    db.hostname !== "127.0.0.1" ||
    !db.port ||
    db.pathname !== "/mcp_issuer_test" ||
    !db.password ||
    db.username !== "postgres" ||
    db.hash ||
    db.search ||
    typeof authJwtSecret !== "string" ||
    !/^[0-9a-f]{64}$/.test(authJwtSecret) ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535
  ) {
    throw new Error("STORAGE_DISPOSABLE_LOOPBACK_CONFIG_REQUIRED");
  }
}

export async function withIsolatedStorageApi(options, run) {
  validateCandidate(options);
  const directory = await mkdtemp(join(tmpdir(), "tripxo-storage-"));
  const origin = "http://127.0.0.1:" + options.port;
  let child;
  let exited;
  try {
    child = spawn(options.node26, ["dist/start/server.js"], {
      cwd: options.sourceRoot,
      stdio: "ignore",
      env: {
        PATH: "/usr/bin:/bin",
        NODE_ENV: "production",
        VERSION: version,
        SERVER_HOST: "127.0.0.1",
        SERVER_PORT: String(options.port),
        AUTH_JWT_SECRET: options.authJwtSecret,
        AUTH_JWT_ALGORITHM: "HS256",
        DB_INSTALL_ROLES: "true",
        DATABASE_URL: options.databaseUrl,
        STORAGE_BACKEND: "file",
        STORAGE_FILE_BACKEND_PATH: directory,
        STORAGE_S3_BUCKET: "local-acceptance",
        MULTI_TENANT: "false",
        PG_QUEUE_ENABLE: "false",
        IMAGE_TRANSFORMATION_ENABLED: "false",
        S3_PROTOCOL_ENABLED: "false",
        LOG_LEVEL: "silent",
      },
    });
    exited = new Promise((resolve) => {
      child.once("exit", resolve);
      child.once("error", resolve);
    });
    const wait = AbortSignal.timeout(45000);
    while (!wait.aborted && child.exitCode === null && child.signalCode === null) {
      let ready = false;
      try {
        const response = await fetch(origin + "/version", {
          redirect: "error",
          signal: AbortSignal.timeout(1000),
        });
        const displayedVersion = (await response.text()).trim().replace(/^"/, "").replace(/"$/, "");
        ready = response.ok && displayedVersion === version;
      } catch {
        // The listener may not have finished official migrations yet.
      }
      if (ready) return await run(origin);
      if (await Promise.race([delay(200, false), exited.then(() => true)])) break;
    }
    throw new Error("STORAGE_API_STARTUP_UNAVAILABLE");
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    if (exited) {
      const stopped = await Promise.race([exited.then(() => true), delay(4000, false)]);
      if (!stopped) {
        child.kill("SIGKILL");
        await exited;
      }
    }
    await rm(directory, { recursive: true, force: true });
  }
}
