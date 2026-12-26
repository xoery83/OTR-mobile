import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { expect } from "vitest";
import { authorizeFile } from "../../../mcp/managedAttachmentConsent";
import { documentRef } from "./archive";
import { intentDigest, type Transaction } from "./catalog";
import { managedFileAuthority } from "./managed";

export async function exerciseManagedFiles(
  pool: Pool,
  transaction: Transaction,
  accountId: string,
  tripId: string,
) {
  const clientId = randomUUID(),
    sessionId = randomUUID(),
    evidenceId = randomUUID();
  const policyHash = "a".repeat(64),
    expiresAt = Date.now() + 60000;
  const issuer = "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1";
  const subject = {
    resource: "https://api-dev.xoery.art/mcp",
    accountId,
    clientId,
    managedConsent: { sessionId, evidenceId, policyHash },
    scopes: ["otr.trips.read", "otr.trips.write"],
    expiresAt,
    read: async () => Response.json({}),
  };
  const config = {
    accountId,
    tripId,
    clientId,
    policyHash,
    expiresAt,
    windowUnits: 3,
    origins: [{ host: "synthetic.invalid", pins: ["8.8.8.8"] }],
  };
  const authority = managedFileAuthority(transaction, config);
  const signal = new AbortController().signal;
  const actor = {
    accountId,
    clientIds: [clientId],
    loginExpiresAt: expiresAt,
    grantedAt: new Date(Date.now() - 60000).toISOString(),
  };
  const request = (change?: object, user = actor, host = authority) =>
    host.firstParty(
      new Request(
        "https://api-dev.xoery.art/mcp/file-consent",
        change
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(change),
            }
          : {},
      ),
      user,
    );
  const scopes = ["otr.files.read", "otr.files.write"];
  const allow = {
    version: "otr.mcp.attachments/2.1",
    operationId: randomUUID(),
    clientId,
    tripId,
    evidenceId,
    expectedGeneration: 0,
    scopes,
  };
  expect((await request()).status).toBe(403);
  await pool.query(
    `insert into public.otr_mcp_managed_consents values
    ($1,$2,$3,'{}','SESSION_OPEN',now()),
    ($4,null,$5,$6,'APPROVED',now()+interval '2 minutes')`,
    [
      randomUUID(),
      accountId + ":" + sessionId,
      JSON.stringify({ accountId, sessionId }),
      evidenceId,
      JSON.stringify({ accountId, sessionId, clientId, issuer, expiresAt }),
      JSON.stringify({ policyHash }),
    ],
  );
  const lookup = () =>
    authorizeFile(subject, "otr.files.write", signal, authority.readDecision);
  await expect(lookup()).rejects.toThrow();
  expect((await request(allow, { ...actor, accountId: randomUUID() })).status).toBe(403);
  expect((await request({ ...allow, evidenceId: randomUUID() })).status).toBe(403);
  expect(await (await request()).json()).toMatchObject({ generation: 0, scopes: [] });
  expect((await request(allow)).status).toBe(403);
  const otherSession = randomUUID();
  await pool.query(
    "insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,$3),($4,$2,$3)",
    [sessionId, accountId, clientId, otherSession],
  );
  expect((await request(allow)).status).toBe(403);
  await pool.query("update auth.sessions set not_after=now() where id=$1", [
    otherSession,
  ]);
  await pool.query(
    "update public.otr_mcp_managed_consents set decided_at=clock_timestamp()-interval '10 seconds' where id=$1",
    [evidenceId],
  );
  expect(
    (
      await request(allow, {
        ...actor,
        grantedAt: new Date(Date.now() - 1000).toISOString(),
      })
    ).status,
  ).toBe(403);
  const padded = (length: number) => {
    const bytes = Buffer.from(JSON.stringify(allow).padEnd(length, " "));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 1024));
        controller.enqueue(bytes.subarray(1024));
        controller.close();
      },
    });
    return authority.firstParty(
      new Request("https://api-dev.xoery.art/mcp/file-consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit),
      actor,
    );
  };
  expect((await padded(2049)).status).toBe(403);
  const delayed = managedFileAuthority(
    async (run) =>
      transaction(async (db) => {
        // Expire this Native login before it can acquire the subject lock.
        await db.query("select pg_sleep(0.05)");
        return run(db);
      }),
    config,
  );
  expect(
    (await request(allow, { ...actor, loginExpiresAt: Date.now() + 25 }, delayed)).status,
  ).toBe(403);
  expect((await (await request()).json()).generation).toBe(0);
  const [a, b] = await Promise.all([padded(2048), request(allow)]);
  expect([a.status, b.status]).toEqual([200, 200]);
  const accepted = await a.json();
  expect(accepted).toEqual(await b.json());
  expect(JSON.stringify(accepted)).not.toContain(sessionId);
  expect((await request({ ...allow, scopes: [] })).status).toBe(403);
  const generation = accepted.generation;
  const auth = await lookup();
  expect(auth.fileConsentGeneration).toBe(generation);
  const file = documentRef("shared-dev", tripId, accountId, randomUUID());
  const base = {
    actor: { account: accountId, client: clientId, consent: generation },
    file,
    operation: randomUUID(),
    max: 12582912,
    mediaType: "application/pdf",
  };
  const stage = {
    ...base,
    stage: "b".repeat(64),
    purpose: "ARCHIVE_SYNTHETIC_HOTEL_PDF",
  };
  const save = {
    ...base,
    sha256: "c".repeat(64),
    dest: { title: "Synthetic", links: [] },
    visibility: "PRIVATE",
    stagedRef: randomUUID(),
    byteSize: 600,
  };
  const apply = (body: typeof save) =>
    transaction((tx) =>
      authority.admit(auth, "APPLY", body, intentDigest(body), signal, tx),
    );
  await authority.admit(auth, "STAGE", stage, intentDigest(stage), signal);
  await expect(apply(save)).rejects.toThrow();
  await authority.admit(auth, "PREVIEW", save, intentDigest(save), signal);
  await expect(apply({ ...save, visibility: "GROUP" })).rejects.toThrow();
  await expect(
    apply({ ...save, dest: { ...save.dest, title: "Replaced" } }),
  ).rejects.toThrow();
  await apply(save);
  expect(
    (
      await pool.query(
        "select phase from otr_attachment.file_admissions where actor=$1",
        [accountId],
      )
    ).rows,
  ).toHaveLength(3);
  const another = () => {
    const item = { ...stage, operation: randomUUID() };
    return authority.admit(auth, "STAGE", item, intentDigest(item), signal);
  };
  const concurrent = await Promise.allSettled([another(), another()]);
  expect(concurrent.filter((c) => c.status === "fulfilled")).toHaveLength(1);
  await authority.admit(auth, "STAGE", stage, intentDigest(stage), signal);
  const downgraded = await (
    await request({
      ...allow,
      scopes: ["otr.files.read"],
      operationId: randomUUID(),
      expectedGeneration: generation,
    })
  ).json();
  const reader = await authorizeFile(
    subject,
    "otr.files.read",
    signal,
    authority.readDecision,
  );
  expect(await authority.statusGeneration(reader, base.operation, signal)).toBe(
    generation,
  );
  await expect(lookup()).rejects.toThrow();
  await expect(apply(save)).rejects.toThrow();
  const revoke = {
    ...allow,
    operationId: randomUUID(),
    scopes: [],
    expectedGeneration: downgraded.generation,
  };
  expect((await request(revoke)).status).toBe(200);
  expect(await (await request(allow)).json()).toMatchObject({
    scopes: [],
    lastOperation: revoke.operationId,
  });
  await expect(apply(save)).rejects.toThrow();
  await expect(lookup()).rejects.toThrow();
  const rev = await (await request()).json();
  expect(
    (
      await request({
        ...allow,
        operationId: randomUUID(),
        expectedGeneration: rev.generation,
      })
    ).status,
  ).toBe(200);
  await expect(authority.authorize(auth, "APPLY", signal)).rejects.toThrow();
  const renewed = await authorizeFile(
    subject,
    "otr.files.read",
    signal,
    authority.readDecision,
  );
  expect(await authority.statusGeneration(renewed, base.operation, signal)).not.toBe(
    generation,
  );
  const future = managedFileAuthority(transaction, {
    ...config,
    expiresAt: expiresAt + 30000,
    windowUnits: 4,
  });
  expect((await (await request(undefined, actor, future)).json()).expiresAt).toBe(
    expiresAt,
  );
  const expiredStage = {
    ...stage,
    operation: randomUUID(),
    actor: { ...stage.actor, consent: renewed.fileConsentGeneration! },
  };
  await future.admit(
    await lookup(),
    "STAGE",
    expiredStage,
    intentDigest(expiredStage),
    signal,
  );
  // Shift only the isolated fixture's clock interval to model a restart after expiry.
  await pool.query(
    `update otr_attachment.file_decisions set decided_at=clock_timestamp()-interval '2 seconds',
    valid_until=clock_timestamp()-interval '1 second' where generation=$1`,
    [renewed.fileConsentGeneration],
  );
  expect((await (await request(undefined, actor, future)).json()).scopes).toEqual([]);
  for (const scope of scopes) {
    await expect(
      authorizeFile(
        subject,
        scope as "otr.files.read" | "otr.files.write",
        signal,
        future.readDecision,
      ),
    ).rejects.toThrow();
  }
  const fresh = await (
    await request(
      {
        ...allow,
        operationId: randomUUID(),
        expectedGeneration: renewed.fileConsentGeneration,
      },
      actor,
      future,
    )
  ).json();
  expect(fresh.expiresAt).toBe(expiresAt + 30000);
  const freshReader = await authorizeFile(
    subject,
    "otr.files.read",
    signal,
    future.readDecision,
  );
  expect(await future.statusGeneration(freshReader, expiredStage.operation, signal)).toBe(
    fresh.generation,
  );
  await pool.query(
    "update public.otr_mcp_managed_consents set state='REVOKED' where session_key=$1",
    [accountId + ":" + sessionId],
  );
  await expect(lookup()).rejects.toThrow();
}
