alter table public.invoice_items add column bill_lines jsonb;

-- Keep direct CleanFleet edits blocked. Only the nested BILL sync may write
-- settlement amounts and line details, and the linked wash keeps its identity.
create or replace function public.bill_fleet_protect_cf() returns trigger
language plpgsql security definer set search_path='' as $$
declare linked boolean; syncing boolean:=pg_trigger_depth()>1;
begin
 if tg_table_name='invoice_items' then
  select exists(
   select 1 from public.bill_fleet_attachments
   where cf_invoice_id in (case when tg_op<>'INSERT' then old.invoice_id end,case when tg_op<>'DELETE' then new.invoice_id end)
  ) into linked;
  if linked and not (
   tg_op='UPDATE' and syncing
   and row(new.id,new.invoice_id,new.wash_record_id,new.plate,new.currency,new.created_at)
       is not distinct from row(old.id,old.invoice_id,old.wash_record_id,old.plate,old.currency,old.created_at)
   and exists (
    select 1 from public.bill_fleet_attachments a join public.bill_invoices b on b.id=a.invoice_id
    where a.cf_invoice_id=old.invoice_id and b.status='issued'
      and b.ksef_number is null and b.ksef_session is null and b.ksef_reference is null
   )
  ) then raise exception 'Pozycje faktury z Bill są zablokowane. Zmień je w Bill.'; end if;
  if not linked and tg_op<>'DELETE' and new.bill_lines is not null then
   raise exception 'Pozycje Bill wymagają powiązanej faktury.';
  end if;
 elsif exists(select 1 from public.bill_fleet_attachments where cf_invoice_id=old.id) then
  if tg_op='DELETE' then raise exception 'Powiązaną fakturę usuń w Bill.'; end if;
  if row(new.company_id,new.billing_company_id,new.invoice_number,new.period,new.currency)
     is distinct from row(old.company_id,old.billing_company_id,old.invoice_number,old.period,old.currency)
  then raise exception 'Dane faktury z Bill są zablokowane. Możesz oznaczyć jej zapłatę.';end if;
  if row(new.amount,new.invoice_date) is distinct from row(old.amount,old.invoice_date) and not (
   syncing and exists (
    select 1 from public.bill_fleet_attachments a join public.bill_invoices b on b.id=a.invoice_id
    where a.cf_invoice_id=old.id and b.status='issued'
      and b.ksef_number is null and b.ksef_session is null and b.ksef_reference is null
      and (b.payload->>'issueDate')::date=new.invoice_date
   )
  ) then raise exception 'Kwotę i datę powiązanej faktury zmień w Bill.'; end if;
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end $$;

create function private.bill_sync_fleet_issued() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
 a public.bill_fleet_attachments;
 invoice_status text;
 old_amount numeric;
 new_amount numeric;
 saved_count integer;
begin
 select * into a from public.bill_fleet_attachments where invoice_id=new.id and cf_invoice_id is not null;
 if not found then return new;end if;
 select status,amount into strict invoice_status,old_amount
 from public.invoices where id=a.cf_invoice_id for update;

 if a.options->>'layout'='vehicle-lines' and (new.payload->'lines') is distinct from (old.payload->'lines') then
  if jsonb_array_length(new.payload->'lines') is distinct from (
   select sum(1+jsonb_array_length(coalesce(vehicle->'additional_services','[]'::jsonb)))
   from jsonb_array_elements(a.snapshot) as snapshot(vehicle)
  ) then raise exception 'Liczba pozycji nie odpowiada przypisanym praniom w CleanFleet.';end if;
  -- Snapshots and reservations retain the original one-to-many wash mapping.
  with wash_groups as (
   select vehicle,1+jsonb_array_length(coalesce(vehicle->'additional_services','[]'::jsonb)) as line_count,position
   from jsonb_array_elements(a.snapshot) with ordinality as snapshot(vehicle,position)
  ), wash_line_ranges as (
   select (vehicle->>'id')::uuid as wash_id,
          sum(line_count) over(order by position)-line_count as line_offset,line_count
   from wash_groups
  ), edited_items as (
   select w.wash_id,sum(round((line->>'price')::numeric*(line->>'qty')::numeric,2)) as cost,
          jsonb_agg(line order by position) as bill_lines
   from wash_line_ranges w
   join jsonb_array_elements(new.payload->'lines') with ordinality as entries(line,position)
   on position>w.line_offset and position<=w.line_offset+w.line_count
   group by w.wash_id
   having count(*)=w.line_count
  ), updated as (
   update public.invoice_items i set cost=e.cost,bill_lines=e.bill_lines
   from edited_items e where i.invoice_id=a.cf_invoice_id and i.wash_record_id=e.wash_id
   returning i.cost
  )
  select sum(cost),count(*) into new_amount,saved_count from updated;
  if saved_count<>jsonb_array_length(a.snapshot) or new_amount is null
     or new_amount is distinct from (
      select sum(round((line->>'price')::numeric*(line->>'qty')::numeric,2))
      from jsonb_array_elements(new.payload->'lines') as lines(line)
     ) then raise exception 'Nie udało się przypisać wszystkich pozycji do prań w CleanFleet.';end if;

  if new_amount is distinct from old_amount and (
   invoice_status is distinct from 'pending'
   or nullif(old.payload->'paid','null'::jsonb) is not null
   or exists(select 1 from public.bill_bank_payment_links where invoice_id=new.id)
   or exists(select 1 from public.bill_payment_evidence where invoice_id=new.id and (manual_paid or bank_cents>0))
  ) then raise exception 'Faktura ma zarejestrowaną wpłatę. Zmiana kwoty jest zablokowana.';end if;
 end if;

 update public.invoices set invoice_date=(new.payload->>'issueDate')::date,amount=coalesce(new_amount,old_amount)
 where id=a.cf_invoice_id;
 return new;
