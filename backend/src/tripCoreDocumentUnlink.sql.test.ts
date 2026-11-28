import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

const modulePath = process.env.OTR_R14_PGLITE_MODULE;
it.skipIf(!modulePath)(
  "existing owning SQL guard permits MANUAL edge retirement and retains IMPORT add-only",
  async () => {
    const { PGlite } = await import(/* @vite-ignore */ modulePath!);
    const db = new PGlite();
    const actor = "00000000-0000-4000-8000-000000000001";
    const foreign = "00000000-0000-4000-8000-000000000002";
    const trip = "00000000-0000-4000-8000-000000000010";
    const item = "00000000-0000-4000-8000-000000000011";
    const otherItem = "00000000-0000-4000-8000-000000000012";
    const document = "00000000-0000-4000-8000-000000000021";
    const otherDocument = "00000000-0000-4000-8000-000000000022";
    const source = await readFile(
      new URL(
        "../../supabase/dev-forward/core-v2/20261113000200_import_normal_admission.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const start = source.indexOf(
      "CREATE OR REPLACE FUNCTION public.trip_core_guard_write()",
    );
    const end = source.indexOf("end $function$;", start) + "end $function$;".length;
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    try {
      // Synthetic prerequisites only. Run the actual checked-in row-guard body.
      await db.exec(`
      CREATE ROLE otr_trip_core_v2_gateway;
      CREATE ROLE otr_trip_core_v2_writer;
      GRANT otr_trip_core_v2_writer TO otr_trip_core_v2_gateway;
      CREATE SCHEMA otr_auth_guest_composite;
      GRANT USAGE ON SCHEMA otr_auth_guest_composite TO PUBLIC;
      CREATE FUNCTION otr_auth_guest_composite.mutation_allowed() RETURNS boolean
      LANGUAGE sql AS 'SELECT true';
      CREATE FUNCTION public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)
      RETURNS boolean LANGUAGE sql AS $$ SELECT $1 = '${actor}'::uuid AND $2 = '${trip}'::uuid $$;
      CREATE FUNCTION public.trip_core_actor_has_trip(uuid,uuid) RETURNS boolean
      LANGUAGE sql AS $$ SELECT $1 = '${actor}'::uuid AND $2 = '${trip}'::uuid $$;
      CREATE FUNCTION public.trip_core_source_review_row_allowed(text,text,jsonb)
      RETURNS boolean LANGUAGE sql AS 'SELECT false';
      CREATE TABLE public.itinerary_events (id uuid, trip_id uuid, owner_account_id uuid, business_contract_version integer);
      CREATE TABLE public.trip_operational_documents (id uuid, trip_id uuid, owner_account_id uuid, custody text, visibility text);
      CREATE TABLE public.trip_item_document_links (trip_id uuid, item_id uuid, document_id uuid, linked_by uuid, active boolean);
      INSERT INTO public.itinerary_events VALUES ('${item}','${trip}','${actor}',2), ('${otherItem}','${trip}','${actor}',2);
      INSERT INTO public.trip_operational_documents VALUES
        ('${document}','${trip}','${actor}','LOCAL_ONLY','PRIVATE'),
        ('${otherDocument}','${trip}','${actor}','LOCAL_ONLY','PRIVATE');
      INSERT INTO public.trip_item_document_links VALUES
        ('${trip}','${item}','${document}','${actor}',true),
        ('${trip}','${otherItem}','${document}','${actor}',true),
        ('${trip}','${item}','${otherDocument}','${actor}',true);
      GRANT SELECT ON public.itinerary_events,public.trip_operational_documents TO otr_trip_core_v2_writer;
      GRANT SELECT,UPDATE,DELETE ON public.trip_item_document_links TO otr_trip_core_v2_writer;
    `);
      await db.exec(source.slice(start, end));
      await db.exec(`
      CREATE TRIGGER owning_link_guard BEFORE INSERT OR UPDATE OR DELETE ON public.trip_item_document_links
      FOR EACH ROW EXECUTE FUNCTION public.trip_core_guard_write();
      SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;
      SET ROLE otr_trip_core_v2_writer;
      SET otr.core.actor = '${actor}';
      SET otr.core.trip = '${trip}';
      SET otr.core.target_item = '${item}';
      SET otr.core.operation = '00000000-0000-4000-8000-000000000030';
      SET otr.core.command = 'RECONCILE_ITEM_DOCUMENTS';
      SET otr.core.admission = 'IMPORT';
    `);
      const unlink = `UPDATE public.trip_item_document_links SET active=false WHERE item_id='${item}' AND document_id='${document}'`;
      await expect(db.exec(unlink)).rejects.toThrow("CORE_IMPORT_ADD_ONLY");
      await db.exec("SET otr.core.admission = 'MANUAL'");
      await expect(db.exec(unlink)).resolves.toBeDefined();
      await expect(
        db.exec(`DELETE FROM public.trip_item_document_links WHERE item_id='${item}'`),
      ).rejects.toThrow("CORE_V2_CAPABILITY_CLOSED");
      await db.exec(`SET otr.core.actor = '${foreign}'`);
      await expect(db.exec(unlink)).rejects.toThrow("CORE_V2_CAPABILITY_CLOSED");
      await db.exec("RESET SESSION AUTHORIZATION");
      const rows = await db.query(
        "SELECT item_id,document_id,active FROM public.trip_item_document_links",
      );
      expect(rows.rows).toEqual(
        expect.arrayContaining([
          { item_id: item, document_id: document, active: false },
          { item_id: item, document_id: otherDocument, active: true },
          { item_id: otherItem, document_id: document, active: true },
        ]),
      );
      expect(rows.rows).toHaveLength(3);
    } finally {
      await db.close();
    }
  },
  30_000,
);
