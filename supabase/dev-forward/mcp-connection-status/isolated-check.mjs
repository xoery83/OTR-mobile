import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
assert(process.argv[2], "Pass the isolated PGlite module path");
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const tableAcl = `SELECT a.grantee::regrole::text AS grantee, a.privilege_type, a.is_grantable
  FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
  WHERE c.oid='public.otr_mcp_managed_consents'::regclass
  ORDER BY a.grantee, a.privilege_type`;
try {
  await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE ROLE otr_trip_core_v2_gateway;
 CREATE SCHEMA auth;
 CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL, oauth_client_id uuid, not_after timestamptz);
 CREATE TABLE public.otr_mcp_managed_consents (
   id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_key text UNIQUE, secret_hash text,
   oauth_session jsonb, native_snapshot jsonb, policy jsonb, state text,
   created_at timestamptz DEFAULT now(), challenge_expires_at timestamptz,
   consent_expires_at timestamptz, decided_at timestamptz, revoked_at timestamptz
 );
 ALTER TABLE public.otr_mcp_managed_consents ENABLE ROW LEVEL SECURITY;
 CREATE POLICY fixture_gateway ON public.otr_mcp_managed_consents TO otr_trip_core_v2_gateway
   USING (session_user='otr_trip_core_v2_gateway') WITH CHECK (session_user='otr_trip_core_v2_gateway');
 GRANT SELECT, INSERT, UPDATE ON public.otr_mcp_managed_consents TO otr_trip_core_v2_gateway;
 `);
  await db.exec(
    await readFile(
      new URL("./20261209000100_mcp_connection_status.sql", import.meta.url),
      "utf8",
    ),
  );
  const actor = "11111111-1111-4111-8111-111111111111";
  const foreign = "22222222-2222-4222-8222-222222222222";
  const client = "33333333-3333-4333-8333-333333333333";
  const session = "44444444-4444-4444-8444-444444444444";
  const secondSession = "55555555-5555-4555-8555-555555555555";
  const issuer = "https://synthetic.invalid/auth/v1";
  const policy = "a".repeat(64);
  const fresh = new Date(Date.now() - 60_000).toISOString();
  await db.query("INSERT INTO auth.sessions VALUES ($1,$2,$3,NULL)", [
    session,
    actor,
    client,
  ]);
  await db.query(
    `INSERT INTO public.otr_mcp_managed_consents
       (state,session_key,oauth_session,policy,decided_at,consent_expires_at)
       VALUES ('APPROVED',NULL,$1,$2,now(),now()+interval '5 min')`,
    [
      JSON.stringify({
        issuer,
        accountId: actor,
        clientId: client,
        sessionId: session,
        expiresAt: Date.now() + 240_000,
      }),
      JSON.stringify({ policyHash: policy }),
    ],
  );
  const query =
    "SELECT public.mcp_managed_connection_is_current($1::uuid,$2::uuid,$3,$4,$5::timestamptz) AS connected";
  const withRole = (role, callback) =>
    db.transaction(async (tx) => {
      await tx.exec("SET LOCAL SESSION AUTHORIZATION " + role);
      return callback(tx);
    });
  const asGateway = (callback) => withRole("otr_trip_core_v2_gateway", callback);
  const asFixtureOwner = (sql, args) =>
    withRole("postgres", (tx) => tx.query(sql, args));
  const defaults = [actor, client, issuer, policy, fresh];
  const read = async (params = defaults) =>
    (await asGateway((tx) => tx.query(query, params))).rows[0].connected;
  assert.equal(await read(), true);
  await asFixtureOwner("INSERT INTO auth.sessions VALUES ($1,$2,$3,NULL)", [
    secondSession,
    actor,
    client,
  ]);
  assert.equal(
    await read(),
    false,
    "An approved session cannot prove connection while another same-client session is active",
  );
  await asFixtureOwner(
    "UPDATE auth.sessions SET not_after=now()-interval '1 min' WHERE id=$1",
    [secondSession],
  );
  assert.equal(await read(), true, "An expired sibling session is irrelevant");
  await asFixtureOwner(
    "UPDATE auth.sessions SET user_id=$2, not_after=NULL WHERE id=$1",
    [secondSession, foreign],
  );
  assert.equal(await read(), true, "A foreign Account session is irrelevant");
  await asFixtureOwner(
    "UPDATE auth.sessions SET user_id=$2, oauth_client_id=$3 WHERE id=$1",
    [secondSession, actor, foreign],
  );
  assert.equal(await read(), true, "A different client session is irrelevant");
  for (const args of [
    [foreign, client, issuer, policy, fresh],
    [actor, foreign, issuer, policy, fresh],
    [actor, client, "foreign", policy, fresh],
    [actor, client, issuer, "b".repeat(64), fresh],
    [actor, client, issuer, policy, new Date(Date.now() + 60_000).toISOString()],
  ])
    assert.equal(await read(args), false);
  for (const role of ["anon", "authenticated", "service_role"])
    await assert.rejects(
      withRole(role, (tx) => tx.query(query, defaults)),
      { code: "42501" },
    );
  await assert.rejects(
    asGateway((tx) => tx.query("SELECT * FROM auth.sessions")),
    { code: "42501" },
  );
  await db.exec("SET SESSION AUTHORIZATION postgres");
  await db.query(
    "UPDATE auth.sessions SET not_after=now()-interval '1 min' WHERE id=$1",
    [session],
  );
  assert.equal(await read(), false);
  await db.query("UPDATE auth.sessions SET not_after=NULL WHERE id=$1", [session]);
  await db.query(
    "INSERT INTO public.otr_mcp_managed_consents (state,session_key) VALUES ('REVOKED',$1)",
    [actor + ":" + session],
  );
  assert.equal(await read(), false);
  await db.exec(
    "DELETE FROM public.otr_mcp_managed_consents WHERE state='REVOKED'; UPDATE public.otr_mcp_managed_consents SET oauth_session=jsonb_set(oauth_session,'{expiresAt}','10'::jsonb);",
  );
  assert.equal(await read(), false);
  const forward = await readFile(
    new URL("./20261210000100_mcp_refreshed_status_bearer.sql", import.meta.url),
    "utf8",
  );
  const originalAcl = (await db.query(tableAcl)).rows;
  await db.exec("REVOKE INSERT ON public.otr_mcp_managed_consents FROM otr_trip_core_v2_gateway");
  await assert.rejects(db.exec(forward), /drifted from the reviewed baseline/);
  await db.exec(`ROLLBACK;
    GRANT INSERT ON public.otr_mcp_managed_consents TO otr_trip_core_v2_gateway;`);
  assert.deepEqual((await db.query(tableAcl)).rows, originalAcl);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM pg_attribute
    WHERE attrelid='public.otr_mcp_managed_consents'::regclass
      AND attname='status_bearer_expires_ms'`)).rows[0].n, 0);
  const columns = `SELECT attname,
    has_column_privilege('otr_trip_core_v2_gateway',attrelid,attnum,'SELECT') AS can_read,
    has_column_privilege('otr_trip_core_v2_gateway',attrelid,attnum,'INSERT') AS can_insert,
    has_column_privilege('otr_trip_core_v2_gateway',attrelid,attnum,'UPDATE') AS can_update
    FROM pg_attribute WHERE attrelid='public.otr_mcp_managed_consents'::regclass
      AND attnum>0 AND NOT attisdropped ORDER BY attnum`;
  const originalColumns = (await db.query(columns)).rows;
  assert.equal(originalColumns.length, 12);
  await db.exec(forward);
  assert.deepEqual((await db.query(columns)).rows, [
    ...originalColumns,
    { attname: "status_bearer_expires_ms", can_read: false, can_insert: false, can_update: false },
  ]);
  await asGateway(async (tx) => {
    const scratch = "acl-fixture";
    const consent = await tx.query(`INSERT INTO public.otr_mcp_managed_consents
       (id,secret_hash,session_key,oauth_session,native_snapshot,policy,state,challenge_expires_at,consent_expires_at)
       VALUES (gen_random_uuid(),$1,$1,'{}','{}','{}','SESSION_OPEN',now(),now())
       ON CONFLICT (session_key) DO NOTHING RETURNING id`, [scratch]);
    assert.equal(consent.rows.length, 1);
    const locked = await tx.query(
      "SELECT state FROM public.otr_mcp_managed_consents WHERE session_key=$1 FOR UPDATE", [scratch],
    );
    assert.equal(locked.rows[0].state, "SESSION_OPEN");
    const changed = await tx.query(`UPDATE public.otr_mcp_managed_consents
       SET state='REVOKED',decided_at=clock_timestamp(),revoked_at=clock_timestamp()
       WHERE session_key=$1 RETURNING id`, [scratch]);
    assert.deepEqual(changed.rows, consent.rows);
  });
  const readBinding = `SELECT id::text, secret_hash, oauth_session, native_snapshot, policy, state,
   (extract(epoch FROM challenge_expires_at)*1000)::bigint::text AS challenge_expires_ms,
   (extract(epoch FROM consent_expires_at)*1000)::bigint::text AS consent_expires_ms
   FROM public.otr_mcp_managed_consents
   WHERE oauth_session->>'issuer'=$1
   AND oauth_session->>'accountId'=$2 AND oauth_session->>'clientId'=$3
   AND oauth_session->>'sessionId'=$4 AND policy->>'policyHash'=$5
   AND state='APPROVED' AND consent_expires_at>clock_timestamp()
   AND NOT EXISTS (
     SELECT 1 FROM public.otr_mcp_managed_consents AS revoked
     WHERE revoked.session_key=$2 || ':' || $4 AND revoked.state='REVOKED'
   ) LIMIT 2`;
  assert.equal((await asGateway((tx) => tx.query(
    readBinding, [issuer, actor, client, session, policy],
  ))).rows.length, 1, "ordinary binding is read under existing column-level privileges");
  for (const denied of [
    "SELECT to_jsonb(consent) FROM public.otr_mcp_managed_consents AS consent",
    "SELECT status_bearer_expires_ms FROM public.otr_mcp_managed_consents",
    "UPDATE public.otr_mcp_managed_consents SET status_bearer_expires_ms=1",
    "INSERT INTO public.otr_mcp_managed_consents (status_bearer_expires_ms) VALUES (1)",
  ]) {
    await assert.rejects(asGateway((tx) => tx.query(denied)), { code: "42501" });
  }
  const approval = (await db.query(
    "SELECT id, oauth_session, decided_at, consent_expires_at FROM public.otr_mcp_managed_consents WHERE state='APPROVED'",
  )).rows[0];
  const proof = Date.now() + 180_000;
  const observe = "SELECT public.mcp_managed_observe_status_bearer($1,$2,$3,$4,$5,$6,$7)";
  const call = (args = [approval.id, actor, client, session, issuer, policy, proof]) =>
    asGateway((tx) => tx.query(observe, args));
  assert.equal(await read(), false);
  await call();
  assert.equal(await read(), false, "no open Managed session lock row");
  await db.query(
    "INSERT INTO public.otr_mcp_managed_consents (state,session_key) VALUES ('SESSION_OPEN',$1)",
    [actor + ":" + session],
  );
  await call([approval.id, actor, foreign, session, issuer, policy, proof]);
  await call([approval.id, actor, client, secondSession, issuer, policy, proof]);
  await call([approval.id, foreign, client, session, issuer, policy, proof]);
  await call([approval.id, actor, client, session, issuer, "b".repeat(64), proof]);
  assert.equal(await read(), false, "mismatched proofs do not advance status");
  await call();
  assert.equal(await read(), true, "live newer bearer restores status on the approved session");
  await call([approval.id, actor, client, session, issuer, policy, proof - 1000]);
  const unchanged = (await db.query(
    "SELECT id, oauth_session, decided_at, consent_expires_at, status_bearer_expires_ms FROM public.otr_mcp_managed_consents WHERE id=$1",
    [approval.id],
  )).rows[0];
  assert.equal(Number(unchanged.status_bearer_expires_ms), proof);
  delete unchanged.status_bearer_expires_ms;
  assert.deepEqual(unchanged, approval, "original signed expiry and approval are immutable");
  await db.query("UPDATE auth.sessions SET user_id=$1, oauth_client_id=$2 WHERE id=$3", [actor, client, secondSession]);
  assert.equal(await read(), false, "refreshed evidence cannot promote ambiguous sessions");
  await db.query("DELETE FROM auth.sessions WHERE id=$1", [secondSession]);
  await db.exec("UPDATE public.otr_mcp_managed_consents SET state='REVOKED' WHERE state='SESSION_OPEN'");
  await call([approval.id, actor, client, session, issuer, policy, proof + 1000]);
  assert.equal(await read(), false, "revoked session cannot be restored");
  await db.exec(`UPDATE public.otr_mcp_managed_consents SET state='SESSION_OPEN' WHERE state='REVOKED';
    UPDATE public.otr_mcp_managed_consents SET consent_expires_at=now() WHERE state='APPROVED'`);
  await call([approval.id, actor, client, session, issuer, policy, proof + 1000]);
  assert.equal(await read(), false, "expired consent cannot be restored");
  assert.equal(Number((await db.query(
    "SELECT status_bearer_expires_ms FROM public.otr_mcp_managed_consents WHERE id=$1", [approval.id],
  )).rows[0].status_bearer_expires_ms), proof);
  for (const role of ["anon", "authenticated", "service_role"])
    await assert.rejects(withRole(role, (tx) => tx.query(observe, [
      approval.id, actor, client, session, issuer, policy, proof,
    ])), { code: "42501" });
  const owner = (await db.query(`SELECT pg_get_userbyid(proowner) AS owner, prosecdef
    FROM pg_proc WHERE oid='public.mcp_managed_observe_status_bearer(uuid,uuid,uuid,uuid,text,text,bigint)'::regprocedure`)).rows[0];
  assert.deepEqual(owner, { owner: "postgres", prosecdef: true });
  const rollback = await readFile(
    new URL("./20261210000100_mcp_refreshed_status_bearer.rollback.sql", import.meta.url),
    "utf8",
  );
  await db.exec("GRANT SELECT (status_bearer_expires_ms) ON public.otr_mcp_managed_consents TO authenticated");
  await assert.rejects(db.exec(rollback), /rollback ACL drifted/);
  await db.exec(`ROLLBACK;
    REVOKE SELECT (status_bearer_expires_ms) ON public.otr_mcp_managed_consents FROM authenticated;`);
  await db.exec(rollback);
  assert.deepEqual((await db.query(tableAcl)).rows, originalAcl, "rollback restores exact table-wide grants");
  assert.deepEqual((await db.query(columns)).rows, originalColumns, "rollback removes proof column");
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM pg_attribute
    WHERE attrelid='public.otr_mcp_managed_consents'::regclass
      AND attnum>0 AND NOT attisdropped AND attacl IS NOT NULL`)).rows[0].n, 0);
  assert.equal(await read(), false, "rollback restores the signed-expiry-only Reader");
  const rolledBack = (await db.query(
    "SELECT id, oauth_session, decided_at FROM public.otr_mcp_managed_consents WHERE id=$1",
    [approval.id],
  )).rows[0];
  assert.deepEqual(rolledBack, {
    id: approval.id, oauth_session: approval.oauth_session, decided_at: approval.decided_at,
  });
  console.log(
    "Auth SQL candidate PASS: exact session, ambiguous same-client sessions, foreign account/client/issuer/policy, future grant, privilege boundary, issuer expiry, revocation, signed expiry, monotonic refreshed proof, immutable approval",
  );
} catch (error) {
  console.error(
    JSON.stringify({ code: error?.code, message: error?.message, query: error?.query }),
  );
  process.exitCode = 1;
} finally {
  await db.close();
}
