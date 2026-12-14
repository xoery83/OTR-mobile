// Offline only. Render the exact reviewed Sydney state transition in either direction.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const preimage = JSON.parse(read("./sydney-public-beta-state-preimage.json"));
const schema = "mcp_oauth_state";
const legacy = "otr_mcp_oauth_state";
const legacyRuntime = "otr_candidate_oauth_runtime";
const runtime = "otr_public_beta_oauth_runtime";
const publicIssuer = "https://mcp-auth.xoery.art";
const publicResource = "https://mcp.xoery.art/mcp";
const legacyIssuer = "https://mcp-issuer-dev.xoery.art";
const legacyResource = "https://api-dev.xoery.art/mcp";
const publicPolicy = "sydney_public_beta_state";
const legacyPolicy = "sydney_dev_exclude_public_state";
const tables = ["artifacts", "connection_revocations", "grant_bindings", "grant_observations"];
const qualified = tables.map((table) => `${schema}.${table}`);
const sql = (value) => value == null ? "NULL" : "'" + String(value).replaceAll("'", "''") + "'";
const join = (values) => values.map(sql).join(",");
const tableList = join(tables);
const functionSources = [
  ["mcp_issuer_connection_snapshot", "../../backend/src/mcpIssuer/connectionObservationAuthority.sql"],
  ["mcp_issuer_identity_is_current", "../../backend/src/mcpIssuer/identityAuthority.sql"],
  ["mcp_revoke_connection", "../../supabase/migrations/20261212000200_mcp_connection_revocation.sql"],
];

function replaceOnce(value, anchor, replacement) {
  if (value.split(anchor).length !== 2) throw Error("Sydney state function anchor drift");
  return value.replace(anchor, () => replacement);
}

const routines = functionSources.map(([name, path]) => {
  const source = read(path);
  const marker = "CREATE FUNCTION " + schema + "." + name + "(";
  const start = source.indexOf(marker);
  const bodyStart = source.indexOf("$function$", start);
  const bodyEnd = source.indexOf("$function$", bodyStart + "$function$".length);
  const expected = preimage.functions.find((routine) => routine.signature.startsWith(`${schema}.${name}(`));
  if (start < 0 || bodyStart < 0 || bodyEnd < 0 || !expected) throw Error("Missing Sydney state function");
  const header = source.slice(start, bodyStart).replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION");
  let before = source.slice(bodyStart + "$function$".length, bodyEnd);
  let after;
  if (name === "mcp_revoke_connection") {
    const legacyCheck = `p_issuer IS DISTINCT FROM ${sql(legacyIssuer)} OR p_resource IS DISTINCT FROM ${sql(legacyResource)}`;
    before = replaceOnce(before, "BEGIN\n  -- Same tuple", `BEGIN
  IF ${legacyCheck} THEN
    RAISE EXCEPTION 'MCP_SHARED_DEV_TARGET_MISMATCH' USING ERRCODE='42501';
  END IF;
  -- Same tuple`);
    after = replaceOnce(before, legacyCheck,
      `(CASE WHEN session_user = ${sql(runtime)}
      THEN p_issuer IS DISTINCT FROM ${sql(publicIssuer)} OR p_resource IS DISTINCT FROM ${sql(publicResource)}
      ELSE ${legacyCheck} END)`);
  } else if (name === "mcp_issuer_connection_snapshot") {
    const binding = "    WHERE b.issuer = p_issuer AND b.resource = p_resource";
    after = replaceOnce(before, binding,
      `    WHERE CASE WHEN session_user = ${sql(runtime)}
        THEN p_issuer = ${sql(publicIssuer)} AND p_resource = ${sql(publicResource)}
        ELSE p_issuer IS DISTINCT FROM ${sql(publicIssuer)} END
      AND b.issuer = p_issuer AND b.resource = p_resource`);
  } else {
    after = before;
  }
  if (hash(before) !== expected.sha) throw Error("Sydney state preimage drift: " + name);
  const readiness = read("../../backend/src/mcpIssuer/deploymentPorts.ts");
  if (!readiness.includes(hash(after))) throw Error("Sydney state readiness fingerprint drift: " + name);
  return { ...expected, header, before, after };
});

