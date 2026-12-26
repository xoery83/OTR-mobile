"""Render review artifacts offline. No database connection or deployment."""
from pathlib import Path
import hashlib
import sys

# PostgreSQL 17 pg_get_functiondef from the 26 Dec catalog read and local rehearsal.
fingerprints = {
    "trip_core_finite_read_state_guard": (
        "c819a86376019c7d51a68e51994bb4313dd22b1e2954fec505e86378a717a8e3",
        "877af7f8b479fe345e0fe5837cb7cfe7539d3defd20d1f0eff13852b665f160d"),
    "trip_core_guard_write": (
        "0ab9185e7a4fa753d2816c90f2edf5219db049a1a18b16247e9ba06df923a5b9",
        "ba0921bcacb6d7dc4cdcb28751f47236fe26c23f2a7dda65b3994e1007141ca9"),
    "trip_document_bind_private_custody": (
        "11c1450a94d0be7b2078cd114cb272c7dc17088ac58ac362c64d40e96d54a3d7",
        "f9bbc58414c618151786c813641b6d57cc8463b219ca64c1c5db3a7e2b4dfcbc"),
    "trip_document_private_custody_guard": (
        "3ea5c99f3abb2f04a6bf52e44985e0f56af754be91d3750c95cc21ddf07f908c",
        "66adc1aa11b01edb2a162477363bb9858448fa9d498c17730d5d2ce40f9fb4f7"),
}


def guard(index):
    print("do $verify$ begin")
    for routine, hashes in fingerprints.items():
        print(f"""if encode(sha256(convert_to(pg_get_functiondef('public.{routine}()'::regprocedure),'UTF8')),'hex')
 is distinct from '{hashes[index]}' then raise exception 'ATTACHMENT_DRIFT_{routine}';end if;""")
    print("end $verify$;")


def forward(managed):
    root = Path(__file__).resolve().parents[2] / "backend/sql"
    parts = ["storage", "core"]
    if managed:
        parts.append("mcp")
    for part in parts:
        script = (root / f"attachment_{part}_v21_candidate.sql").read_text()
        if script.count("\nbegin;") != 1 or script.count("\ncommit;") != 1:
            raise ValueError("TRANSACTION_DRIFT")
        print(script.split("\nbegin;", 1)[1].split("\ncommit;", 1)[0])


def inverse(folder, managed):
    # Keep the original DDL outside git. Refuse drift and any durable history.
    bodies = []
    for routine, hashes in fingerprints.items():
        raw = (folder / f"{routine}.sql").read_bytes()
        if hashlib.sha256(raw).hexdigest() != hashes[0]:
            raise ValueError("UNVERIFIED_PREIMAGE")
        bodies.append(raw.decode() + ";")
    print("""lock table otr_attachment.stores,otr_attachment.placements,otr_attachment.objects,
 otr_attachment.copies,otr_attachment.inbox in access exclusive mode;
do $empty$ begin
 if exists(select from otr_attachment.objects) or exists(select from otr_attachment.inbox)
 or exists(select from otr_attachment.placements) or exists(select from otr_attachment.copies)
 or exists(select from otr_attachment.stores)
 or exists(select from public.trip_operational_document_custody where custody='AUTHORIZED_COPY')
 then raise exception 'ATTACHMENT_HISTORY_PRESENT';end if;
end $empty$;""")
    if managed:
        print("""lock table otr_attachment.file_admissions,otr_attachment.file_decisions in access exclusive mode;
do $empty$ begin
 if exists(select from otr_attachment.file_admissions) or exists(select from otr_attachment.file_decisions)
 then raise exception 'ATTACHMENT_CONSENT_HISTORY_PRESENT';end if;
end $empty$;
drop table otr_attachment.file_admissions,otr_attachment.file_decisions;""")
    print("\n".join(bodies))
    print("""drop policy attachment_visible_document on public.trip_booking_document_links;
drop policy attachment_visible_document on public.trip_entitlement_document_links;
drop policy attachment_visible_document on public.trip_document_visibility_people;
drop policy attachment_visible_document on public.trip_item_document_links;
drop policy attachment_backend_only on public.trip_operational_documents;
alter table public.trip_operational_document_custody
 alter column source_representation_id set not null,
 drop constraint custody_source_v21, drop constraint custody_size_v21,
 add constraint trip_operational_document_custody_byte_size_check check(byte_size between 1 and 10485760);
drop table otr_attachment.inbox,otr_attachment.copies,otr_attachment.objects,otr_attachment.placements,otr_attachment.stores;
drop function otr_attachment.guard_object(),otr_attachment.guard_inbox();
drop schema otr_attachment;""")


if __name__ == "__main__":
    managed = sys.argv[1:2] in (["forward-managed"], ["inverse-managed"])
    rollback = len(sys.argv) == 3 and sys.argv[1] in ("inverse", "inverse-managed")
    if not rollback and sys.argv[1:] not in (["forward"], ["forward-managed"]):
        sys.exit("usage: package-sql.py forward[-managed] | inverse[-managed] PRIVATE_PREIMAGE_DIRECTORY")
    print("begin; set local lock_timeout='5s'; set local statement_timeout='15s';")
    guard(int(rollback))
    if rollback:
        inverse(Path(sys.argv[2]), managed)
    else:
        forward(managed)
    guard(int(not rollback))
    print("commit;")
