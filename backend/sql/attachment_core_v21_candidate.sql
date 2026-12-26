-- Install after attachment_storage_v21_candidate and Core V3 LOCAL_ONLY.
-- No capability is added to generic Core or managed MCP command admission.
begin;
set local lock_timeout='5s';
set local search_path=pg_catalog;

alter table public.trip_operational_document_custody
 alter column source_representation_id drop not null,
 drop constraint trip_operational_document_custody_byte_size_check,
 add constraint custody_size_v21 check(byte_size between 1 and
   case when custody='PRIVATE_SOURCE_REFERENCE' then 10485760 when media_type='text/plain' then 1048576 when custody='AUTHORIZED_COPY' then 12582912 else 10485760 end),
 add constraint custody_source_v21 check ((custody='PRIVATE_SOURCE_REFERENCE')=(source_representation_id is not null));

-- Refuse ambiguous or drifted trigger bodies. Preserve the existing Source path.
create function pg_temp.attachment_edit(target regprocedure,needle text,replacement text)
returns void language plpgsql as $$
declare body text;definition text;
begin
 select prosrc,pg_get_functiondef(oid) into strict body,definition from pg_proc where oid=target;
 if length(body)-length(replace(body,needle,''))<>length(needle)
 then raise exception 'ATTACHMENT_PREIMAGE_DRIFT %',target;end if;
 execute replace(definition,body,replace(body,needle,replacement));
end $$;

do $patch$
declare anchor text;
begin
 anchor:=$old$if new.custody<>'PRIVATE_SOURCE_REFERENCE' then raise exception 'COPY_GRANT_UNAVAILABLE' using errcode='42501'; end if;$old$;
 perform pg_temp.attachment_edit('public.trip_document_private_custody_guard()',anchor,$new$
 if new.custody='AUTHORIZED_COPY' then
  if current_setting('otr.core.command',true) is distinct from 'BIND_DOCUMENT_V21'
   or new.source_representation_id is not null or new.explicit_copy_grant_receipt_id is distinct from new.id
   or new.storage_object_key is distinct from 'attachment:'||new.id::text
   or not (tg_op='INSERT' and new.state='VERIFIED' or tg_op='UPDATE' and new.state='BOUND')
  then raise exception 'COPY_PROOF_REQUIRED' using errcode='42501';end if;
  return new;
 end if;
 $new$||anchor);
 anchor:=$old$if tg_op='UPDATE' and (new.id,new.trip_id,new.owner_account_id,new.media_type,new.byte_size,new.sha256,new.custody,new.source_representation_id,new.storage_object_key,new.content_version,new.custody_receipt_id)$old$;
 perform pg_temp.attachment_edit('public.trip_document_bind_private_custody()',anchor,$new$
 if new.custody='AUTHORIZED_COPY' and current_setting('otr.core.command',true)='BIND_DOCUMENT_V21' then
  if new.visibility<>'PRIVATE' or new.hidden_at is not null or new.source_representation_id is not null
   or new.storage_object_key is distinct from 'attachment:'||new.custody_receipt_id::text
   or new.ticket_face_index is not null or new.qr_region is not null
   or tg_op='INSERT' and (new.revision<>1 or new.content_version<>1)
   or tg_op='UPDATE' and (old.custody<>'LOCAL_ONLY' or old.visibility<>'PRIVATE' or old.hidden_at is not null
      or new.revision<>old.revision+1 or to_jsonb(old)-array['revision','updated_at','custody','custody_receipt_id','storage_object_key']
         <>to_jsonb(new)-array['revision','updated_at','custody','custody_receipt_id','storage_object_key'])
  then raise exception 'INVALID_COPY_TRANSITION' using errcode='42501';end if;
  update public.trip_operational_document_custody set state='BOUND',bound_at=clock_timestamp()
  where id=new.custody_receipt_id and trip_id=new.trip_id and document_id=new.id and actor_account_id=new.owner_account_id
    and custody='AUTHORIZED_COPY' and state='VERIFIED' and sha256=new.sha256 and byte_size=new.byte_size
    and media_type=new.media_type and storage_object_key=new.storage_object_key;
  if not found then raise exception 'COPY_PROOF_REQUIRED' using errcode='42501';end if;
  return new;
 end if;
 $new$||anchor);
 anchor:=$old$ if session_user='otr_trip_core_v2_gateway' or current_user='otr_trip_core_v2_writer' then
  actor:=nullif(current_setting('otr.core.actor',true),'')::uuid;trip:=(coalesce(new_json,old_json)->>'trip_id')::uuid;$old$;
 perform pg_temp.attachment_edit('public.trip_core_guard_write()',anchor,anchor||$new$
 if current_setting('otr.core.command',true)='BIND_DOCUMENT_V21' then
  if session_user<>'otr_trip_core_v2_gateway' or current_user<>'otr_trip_core_v2_writer'
   or tg_op='DELETE' or current_setting('otr.core.admission',true) is distinct from 'MANUAL'
   or trip::text is distinct from current_setting('otr.core.trip',true)
   or not coalesce(public.trip_sustained_dev_scope_allowed(actor,trip,null,'CORE'),false)
   or not coalesce(public.trip_core_actor_has_trip(actor,trip),false)
   or not exists(select 1 from otr_attachment.objects o
    where o.actor=nullif(current_setting('otr.core.actor',true),'')::uuid and o.owner_id=o.actor and o.trip_id=trip and o.state='BOUND' and o.domain='DOCUMENT'
     and o.resource_id::text=current_setting('otr.core.target_item',true)
     and o.operation_id::text=current_setting('otr.core.operation',true)
     and o.xmin=pg_current_xact_id()::xid
     and case tg_table_name
      when 'trip_operational_document_custody' then
       new_json->>'id'=o.receipt_id::text and new_json->>'document_id'=o.resource_id::text
       and new_json->>'custody'='AUTHORIZED_COPY' and new_json->>'sha256'=o.sha256
       and new_json->>'media_type'=o.media_type and new_json->>'byte_size'=o.size_bytes::text
      when 'trip_operational_documents' then new_json->>'id'=o.resource_id::text
       and new_json->>'custody_receipt_id'=o.receipt_id::text and new_json->>'owner_account_id'=o.actor::text
       and new_json->>'custody'='AUTHORIZED_COPY' and new_json->>'content_version'=o.source_version::text
      when 'trip_core_command_receipts' then tg_op='INSERT' and new_json->>'id'=o.receipt_id::text
       and new_json->>'actor_account_id'=o.actor::text and new_json->>'operation_id'=o.operation_id::text
       and new_json->'body'->'result'->>'custodyGrantId'=o.receipt_id::text
      when 'itinerary_events' then tg_op='UPDATE' and old_json->>'owner_account_id'=o.actor::text
       and old_json->>'business_contract_version'='2' and old_json->>'hidden_at' is null
       and new_json-array['semantic_revision','updated_at']=old_json-array['semantic_revision','updated_at']
       and (new_json->>'semantic_revision')::bigint=(old_json->>'semantic_revision')::bigint+1
       and new_json->>'id'=current_setting('otr.attachment.link_item',true)
      when 'trip_item_document_links' then tg_op='INSERT' and new_json->>'document_id'=o.resource_id::text
       and new_json->>'linked_by'=o.actor::text and new_json->>'active'='true'
       and new_json->>'item_id'=current_setting('otr.attachment.link_item',true)
       and exists(select 1 from public.itinerary_events i where i.trip_id=trip and i.id::text=new_json->>'item_id'
         and i.owner_account_id=o.actor and i.business_contract_version=2 and i.hidden_at is null)
      else false end)
   then raise exception 'ATTACHMENT_WRITE_CLOSED' using errcode='42501';end if;
  return new;
 end if;
 $new$);
 anchor:=$old$ if session_user='otr_trip_core_v2_gateway' or current_user='otr_trip_core_v2_writer' then
  actor:=nullif(current_setting('otr.core.actor',true),'')::uuid;$old$;
 perform pg_temp.attachment_edit('public.trip_core_finite_read_state_guard()',anchor,anchor||$new$
 if current_setting('otr.core.command',true)='BIND_DOCUMENT_V21' then
  if current_user<>'otr_trip_core_v2_writer' or session_user<>'otr_trip_core_v2_gateway'
   or tg_op<>'UPDATE' or new.epoch<>old.epoch or new.access_revision<>old.access_revision
   or new.trip_id<>old.trip_id or new.revision<>old.revision+1
   or not exists(select 1 from otr_attachment.objects o where o.trip_id=trip and o.actor=nullif(current_setting('otr.core.actor',true),'')::uuid
      and o.operation_id::text=current_setting('otr.core.operation',true) and o.state='BOUND'
      and o.xmin=pg_current_xact_id()::xid and o.domain='DOCUMENT')
   then raise exception 'ATTACHMENT_READ_STATE_CLOSED' using errcode='42501';end if;
  return new;
 end if;
 $new$);