end $$;
revoke all on function private.bill_sync_fleet_issued() from public,anon,authenticated;
grant execute on function private.bill_sync_fleet_issued() to service_role;
drop trigger if exists bill_sync_fleet_issue_date on public.bill_invoices;
create trigger bill_sync_fleet_issued
after update of payload on public.bill_invoices
for each row when (
 old.status='issued' and new.status='issued'
 and new.ksef_number is null and new.ksef_session is null and new.ksef_reference is null
 and (old.payload->>'issueDate',old.payload->'lines') is distinct from (new.payload->>'issueDate',new.payload->'lines')
) execute function private.bill_sync_fleet_issued();

create function public.bill_delete_fleet_issued(p_id uuid,p_revision integer) returns void
language plpgsql security invoker set search_path='' as $$
declare r public.bill_invoices; linked uuid; settlement public.invoices;
begin
 select * into r from public.bill_invoices where id=p_id for update;
 if not found then return;end if;
 if r.status<>'issued' or r.number is null or r.ksef_number is not null
    or r.ksef_reference is not null or r.ksef_session is not null or r.send_attempt is not null
    or exists(select 1 from public.bill_ksef_state where invoice_id=p_id)
 then raise exception 'Można usunąć tylko fakturę przed rozpoczęciem wysyłki do KSeF.';end if;
 if r.revision is distinct from p_revision then raise exception 'Faktura została zmieniona. Odśwież dane.';end if;
 select cf_invoice_id into linked from public.bill_fleet_attachments where invoice_id=p_id;
 if linked is null then raise exception 'Ta faktura nie ma powiązanego rozliczenia CleanFleet.';end if;
 select * into strict settlement from public.invoices where id=linked for update;
 if settlement.status is distinct from 'pending' or settlement.paid_at is not null
    or nullif(r.payload->'paid','null'::jsonb) is not null
    or exists(select 1 from public.bill_payment_evidence where invoice_id=p_id and (manual_paid or bank_cents>0))
    or exists(select 1 from public.bill_bank_payment_links where invoice_id=p_id)
    or exists(select 1 from public.bill_payment_receipt_emails where invoice_id=p_id and state<>'dismissed')
    or exists(select 1 from public.bill_reminder_emails where invoice_id=p_id and state<>'failed')
    or exists(select 1 from public.bill_invoices where payload->'correction'->>'originalId'=p_id::text)
 then raise exception 'Faktura ma wpłatę, korespondencję lub korektę. Usunięcie jest zablokowane.';end if;

 -- Cascades release reservations and remove settlement items. Keep the counter
 -- and the completed wash records intact.
 delete from public.bill_invoices where id=p_id;
 delete from public.invoices where id=linked;
end $$;
revoke all on function public.bill_delete_fleet_issued(uuid,integer) from public,anon,authenticated;
grant execute on function public.bill_delete_fleet_issued(uuid,integer) to service_role;
