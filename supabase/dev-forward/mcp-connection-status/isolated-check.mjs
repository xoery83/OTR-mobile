import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
assert(process.argv[2], "Pass the isolated PGlite module path");
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
try {
  await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE ROLE otr_trip_core_v2_gateway;
 CREATE SCHEMA auth;
 CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL, oauth_client_id uuid, not_after timestamptz);
 CREATE TABLE public.otr_mcp_managed_consents (
   state text, session_key text, oauth_session jsonb, policy jsonb,
   decided_at timestamptz, consent_expires_at timestamptz
 );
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
    "INSERT INTO public.otr_mcp_managed_consents VALUES ('APPROVED',NULL,$1,$2,now(),now()+interval '5 min')",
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
  console.log(
    "Auth SQL candidate PASS: exact session, ambiguous same-client sessions, foreign account/client/issuer/policy, future grant, privilege boundary, issuer expiry, revocation, signed expiry",
  );
} catch (error) {
  console.error(
    JSON.stringify({ code: error?.code, message: error?.message, query: error?.query }),
  );
  process.exitCode = 1;
} finally {
  await db.close();
}
