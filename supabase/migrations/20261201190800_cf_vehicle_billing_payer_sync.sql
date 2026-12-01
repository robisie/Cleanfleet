-- The vehicle's billing company owns the current assignment on unpaid washes.
-- Previously issued documents keep their own buyer, amount and snapshot.
create or replace function public.cf_propagate_vehicle_billing()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.billing_company_id is distinct from old.billing_company_id
    and new.company_id = old.company_id then
  update public.wash_records w
  set billing_company_id=new.billing_company_id, currency=new.currency
  where w.company_id=new.company_id and w.plate in (old.plate,new.plate)
    and w.paid is not true
    and row(w.billing_company_id,w.currency) is distinct from row(new.billing_company_id,new.currency);
 end if;
 return new;
end $$;

create or replace function public.bill_issue_fleet_correction(p_id uuid,p_revision integer,p_payload jsonb)
returns public.bill_invoices
language plpgsql security invoker set search_path='' as $$
declare
 r public.bill_invoices;
 parent public.bill_invoices;
 a public.bill_fleet_attachments;
 removed uuid[];
 released integer;
begin
 select * into r from public.bill_invoices where id=p_id for update;
 if not found then raise exception 'Nie znaleziono korekty.';end if;
 if r.status<>'draft' then return r;end if;
 if r.revision is distinct from p_revision then raise exception 'Szkic zmienił się. Odśwież dane.';end if;

 if p_payload->'correction'->>'mode' is distinct from 'amount'
    or p_payload->'correction'->'fleetRemovedWashIds' is distinct from r.payload->'correction'->'fleetRemovedWashIds'
    or p_payload->'correction'->>'originalId' is distinct from r.payload->'correction'->>'originalId'
 then raise exception 'Wybór prań w korekcie zmienił się. Odśwież dane.';end if;
 select array_agg(value::uuid) into removed
 from jsonb_array_elements_text(p_payload->'correction'->'fleetRemovedWashIds');
 if coalesce(cardinality(removed),0)=0 then raise exception 'Brak prań do zwolnienia.';end if;

 select * into parent from public.bill_invoices where id=(p_payload->'correction'->>'originalId')::uuid for update;
 if parent.status is distinct from 'accepted' or parent.ksef_number is null
    or parent.payload->'source'->>'fleetLayout' is distinct from 'vehicle-lines'
    or parent.payload->'source' is distinct from p_payload->'source'
 then raise exception 'Brak przyjętej faktury źródłowej CleanFleet.';end if;
 select * into a from public.bill_fleet_attachments
 where invoice_id=(parent.payload->'source'->>'fleetId')::uuid for update;
 if a.cf_invoice_id is null or a.options->>'layout' is distinct from 'vehicle-lines'
 then raise exception 'Nie znaleziono rozliczenia CleanFleet.';end if;
 perform id from public.invoices where id=a.cf_invoice_id for update;

 -- Keep the original snapshot and billed amount for the original document.
 -- The lock makes the temporary unlink invisible to other transactions.
 update public.bill_fleet_attachments set cf_invoice_id=null where invoice_id=a.invoice_id;
 delete from public.invoice_items
 where invoice_id=a.cf_invoice_id and wash_record_id=any(removed);
 get diagnostics released=row_count;
 if released<>cardinality(removed) then raise exception 'Co najmniej jedno pranie zostało już zwolnione z tej faktury.';end if;
 delete from public.bill_fleet_items
 where invoice_id=a.invoice_id and wash_record_id=any(removed);
 get diagnostics released=row_count;
 if released<>cardinality(removed) then raise exception 'Brakuje powiązania prania z fakturą CleanFleet.';end if;
 update public.bill_fleet_attachments set cf_invoice_id=a.cf_invoice_id where invoice_id=a.invoice_id;

 -- Resolve the live card by the wash's current plate, not the historic invoice
 -- label. Lock the card so a concurrent payer edit cannot supply a stale value.
 perform v.plate from public.vehicles v
 join public.wash_records w on w.company_id=v.company_id and w.plate=v.plate
 where w.id=any(removed) order by v.company_id,v.plate for share of v;
 update public.wash_records w
 set billing_company_id=v.billing_company_id, currency=v.currency
 from public.vehicles v
 where w.id=any(removed) and w.company_id=v.company_id and w.plate=v.plate
   and row(w.billing_company_id,w.currency) is distinct from row(v.billing_company_id,v.currency);

 return public.bill_issue_prepared(p_id,p_revision,p_payload);
end $$;
revoke all on function public.bill_issue_fleet_correction(uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.bill_issue_fleet_correction(uuid,integer,jsonb) to service_role;