end $patch$;
drop function pg_temp.attachment_edit(regprocedure,text,text);
-- Gateway projects these records only after checking current membership,
-- original rights and object state. Direct authenticated table reads cannot
-- make that decision. Leave older Source custody and LOCAL_ONLY rows alone.
create policy attachment_backend_only on public.trip_operational_documents
 as restrictive for select to authenticated using (
  custody is distinct from 'AUTHORIZED_COPY' or source_representation_id is not null
  or storage_object_key is null or left(storage_object_key,11)<>'attachment:'
 );
create policy attachment_visible_document on public.trip_item_document_links
 as restrictive for select to authenticated using (
  exists(select 1 from public.trip_operational_documents d
   where d.id=trip_item_document_links.document_id and d.trip_id=trip_item_document_links.trip_id)
 );
create policy attachment_visible_document on public.trip_document_visibility_people
 as restrictive for select to authenticated using (
  exists(select 1 from public.trip_operational_documents d
   where d.id=trip_document_visibility_people.document_id and d.trip_id=trip_document_visibility_people.trip_id)
 );
create policy attachment_visible_document on public.trip_booking_document_links
 as restrictive for select to authenticated using (
  exists(select 1 from public.trip_operational_documents d
   where d.id=trip_booking_document_links.document_id and d.trip_id=trip_booking_document_links.trip_id)
 );
create policy attachment_visible_document on public.trip_entitlement_document_links
 as restrictive for select to authenticated using (
  exists(select 1 from public.trip_operational_documents d
   where d.id=trip_entitlement_document_links.document_id and d.trip_id=trip_entitlement_document_links.trip_id)
 );
commit;
