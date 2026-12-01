create function public.bill_search_fleet_correction_washes(p_root uuid,p_currency text,p_plate text)
returns table(id uuid,plate text,wash_date date,cost numeric,lines jsonb)
language sql stable security invoker set search_path='' as $$
 select w.id,w.plate,w.wash_date,w.cost,public.bill_fleet_lines(jsonb_build_array(to_jsonb(w)),
    coalesce(nullif(a.options->>'serviceName',''),'Czyszczenie wnętrz pojazdów'))
 from public.bill_fleet_attachments a
 join public.wash_records w on w.company_id=a.company_id
  and w.billing_company_id is not distinct from a.billing_company_id
 where a.invoice_id=p_root and a.options->>'layout'='vehicle-lines' and a.cf_invoice_id is not null
   and length(p_plate) between 3 and 20
   and position(p_plate in regexp_replace(upper(w.plate),'[^A-Z0-9]','','g'))>0
   and w.currency=p_currency and w.approved and w.paid is not true and w.wash_date is not null
   and lower(btrim(w.performed_by))='michał' and w.cost>=0
   and not exists(select 1 from public.invoice_items i where i.wash_record_id=w.id)
   and not exists(select 1 from public.bill_fleet_items f where f.wash_record_id=w.id)
 order by w.wash_date desc,w.plate,w.id limit 30;
$$;
revoke all on function public.bill_search_fleet_correction_washes(uuid,text,text) from public,anon,authenticated;
grant execute on function public.bill_search_fleet_correction_washes(uuid,text,text) to service_role;

create or replace function public.bill_issue_fleet_correction(p_id uuid,p_revision integer,p_payload jsonb)
returns public.bill_invoices
language plpgsql security invoker set search_path='' as $$
declare
 r public.bill_invoices; parent public.bill_invoices;
 a public.bill_fleet_attachments; affected_link record;
 removed uuid[]; added uuid[]; lineage_ids uuid[]; subset uuid[];
 released integer; removed_count integer:=0;
 added_snapshot jsonb; added_lines jsonb;
 added_line_count integer; settlement_id uuid;
 delta numeric; unavailable text;
