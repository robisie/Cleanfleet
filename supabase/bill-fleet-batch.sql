-- Durable review/issue queue. Only the authenticated administrator service reads/writes it.
create table public.bill_fleet_batches (
 id uuid primary key,
 creator_id uuid not null references auth.users(id),
 company_id uuid not null references public.companies(id),
 revision integer not null default 1,
 payload jsonb not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint bill_fleet_batch_phase check (payload->>'phase' in ('review','ready','completed'))
);
create index bill_fleet_batches_owner on public.bill_fleet_batches(creator_id,company_id,updated_at desc);
create index bill_fleet_batches_company on public.bill_fleet_batches(company_id);
alter table public.bill_fleet_batches enable row level security;
revoke all on public.bill_fleet_batches from public,anon,authenticated;
grant all on public.bill_fleet_batches to service_role;

create function public.bill_batch_draft(p_batch uuid,p_user uuid,p_group uuid,p_payload jsonb)
returns public.bill_invoices language plpgsql security invoker set search_path='' as $$
declare b public.bill_fleet_batches; g jsonb; r public.bill_invoices; ids uuid[]; rows_json jsonb;
 cents bigint; cur text; expected bigint; v_lines jsonb; snap jsonb; period text; payer uuid;
begin
 if not exists(select 1 from public.user_roles where user_id=p_user and role='admin') then raise exception 'Brak uprawnień administratora.';end if;
 select * into b from public.bill_fleet_batches where id=p_batch and creator_id=p_user for update;
 if not found or b.payload->>'phase'<>'ready' then raise exception 'Nie znaleziono przygotowanej paczki.';end if;
 select x into g from jsonb_array_elements(b.payload->'groups') x where x->>'id'=p_group::text;
 if g is null or g->>'decision'<>'included' or coalesce((g->>'billSkipped')::boolean,false) then raise exception 'Spółka została pominięta.';end if;
 perform pg_advisory_xact_lock(hashtextextended(g->>'invoiceId',0));
 select * into r from public.bill_invoices where id=(g->>'invoiceId')::uuid;
 if found then
  if r.creator_id<>p_user or not exists(select 1 from public.bill_fleet_attachments where invoice_id=r.id and company_id=b.company_id) then raise exception 'Nieprawidłowe powiązanie szkicu.';end if;
  return r;
 end if;
 select array_agg(value::uuid) into ids from jsonb_array_elements_text(g->'selected');
 if coalesce(cardinality(ids),0) not between 1 and 200 or cardinality(ids)<>(select count(distinct x) from unnest(ids) x) then raise exception 'Wybierz od 1 do 200 różnych prań.';end if;
 payer:=(g->>'billingCompanyId')::uuid;
 if not exists(select 1 from public.companies where id=b.company_id and active) or not exists(select 1 from public.billing_companies where id=payer and company_id=b.company_id and active) then raise exception 'Spółka jest nieaktywna.';end if;
 -- Lock vehicles before washes, matching the payer-propagation trigger's lock order.
 perform v.plate from public.vehicles v where v.company_id=b.company_id and v.plate in (select w.plate from public.wash_records w where w.id=any(ids)) order by v.plate for share;
 perform w.id from public.wash_records w where w.id=any(ids) order by w.id for update;
 if exists(select 1 from public.invoice_items where wash_record_id=any(ids)) or exists(select 1 from public.bill_fleet_items where wash_record_id=any(ids)) then raise exception 'Co najmniej jedno pranie ma już fakturę lub szkic w BILL. Przygotuj aktualną paczkę.';end if;
 for snap in select x from jsonb_array_elements(g->'rows') x where (x->>'id')::uuid=any(ids) loop
  if not exists(select 1 from public.wash_records w join public.vehicles v on v.company_id=w.company_id and v.plate=w.plate
   where w.id=(snap->>'id')::uuid and w.company_id=b.company_id and w.approved and not w.paid and w.wash_date is not null
   and v.billing_company_id=payer and w.billing_company_id=payer and w.currency=g->>'currency'
   and w.plate=snap->>'plate' and w.wash_date=(snap->>'wash_date')::date and w.cost=(snap->>'cost')::numeric
   and w.performed_by is not distinct from snap->>'performed_by'
   and w.wash_base_cost is not distinct from nullif(snap->>'wash_base_cost','')::numeric
   and coalesce(w.additional_services,'[]'::jsonb)=coalesce(snap->'additional_services','[]'::jsonb)) then
   raise exception 'Dane prania, kwota lub przypisanie spółki zmieniły się. Przygotuj aktualną paczkę w CleanFleet.';
  end if;
 end loop;
 select sum(round((x->>'cost')::numeric*100)) into expected from jsonb_array_elements(g->'rows') x where (x->>'id')::uuid=any(ids);
 select sum(round(w.cost*100)),min(w.currency),jsonb_agg(to_jsonb(w) order by w.wash_date,w.id),to_char(max(w.wash_date),'YYYY-MM')
 into cents,cur,rows_json,period from public.wash_records w where w.id=any(ids) and w.company_id=b.company_id and w.billing_company_id=payer and approved and not paid and cost>=0 and currency in ('PLN','EUR');
 if jsonb_array_length(rows_json) is distinct from cardinality(ids) or cents is distinct from expected or cents<=0 or exists(select 1 from jsonb_array_elements(rows_json) x where x->>'currency'<>cur) or cur<>(select currency from public.billing_companies where id=payer) then raise exception 'Kwota lub waluta prań zmieniła się. Przygotuj aktualną paczkę.';end if;
 v_lines:=public.bill_fleet_lines(rows_json,'Pranie pojazdu');
 if jsonb_array_length(v_lines)>200 then raise exception 'Faktura przekracza 200 pozycji wraz z usługami dodatkowymi. Wybierz mniej prań.';end if;
 p_payload:=p_payload||jsonb_build_object('brand','cleanfleet','currency',cur,'source',jsonb_build_object('app','cleanfleet','id',b.company_id,'fleetId',g->>'invoiceId','fleetLayout','vehicle-lines'),'lines',v_lines,'saleDate',rows_json->-1->>'wash_date');
 insert into public.bill_invoices(id,creator_id,payload) values((g->>'invoiceId')::uuid,p_user,p_payload) returning * into r;
 insert into public.bill_fleet_attachments(invoice_id,company_id,billing_company_id,period,snapshot,options)
 values(r.id,b.company_id,payer,period,rows_json,jsonb_build_object('layout','vehicle-lines','serviceName','Pranie pojazdu','batch',true,'batchId',b.id));
 insert into public.bill_fleet_items(wash_record_id,invoice_id) select x,r.id from unnest(ids) x;
 return r;
