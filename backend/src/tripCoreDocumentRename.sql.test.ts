import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

const modulePath = process.env.OTR_R13_PGLITE_MODULE;
it.skipIf(!modulePath)(
  "allows only an owner title change with the exact MANUAL receipt and read-state advance",
  async () => {
    const { PGlite } = await import(/* @vite-ignore */ modulePath!);
    const db = new PGlite();
    const actor = "00000000-0000-4000-8000-000000000001";
    const foreign = "00000000-0000-4000-8000-000000000002";
    const trip = "00000000-0000-4000-8000-000000000010";
    const wrongTrip = "00000000-0000-4000-8000-000000000011";
    const doc = "00000000-0000-4000-8000-000000000021";
    const op = "00000000-0000-4000-8000-000000000030";
    const epoch = "00000000-0000-4000-8000-000000000040";
    const parent = await readFile(
      new URL(
        "../../supabase/dev-forward/core-v2/20261113000200_import_normal_admission.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const candidate = await readFile(
      new URL(
        "../../docs/ops/r13-document-management-20261129/document-title.local.sql",
        import.meta.url,
      ),
      "utf8",
    );
    try {
      await db.exec(`
        CREATE ROLE otr_trip_core_v2_gateway;
        CREATE ROLE otr_trip_core_v2_writer;
        GRANT otr_trip_core_v2_writer TO otr_trip_core_v2_gateway;
        CREATE SCHEMA otr_auth_guest_composite;
        GRANT USAGE ON SCHEMA otr_auth_guest_composite TO PUBLIC;
        CREATE FUNCTION otr_auth_guest_composite.mutation_allowed() RETURNS boolean LANGUAGE sql
        AS $$ SELECT current_setting('test.guest_finalized',true) IS DISTINCT FROM '1' $$;
        CREATE FUNCTION public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql
        AS $$ SELECT $1='${actor}'::uuid AND $2='${trip}'::uuid AND $4='CORE'
          AND current_setting('test.revoked',true) IS DISTINCT FROM '1' $$;
        CREATE FUNCTION public.trip_core_actor_has_trip(uuid,uuid) RETURNS boolean LANGUAGE sql
        AS $$ SELECT $1='${actor}'::uuid AND $2='${trip}'::uuid $$;
        CREATE FUNCTION public.trip_core_source_review_row_allowed(text,text,jsonb)
        RETURNS boolean LANGUAGE sql AS 'SELECT false';
        CREATE TABLE public.trip_operational_documents
          (id uuid,trip_id uuid,owner_account_id uuid,title text,hidden_at timestamptz,revision bigint,
           updated_at timestamptz,field_state jsonb,sha256 text,visibility text);
        CREATE TABLE public.trip_item_document_links (document_id uuid, item_id uuid, active boolean);
        CREATE TABLE public.trip_core_command_receipts
          (trip_id uuid,actor_account_id uuid,operation_id uuid UNIQUE,body jsonb,canonical_intent_text text,outcome text);
        CREATE TABLE public.trip_core_read_state
          (trip_id uuid PRIMARY KEY,epoch uuid DEFAULT '${epoch}',revision bigint DEFAULT 1,access_revision bigint DEFAULT 7);
        INSERT INTO public.trip_operational_documents VALUES
          ('${doc}','${trip}','${actor}','Before',NULL,1,now(),'{"unrelated":true}',repeat('a',64),'PRIVATE');
        INSERT INTO public.trip_item_document_links VALUES ('${doc}','${op}',true);
        INSERT INTO public.trip_core_read_state(trip_id) VALUES ('${trip}');
        GRANT SELECT,UPDATE ON public.trip_operational_documents TO otr_trip_core_v2_writer;
        GRANT SELECT ON public.trip_item_document_links TO otr_trip_core_v2_writer;
        GRANT SELECT,INSERT ON public.trip_core_command_receipts TO otr_trip_core_v2_writer;
        GRANT SELECT,INSERT,UPDATE ON public.trip_core_read_state TO otr_trip_core_v2_writer;
      `);
      for (const name of ["trip_core_guard_write", "trip_core_finite_read_state_guard"]) {
        const start = parent.indexOf(`CREATE OR REPLACE FUNCTION public.${name}()`);
        const terminator = "end $function$;";
        const end = parent.indexOf(terminator, start);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        await db.exec(parent.slice(start, end + terminator.length));
      }
      await expect(db.exec(candidate)).rejects.toThrow("R13_DISPOSABLE_FIXTURE_REQUIRED");
      await db.exec("ROLLBACK; SET otr.r13.local_fixture='DISPOSABLE'");
      await db.exec(candidate);
      await db.exec(`
        CREATE TRIGGER document_guard BEFORE UPDATE ON public.trip_operational_documents
          FOR EACH ROW EXECUTE FUNCTION public.trip_core_guard_write();
        CREATE TRIGGER receipt_guard BEFORE INSERT ON public.trip_core_command_receipts
          FOR EACH ROW EXECUTE FUNCTION public.trip_core_guard_write();
        CREATE TRIGGER state_guard BEFORE INSERT OR UPDATE ON public.trip_core_read_state
          FOR EACH ROW EXECUTE FUNCTION public.trip_core_finite_read_state_guard();
        SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;
        SET ROLE otr_trip_core_v2_writer;
        SET otr.core.actor='${actor}';
        SET otr.core.trip='${trip}';
        SET otr.core.operation='${op}';
        SET otr.core.command='SET_ITEM_TEXT';
        SET otr.core.admission='MANUAL';
        SET otr.core.document_title_target='${doc}';
      `);
      const patch = `title='Hotel',revision=2,updated_at=now(),field_state=field_state||
        '{"trip_operational_documents.title":{"state":"KNOWN","origin":"MANUAL","protected":true,"changed_revision":2,"evidence_ref":null}}'`;
      const update = (extra = "") =>
        db.exec(
          `UPDATE public.trip_operational_documents SET ${patch}${extra} WHERE id='${doc}'`,
        );
      for (const [setting, invalid, valid] of [
        ["otr.core.actor", foreign, actor],
        ["otr.core.trip", wrongTrip, trip],
        ["otr.core.document_title_target", wrongTrip, doc],
        ["otr.core.admission", "IMPORT", "MANUAL"],
        ["test.revoked", "1", "0"],
      ]) {
        await db.exec(`SET ${setting}='${invalid}'`);
        await expect(update()).rejects.toThrow("CORE_V2_CAPABILITY_CLOSED");
        await db.exec(`SET ${setting}='${valid}'`);
      }
      await expect(update(",sha256=repeat('b',64)")).rejects.toThrow(
        "CORE_V2_CAPABILITY_CLOSED",
      );
      await expect(update(",visibility='GROUP'")).rejects.toThrow(
        "CORE_V2_CAPABILITY_CLOSED",
      );
      await db.exec("SET test.guest_finalized='1'");
      await expect(update()).rejects.toThrow("AUTH_ADOPTION_MUTATION_ALREADY_FINALIZED");
      await db.exec("SET test.guest_finalized='0'");
      const advance = `INSERT INTO public.trip_core_read_state(trip_id) VALUES('${trip}')
        ON CONFLICT(trip_id) DO UPDATE SET revision=trip_core_read_state.revision+1`;
      await expect(db.exec(advance)).rejects.toThrow("CORE_V2_CAPABILITY_CLOSED");
      const receipt = `INSERT INTO public.trip_core_command_receipts VALUES
          ('${trip}','${actor}','${op}','{"command":"SET_ITEM_TEXT"}',
           '{"target":{"kind":"DOCUMENT","id":"${doc}"}}','APPLIED')`;
      await expect(db.exec(receipt.replace(op, wrongTrip))).rejects.toThrow(
        "CORE_V2_CAPABILITY_CLOSED",
      );
      await db.exec("BEGIN");
      await update();
      await expect(db.exec(receipt.replace(op, wrongTrip))).rejects.toThrow(
        "CORE_V2_CAPABILITY_CLOSED",
      );
      await db.exec("ROLLBACK");
      expect(
        (
          await db.query(
            "SELECT title,revision::int FROM public.trip_operational_documents",
          )
        ).rows,
      ).toEqual([{ title: "Before", revision: 1 }]);
      await db.exec("BEGIN");
      await update();
      await db.exec(receipt);
      await expect(db.exec(advance)).resolves.toBeDefined();
      await db.exec("COMMIT; RESET ROLE; RESET SESSION AUTHORIZATION");
      await db.exec("BEGIN READ ONLY");
      expect(
        (
          await db.query(
            "SELECT id,title,revision::int,sha256,visibility FROM public.trip_operational_documents",
          )
        ).rows,
      ).toEqual([
        {
          id: doc,
          title: "Hotel",
          revision: 2,
          sha256: "a".repeat(64),
          visibility: "PRIVATE",
        },
      ]);
      expect(
        (
          await db.query(
            "SELECT revision::int,access_revision::int FROM public.trip_core_read_state",
          )
        ).rows,
      ).toEqual([{ revision: 2, access_revision: 7 }]);
      expect(
        (
          await db.query(
            "SELECT operation_id,outcome FROM public.trip_core_command_receipts",
          )
        ).rows,
      ).toEqual([{ operation_id: op, outcome: "APPLIED" }]);
      expect(
        (await db.query("SELECT document_id,active FROM public.trip_item_document_links"))
          .rows,
      ).toEqual([{ document_id: doc, active: true }]);
      await db.exec("COMMIT");
    } finally {
      await db.close();
    }
  },
  30_000,
);