begin
 select * into r from public.bill_invoices where id=p_id for update;
 if not found then raise exception 'Nie znaleziono korekty.';end if;
 if r.status<>'draft' then return r;end if;
 if r.revision is distinct from p_revision then raise exception 'Szkic zmienił się. Odśwież dane.';end if;

 if p_payload->'correction'->>'mode' is distinct from 'amount'
    or p_payload->'correction'->'fleetRemovedWashIds' is distinct from r.payload->'correction'->'fleetRemovedWashIds'
    or p_payload->'correction'->'fleetAddedWashIds' is distinct from r.payload->'correction'->'fleetAddedWashIds'
    or p_payload->'correction'->>'originalId' is distinct from r.payload->'correction'->>'originalId'
 then raise exception 'Wybór prań w korekcie zmienił się. Odśwież dane.';end if;
 select array(select value::uuid from jsonb_array_elements_text(p_payload->'correction'->'fleetRemovedWashIds')) into removed;
 select array(select value::uuid from jsonb_array_elements_text(p_payload->'correction'->'fleetAddedWashIds')) into added;
 if cardinality(removed)+cardinality(added)=0 or removed&&added
    or cardinality(removed)<>(select count(distinct id) from unnest(removed) ids(id))
    or cardinality(added)<>(select count(distinct id) from unnest(added) ids(id))
 then raise exception 'Nieprawidłowy wybór prań w korekcie.';end if;

 select * into parent from public.bill_invoices where id=(p_payload->'correction'->>'originalId')::uuid for update;
 if parent.status is distinct from 'accepted' or parent.ksef_number is null
    or parent.payload->'source'->>'fleetLayout' is distinct from 'vehicle-lines'
    or parent.payload->'source' is distinct from p_payload->'source'
    or parent.payload->>'currency' is distinct from p_payload->>'currency'
 then raise exception 'Brak przyjętej faktury źródłowej CleanFleet.';end if;
 select * into a from public.bill_fleet_attachments
 where invoice_id=(parent.payload->'source'->>'fleetId')::uuid for update;
 if a.cf_invoice_id is null or a.options->>'layout' is distinct from 'vehicle-lines'
 then raise exception 'Nie znaleziono rozliczenia CleanFleet.';end if;

 -- Vehicle edits also lock cards before changing washes.
 perform v.plate from public.vehicles v
 join public.wash_records w on w.company_id=v.company_id and w.plate=v.plate
 where w.id=any(removed) order by v.company_id,v.plate for share of v;
 perform id from public.wash_records where id=any(removed||added) order by id for update;

 if cardinality(added)>0 then
  select string_agg(coalesce(w.plate,'nieznany wpis'),', ' order by ids.position)
  into unavailable
  from unnest(added) with ordinality as ids(wash_id,position)
  left join public.wash_records w on w.id=ids.wash_id and w.company_id=a.company_id
  where w.id is null or w.billing_company_id is distinct from a.billing_company_id
    or w.currency is distinct from p_payload->>'currency' or w.approved is not true or w.paid is true
    or w.wash_date is null or lower(btrim(w.performed_by)) is distinct from 'michał' or w.cost is null or w.cost<0
    or exists(select 1 from public.invoice_items i where i.wash_record_id=ids.wash_id)
    or exists(select 1 from public.bill_fleet_items f where f.wash_record_id=ids.wash_id);
  if unavailable is not null then
   raise exception 'Pranie jest już rozliczane lub nie pasuje do spółki i waluty tej korekty: %.',unavailable;
  end if;
  select jsonb_agg(to_jsonb(w) order by ids.position),
        sum(1+jsonb_array_length(coalesce(w.additional_services,'[]'::jsonb)))
  into added_snapshot,added_line_count
  from unnest(added) with ordinality as ids(wash_id,position)
  join public.wash_records w on w.id=ids.wash_id;
  select jsonb_agg(line order by position) into added_lines
  from jsonb_array_elements(p_payload->'lines') with ordinality as entries(line,position)
  where position>jsonb_array_length(p_payload->'lines')-added_line_count;
  if public.bill_fleet_lines_valid(added_lines,added_snapshot) is not true
     or coalesce(replace(p_payload->>'globalDiscount',',','.')::numeric,0)<>0
     or exists(select 1 from jsonb_array_elements(added_lines) l where coalesce((l->>'discount')::numeric,0)<>0)
  then raise exception 'Dane dopisanego prania zmieniły się lub edytowano jego kwotę. Usuń je z korekty i wybierz ponownie.';end if;
 end if;

 if cardinality(removed)>0 then
  with recursive lineage(id,parent_id) as (
   select parent.id,(parent.payload->'correction'->>'originalId')::uuid
   union
   select b.id,(b.payload->'correction'->>'originalId')::uuid
   from lineage l join public.bill_invoices b on b.id=l.parent_id
  ) select array_agg(id) into lineage_ids from lineage;
  for affected_link in
   select link.invoice_id,link.cf_invoice_id
   from public.bill_fleet_attachments link
   where link.invoice_id=any(lineage_ids) and link.cf_invoice_id is not null
     and exists(select 1 from public.bill_fleet_items f where f.invoice_id=link.invoice_id and f.wash_record_id=any(removed))
   order by link.invoice_id for update
  loop
   perform id from public.invoices where id=affected_link.cf_invoice_id for update;
   select array_agg(wash_record_id) into subset from public.bill_fleet_items
   where invoice_id=affected_link.invoice_id and wash_record_id=any(removed);
   update public.bill_fleet_attachments set cf_invoice_id=null where invoice_id=affected_link.invoice_id;
   delete from public.invoice_items
   where invoice_id=affected_link.cf_invoice_id and wash_record_id=any(subset);
   get diagnostics released=row_count;
   if released<>cardinality(subset) then raise exception 'Brakuje powiązania prania z rozliczeniem CleanFleet.';end if;
   delete from public.bill_fleet_items where invoice_id=affected_link.invoice_id and wash_record_id=any(subset);
   get diagnostics released=row_count;
   removed_count:=removed_count+released;
   update public.bill_fleet_attachments set cf_invoice_id=affected_link.cf_invoice_id where invoice_id=affected_link.invoice_id;
  end loop;
  if removed_count<>cardinality(removed) then raise exception 'Co najmniej jedno pranie zostało już zwolnione z tej faktury.';end if;
  update public.wash_records w set billing_company_id=v.billing_company_id,currency=v.currency
  from public.vehicles v
  where w.id=any(removed) and w.company_id=v.company_id and w.plate=v.plate
    and row(w.billing_company_id,w.currency) is distinct from row(v.billing_company_id,v.currency);
 end if;

 r:=public.bill_issue_prepared(p_id,p_revision,p_payload);
 if cardinality(added)>0 then
  -- A correction documents the difference, while its item links identify the added washes.
  select sum(direction*(base-round(base*discount/100,2))) into delta
  from (
   select documents.direction,coalesce(replace(documents.payload->>'globalDiscount',',','.')::numeric,0) as discount,
    round((line->>'price')::numeric*(line->>'qty')::numeric,2)-coalesce((line->>'discount')::numeric,0) as base
   from (values (1,p_payload),(-1,p_payload->'correction'->'before')) as documents(direction,payload)
   cross join lateral jsonb_array_elements(documents.payload->'lines') as items(line)
  ) amounts;
  insert into public.invoices(user_id,company_id,billing_company_id,invoice_number,invoice_date,period,amount,currency,status)
  values(r.creator_id,a.company_id,a.billing_company_id,r.number,(r.payload->>'issueDate')::date,
   to_char((r.payload->>'issueDate')::date,'YYYY-MM'),delta,r.payload->>'currency','pending') returning id into settlement_id;
  insert into public.invoice_items(invoice_id,wash_record_id,plate,cost,currency)
  select settlement_id,(wash->>'id')::uuid,wash->>'plate',(wash->>'cost')::numeric,wash->>'currency'
  from jsonb_array_elements(added_snapshot) as entries(wash);
  insert into public.bill_fleet_attachments(invoice_id,company_id,billing_company_id,period,snapshot,options,cf_invoice_id)
  values(r.id,a.company_id,a.billing_company_id,to_char((r.payload->>'issueDate')::date,'YYYY-MM'),
   added_snapshot,jsonb_build_object('layout','vehicle-lines','correctionAdditions',true),settlement_id);
  insert into public.bill_fleet_items(wash_record_id,invoice_id)
  select id,r.id from unnest(added) ids(id);
 end if;
 return r;
end $$;