end $$;
revoke all on function public.bill_batch_draft(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.bill_batch_draft(uuid,uuid,uuid,jsonb) to service_role;

-- Keep the existing issue guard and add live eligibility for batch drafts.
CREATE OR REPLACE FUNCTION public.bill_fleet_on_issue()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare a public.bill_fleet_attachments; linked uuid; cents bigint; cur text; snap jsonb;
begin
 select * into a from public.bill_fleet_attachments where invoice_id=new.id for update;
 if not found then return new; end if;
 if a.cf_invoice_id is not null then return new; end if;
 if coalesce(nullif(new.payload->>'documentType',''),'standard')<>'standard' or nullif(new.payload->'correction','null'::jsonb) is not null then
  raise exception 'Wybrane auta można rozliczyć tylko zwykłą fakturą.';
 end if;
 if coalesce(nullif(btrim(replace(new.payload->>'globalDiscount',',','.')),''),'0')::numeric<>0
    or exists(select 1 from jsonb_array_elements(new.payload->'lines') l where coalesce((l->>'discount')::numeric,0)<>0) then
  raise exception 'Kwoty aut nie mogą mieć dodatkowych rabatów ani wyrównań.';
 end if;
 select sum(round((x->>'cost')::numeric*100)),min(x->>'currency') into cents,cur from jsonb_array_elements(a.snapshot) x;
 if new.payload->'source'->>'fleetId' is distinct from new.id::text or new.payload->'source'->>'id' is distinct from a.company_id::text or new.payload->>'currency' is distinct from cur then raise exception 'Nieprawidłowe powiązanie lub waluta aut.';end if;
 if a.options->>'layout'='vehicle-lines' then
  if new.payload->'source'->>'fleetLayout' is distinct from 'vehicle-lines' or not public.bill_fleet_lines_valid(new.payload->'lines',a.snapshot) then raise exception 'Pozycje prania i usług dodatkowych muszą odpowiadać wybranym pojazdom.';end if;
 elsif jsonb_array_length(new.payload->'lines') is distinct from 1 or (new.payload->'lines'->0->>'qty')::numeric is distinct from 1 or round((new.payload->'lines'->0->>'price')::numeric*100) is distinct from cents then raise exception 'Kwota faktury musi odpowiadać wybranym autom. Zmień wybór w CleanFleet.';end if;
 if (select sum(round((l->>'price')::numeric*(l->>'qty')::numeric*100))
     from jsonb_array_elements(new.payload->'lines') l) is distinct from cents then
  raise exception 'Kwota faktury musi odpowiadać wybranym autom. Zmień wybór w CleanFleet.';
 end if;
 if a.options->>'batch'='true' then
  perform v.plate from public.vehicles v where v.company_id=a.company_id and v.plate in (select x->>'plate' from jsonb_array_elements(a.snapshot) x) order by v.plate for share;
 end if;
 perform id from public.wash_records where id in (select wash_record_id from public.bill_fleet_items where invoice_id=new.id) order by id for update;
 if exists(select 1 from public.invoice_items where wash_record_id in (select wash_record_id from public.bill_fleet_items where invoice_id=new.id)) then raise exception 'Wybrane auto zostało już przypisane do innej faktury.'; end if;
 for snap in select * from jsonb_array_elements(a.snapshot) loop
  if not exists(select 1 from public.wash_records w where w.id=(snap->>'id')::uuid and approved and (a.options->>'batch'='true' or lower(btrim(performed_by))='michał') and (a.options->>'batch' is distinct from 'true' or (not w.paid and exists(select 1 from public.vehicles v join public.billing_companies bc on bc.id=v.billing_company_id and bc.company_id=v.company_id and bc.active where v.company_id=w.company_id and v.plate=w.plate and v.billing_company_id=a.billing_company_id and bc.currency=w.currency))) and company_id=a.company_id and billing_company_id is not distinct from (snap->>'billing_company_id')::uuid and cost=(snap->>'cost')::numeric and currency=cur and wash_date=(snap->>'wash_date')::date and plate=snap->>'plate' and (not(snap ? 'additional_services') or (w.additional_services=coalesce(snap->'additional_services','[]'::jsonb) and w.wash_base_cost is not distinct from nullif(snap->>'wash_base_cost','')::numeric))) then raise exception 'Dane wybranych aut zmieniły się. Utwórz nowy szkic z aktualnych danych.'; end if;
 end loop;
 insert into public.invoices(user_id,company_id,billing_company_id,invoice_number,invoice_date,period,amount,currency,status)
 values(new.creator_id,a.company_id,a.billing_company_id,new.number,(new.payload->>'issueDate')::date,a.period,cents/100.0,cur,'pending') returning id into linked;
 insert into public.invoice_items(invoice_id,wash_record_id,plate,cost,currency)
 select linked,(x->>'id')::uuid,x->>'plate',(x->>'cost')::numeric,cur from jsonb_array_elements(a.snapshot) x;
 update public.bill_fleet_attachments set cf_invoice_id=linked where invoice_id=new.id;
 return new;
end $function$

;