const check = (condition, error) => `DO $check$ BEGIN
  IF (${condition}) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION '${error}'; END IF;
END $check$;`;
const header = `BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL row_security = off;
SET LOCAL createrole_self_grant = '';
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';
${check(`session_user = current_user AND current_user = 'postgres' AND current_database() = 'postgres'
  AND current_setting('server_version_num')::int / 10000 = 17 AND NOT pg_is_in_recovery()
  AND EXISTS (SELECT FROM pg_roles WHERE rolname = current_user AND rolcreaterole AND NOT rolsuper)
  AND current_setting('otr.mcp_candidate.install_scope', true) = 'SYDNEY_PUBLIC_BETA_STATE'
  AND pg_try_advisory_xact_lock(hashtextextended('otr.mcp.shared-dev.install', 0))`, "MCP_SYDNEY_STATE_TARGET")}
LOCK TABLE public.otr_mcp_managed_consents, ${qualified.join(", ")} IN ACCESS EXCLUSIVE MODE NOWAIT;
${check([...qualified.map((table) => `NOT EXISTS (SELECT FROM ${table} WHERE issuer = ${sql(publicIssuer)})`),
    `NOT EXISTS (SELECT FROM public.otr_mcp_managed_consents WHERE oauth_session->>'issuer' = ${sql(publicIssuer)})`
  ].join("\n  AND "), "MCP_SYDNEY_STATE_PREUSE_ONLY")}`;

const acl = (expression, installed) => installed
  ? `'{' || coalesce((SELECT string_agg(a::text, ',' ORDER BY i)
    FROM unnest(${expression}) WITH ORDINALITY AS entries(a,i) WHERE split_part(a::text,'=',1) <> ${sql(runtime)}), '') || '}'`
  : expression + "::text";

const runtimeAcl = (expression) => `(SELECT string_agg(entry::text, ',' ORDER BY i)
  FROM unnest(${expression}) WITH ORDINALITY AS entries(entry,i)
  WHERE split_part(entry::text,'=',1) = ${sql(runtime)})`;
const addedAcl = (flags) => `${runtime}=${flags}/postgres`;

