create or replace function private.bill_sync_fleet_issued() returns trigger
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
