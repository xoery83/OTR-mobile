import { readFile } from "node:fs/promises";
import { createOrganizerPgFixture, definition } from "./tripOrganizerPg";
import { createTripMemberClaimPgPort } from "../tripMemberClaimPg";
import { createClaimResolutionPgStorage } from "../tripClaimResolutionPg";
import type { CorePgConnection } from "../tripCoreV2PgStorage";
const file = (path: string) => readFile(new URL(`../../../${path}`, import.meta.url), "utf8");
export async function createClaimMembershipPgFixture(modulePath: string, parentPath: string) {
 const f = await createOrganizerPgFixture(modulePath, parentPath);
 const { db, admin, gateway, trip } = f;
 try {
 const [baseline, admission, delta] = await Promise.all([
  file("docs/ops/auth-c04-20261103/pg-candidate/MEMBER_CLAIM_CANDIDATE.sql"),
  file("docs/ops/auth-c04-20261103/link-read-state-context/INSTALL_CANDIDATE.sql"),
  file("docs/ops/auth-task04-organizer-20261129/organizer-auth.local.sql"),
 ]);
 await admin();
 await db.exec(`ALTER TABLE public.journey_members ALTER COLUMN linked_at DROP DEFAULT;
  ALTER TABLE public.journey_members ADD COLUMN updated_at timestamptz,ADD COLUMN created_at timestamptz DEFAULT now();
  ALTER TABLE public.trips ADD COLUMN name text DEFAULT 'Synthetic Trip';
  CREATE TABLE public.journey_invites(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),trip_id uuid,token text,
   created_by uuid,expires_at timestamptz,max_uses integer,used_count integer,is_active boolean);`);
 for (const name of ["trip_directed_invite_targets", "trip_member_claim_receipts"]) {
  const table = baseline.match(new RegExp(`CREATE TABLE public.${name} \\([\\s\\S]*?\\n\\);`))?.[0];
  if (!table) throw Error("BASELINE_TABLE_REQUIRED");
  await db.exec(table);
 }
 await db.exec(`ALTER TABLE public.trip_directed_invite_targets ADD COLUMN claim_transaction_id xid8,
  ADD COLUMN claim_backend_pid integer,ADD COLUMN claim_operation_id uuid;`);
 await db.exec(definition(admission,"trip_member_claim_transaction"));
 await db.exec(definition(admission,"trip_member_claim_read_state_allowed"));
 await db.exec(definition(baseline,"trip_member_claim_receipt_immutable"));
 await db.exec(`CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.trip_member_claim_receipts
  FOR EACH ROW EXECUTE FUNCTION public.trip_member_claim_receipt_immutable();
  REVOKE ALL ON FUNCTION public.trip_member_claim_read_state_allowed(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.trip_member_claim_transaction(text,jsonb) TO otr_trip_core_v2_gateway;`);
 let lastSqlError: unknown;
 const connection: CorePgConnection = { async withLease(work) {
  await gateway();
  return work({ retire() {}, query: async (sql,params) => {
   // pg supports simple-query multi-SET; PGlite's prepared query API does not.
   if (!params?.length && /^(?:BEGIN; )?SET LOCAL[\s\S]*;/.test(sql)) { await db.exec(sql); return { rows: [] }; }
   try { return await db.query<Record<string,unknown>>(sql,params ? [...params] : []); }
   catch (error) { lastSqlError = error; throw error; }
  } });
 } };
 const port = () => createTripMemberClaimPgPort(connection,{ inviteExpiresAt:new Date(Date.now()+600000).toISOString() });
 const resolver = (actorAccountId:string,tripId=trip) => createClaimResolutionPgStorage(connection)
  .atomic({ actorAccountId,tripId },tx=>tx.resolver());
 const applyAuthRoles = async () => { await admin(); await db.exec("SET otr.auth.organizer_fixture='DISPOSABLE'"); await db.exec(delta); };
 return { ...f,connection,port,resolver,delta,applyAuthRoles, sqlError: () => lastSqlError };
 } catch (error) { await db.close(); throw error; }
}