function baseline(installed) {
  const policy = preimage.policies.map((p) => `(${join([p.table, p.policy, p.command, p.using, p.check])})`).join(",\n       ");
  const roles = preimage.roleEdges.map(([target, member, grantor, admin, inherit, set]) =>
    `(${join([target, member, grantor])},${admin},${inherit},${set})`).join(",\n       ");
  const roleFlags = preimage.roleFlags.map(([name, ...flags]) => `(${sql(name)},${flags.join(",")})`).join(",\n       ");
  return [
    check(`EXISTS (SELECT FROM pg_namespace WHERE nspname = ${sql(schema)}
      AND ${acl("nspacl", installed)} = ${sql(preimage.stateSchemaAcl)}
      ${installed ? `AND ${runtimeAcl("nspacl")} = ${sql(addedAcl("U"))}` : ""})`, "MCP_SYDNEY_STATE_SCHEMA_DRIFT"),
    check(`NOT EXISTS (SELECT FROM (VALUES ${roleFlags}) AS expected(name, super, inherits, create_role, create_db, login, replication, bypass)
      LEFT JOIN pg_roles r ON r.rolname = expected.name
      WHERE r.oid IS NULL OR (r.rolsuper,r.rolinherit,r.rolcreaterole,r.rolcreatedb,r.rolcanlogin,r.rolreplication,r.rolbypassrls)
        IS DISTINCT FROM (expected.super,expected.inherits,expected.create_role,expected.create_db,expected.login,expected.replication,expected.bypass))`,
      "MCP_SYDNEY_STATE_ROLE_FLAGS"),
    ...preimage.tables.map((t) => check(`EXISTS (SELECT FROM pg_class c WHERE c.oid = ${sql(schema + "." + t.name)}::regclass
      AND c.relowner = 'postgres'::regrole AND c.relrowsecurity AND NOT c.relforcerowsecurity
      AND ${acl("c.relacl", installed)} = ${sql(t.acl)}
      ${installed ? `AND ${runtimeAcl("c.relacl")} = ${sql(addedAcl(t.acl.match(/otr_mcp_oauth_state=(\w+)\/postgres/)[1]))}
      AND (SELECT jsonb_agg(jsonb_build_array(a.attname,${runtimeAcl("a.attacl")}) ORDER BY a.attnum)
        FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
          AND ${runtimeAcl("a.attacl")} IS NOT NULL)
        IS NOT DISTINCT FROM ${sql(t.columnAcls && JSON.stringify(t.columnAcls.map(([column, grant]) =>
          [column, grant.slice(1, -1).replace(legacy, runtime)])))}::jsonb` : ""}
      AND (SELECT jsonb_agg(jsonb_build_array(a.attname, ${acl("a.attacl", installed)}) ORDER BY a.attnum)
        FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
          AND a.attacl IS NOT NULL ${installed ? `AND ${acl("a.attacl", true)} <> '{}'` : ""})
        IS NOT DISTINCT FROM ${sql(t.columnAcls && JSON.stringify(t.columnAcls))}::jsonb)`, "MCP_SYDNEY_STATE_TABLE_DRIFT")),
    check(`(SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      WHERE c.relnamespace = ${sql(schema)}::regnamespace AND c.relname IN (${tableList})
        ${installed ? `AND p.polname NOT IN (${join([publicPolicy, legacyPolicy])})` : ""}) = ${preimage.policies.length}
      AND NOT EXISTS (SELECT FROM (VALUES ${policy}) AS expected(table_name, name, command, filter, write_filter)
        WHERE NOT EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = to_regclass(${sql(schema + ".")} || expected.table_name)
          AND p.polname = expected.name AND p.polcmd::text = expected.command AND p.polpermissive
          AND p.polroles = ARRAY[${sql(legacy)}::regrole::oid]
          AND pg_get_expr(p.polqual,p.polrelid) IS NOT DISTINCT FROM expected.filter
          AND pg_get_expr(p.polwithcheck,p.polrelid) IS NOT DISTINCT FROM expected.write_filter))`, "MCP_SYDNEY_STATE_POLICY_DRIFT"),
    check(`(SELECT count(*) FROM pg_auth_members m WHERE
      m.roleid IN (${sql(legacy)}::regrole,${sql(legacyRuntime)}::regrole)
      OR m.member IN (${sql(legacy)}::regrole,${sql(legacyRuntime)}::regrole)) = ${preimage.roleEdges.length}
      AND NOT EXISTS (SELECT FROM (VALUES ${roles}) AS expected(target, member, grantor, admin, inherits, can_set)
        WHERE NOT EXISTS (SELECT FROM pg_auth_members m
          WHERE m.roleid = to_regrole(expected.target) AND m.member = to_regrole(expected.member)
            AND m.grantor = to_regrole(expected.grantor) AND m.admin_option = expected.admin
            AND m.inherit_option = expected.inherits AND m.set_option = expected.can_set))`, "MCP_SYDNEY_STATE_ROLE_DRIFT"),
    ...routines.map((f) => check(`EXISTS (SELECT FROM pg_proc p WHERE p.oid = to_regprocedure(${sql(f.signature)})
      AND p.proowner = 'postgres'::regrole AND p.prosecdef AND p.provolatile::text = ${sql(f.volatility)}
      AND p.proconfig = ARRAY['search_path=pg_catalog']::text[]
      AND (SELECT l.lanname FROM pg_language l WHERE l.oid = p.prolang) = ${sql(f.language)}
      AND p.proisstrict = ${f.strict} AND p.proparallel::text = ${sql(f.parallel)} AND p.proleakproof = ${f.leakproof}
      AND p.procost = ${f.cost} AND p.prorows = ${f.rows} AND p.proretset = ${f.returnsSet}
      AND p.prokind::text = ${sql(f.kind)} AND p.prosupport::oid = ${f.support} AND p.pronargdefaults = ${f.defaultCount}
      AND p.proargnames = ARRAY[${join(f.argumentNames)}]::text[] AND pg_get_function_result(p.oid) = ${sql(f.returnType)}
      AND ${acl("p.proacl", installed)} = ${sql(f.acl)}
      ${installed ? `AND ${runtimeAcl("p.proacl")} = ${sql(addedAcl("X"))}` : ""}
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') = ${sql(hash(installed ? f.after : f.before))})`, "MCP_SYDNEY_STATE_FUNCTION_DRIFT")),
  ];
}

const scope = (table) => `issuer = ${sql(publicIssuer)}` +
  (table === "grant_bindings" || table === "connection_revocations" ? ` AND resource = ${sql(publicResource)}` : "");
const policy = tables.flatMap((table) => [
  `CREATE POLICY ${publicPolicy} ON ${schema}.${table} FOR ALL TO ${runtime}
    USING (${scope(table)}) WITH CHECK (${scope(table)});`,
  `CREATE POLICY ${legacyPolicy} ON ${schema}.${table} AS RESTRICTIVE FOR ALL TO ${legacy}
    USING (issuer <> ${sql(publicIssuer)}) WITH CHECK (issuer <> ${sql(publicIssuer)});`,
]);

const installedPolicies = tables.flatMap((table) => {
  const resourceBound = table === "grant_bindings" || table === "connection_revocations";
  const issuer = `(issuer = ${sql(publicIssuer)}::text)`;
  const publicPredicate = resourceBound ? `(${issuer} AND (resource = ${sql(publicResource)}::text))` : issuer;
  const policies = [
    [publicPolicy, runtime, true, publicPredicate],
    [legacyPolicy, legacy, false, `(issuer <> ${sql(publicIssuer)}::text)`],
  ];
  return policies.map(([name, role, permissive, predicate]) => check(`EXISTS (SELECT FROM pg_policy p
    WHERE p.polrelid = ${sql(schema + "." + table)}::regclass AND p.polname = ${sql(name)}
      AND p.polpermissive = ${permissive} AND p.polcmd = '*' AND p.polroles = ARRAY[${sql(role)}::regrole::oid]
      AND pg_get_expr(p.polqual,p.polrelid) = ${sql(predicate)}
      AND pg_get_expr(p.polwithcheck,p.polrelid) = ${sql(predicate)})`, "MCP_SYDNEY_STATE_INSTALLED_POLICY_DRIFT"));
});

const grants = `GRANT USAGE ON SCHEMA ${schema} TO ${runtime};
GRANT SELECT, DELETE ON ${schema}.artifacts TO ${runtime};
GRANT INSERT (issuer,model,lookup_key,grant_key,uid_key,user_code_key,key_id,ciphertext,expires_at),
      UPDATE (uid_key,user_code_key,key_id,ciphertext,expires_at,issued_at,revoked_at,consumed_at)
      ON ${schema}.artifacts TO ${runtime};
GRANT SELECT, INSERT ON ${schema}.grant_bindings, ${schema}.grant_observations TO ${runtime};
GRANT UPDATE (access_key,usable_until) ON ${schema}.grant_observations TO ${runtime};
GRANT SELECT ON ${schema}.connection_revocations TO ${runtime};
GRANT EXECUTE ON FUNCTION ${routines.map((routine) => routine.signature).join(", ")} TO ${runtime};`;
const revoke = grants.replaceAll("GRANT ", "REVOKE ").replaceAll(` TO ${runtime};`, ` FROM ${runtime};`);
const bodies = (installed) => routines.filter((f) => f.before !== f.after).map(
  (f) => `${f.header}$function$${installed ? f.after : f.before}$function$;`,
);
const missingRole = check(`to_regrole(${sql(runtime)}) IS NULL`, "MCP_SYDNEY_STATE_ROLE_ALREADY_EXISTS");
const unusedRole = check(`EXISTS (SELECT FROM pg_roles r WHERE r.oid = to_regrole(${sql(runtime)})
  AND NOT (r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
  AND NOT EXISTS (SELECT FROM pg_stat_activity WHERE usesysid = r.oid)
  AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.member = r.oid
    OR (m.roleid = r.oid AND NOT (m.member = 'postgres'::regrole AND m.grantor = 'supabase_admin'::regrole
      AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option)))
  AND (SELECT count(*) FROM pg_auth_members WHERE roleid = r.oid) = 1)`, "MCP_SYDNEY_STATE_ROLE_ACTIVE");
const noAmbientGrants = check(`NOT EXISTS (
    SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
    WHERE n.nspname IN ('public', ${sql(schema)}) AND p.prosecdef
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) AND NOT EXISTS (
    SELECT FROM pg_class c LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relnamespace = ${sql(schema)}::regnamespace
      AND (EXISTS (SELECT FROM aclexplode(c.relacl) WHERE grantee = 0)
        OR EXISTS (SELECT FROM aclexplode(a.attacl) WHERE grantee = 0))
  )`, "MCP_SYDNEY_STATE_AMBIENT_GRANTS");
const modes = {
  install: [header, missingRole, noAmbientGrants, ...baseline(false),
    `CREATE ROLE ${runtime} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;`,
    ...policy, grants, ...bodies(true), unusedRole, ...baseline(true), ...installedPolicies, "COMMIT;"],
  uninstall: [header, unusedRole, ...baseline(true), ...installedPolicies, ...tables.flatMap((table) =>
    [publicPolicy, legacyPolicy].map((name) => `DROP POLICY ${name} ON ${schema}.${table};`)),
    ...bodies(false), revoke, `DROP ROLE ${runtime};`, missingRole, ...baseline(false), "COMMIT;"],
};
const mode = process.argv[2];
if (!Object.hasOwn(modes, mode)) throw Error("Choose install or uninstall.");
console.log(modes[mode].join("\n"));
