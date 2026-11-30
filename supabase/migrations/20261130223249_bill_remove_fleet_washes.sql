create function public.bill_remove_fleet_washes(p_id uuid,p_revision integer,p_wash_ids uuid[],p_payload jsonb)
returns public.bill_invoices
language plpgsql security invoker set search_path='' as $$
declare
 r public.bill_invoices;
 a public.bill_fleet_attachments;
 settlement public.invoices;
 remaining jsonb;
 removed_count integer;
begin
 select * into r from public.bill_invoices where id=p_id for update;
 if not found or r.status<>'issued' or r.number is null or r.ksef_number is not null
    or r.ksef_reference is not null or r.ksef_session is not null or r.send_attempt is not null
    or exists(select 1 from public.bill_ksef_state where invoice_id=p_id)
 then raise exception 'Prania można odpiąć przed rozpoczęciem wysyłki do KSeF.';end if;
 if r.revision is distinct from p_revision then raise exception 'Faktura została zmieniona. Odśwież dane.';end if;

 select * into a from public.bill_fleet_attachments where invoice_id=p_id for update;
 if a.cf_invoice_id is null or a.options->>'layout' is distinct from 'vehicle-lines'
 then raise exception 'Ta faktura nie zawiera osobnych pozycji prań z CleanFleet.';end if;
 select * into strict settlement from public.invoices where id=a.cf_invoice_id for update;
 if settlement.status is distinct from 'pending' or settlement.paid_at is not null
    or nullif(r.payload->'paid','null'::jsonb) is not null
    or exists(select 1 from public.bill_payment_evidence where invoice_id=p_id and (manual_paid or bank_cents>0))
    or exists(select 1 from public.bill_bank_payment_links where invoice_id=p_id)
 then raise exception 'Faktura ma zarejestrowaną wpłatę. Usunięcie pozycji jest zablokowane.';end if;

 select jsonb_agg(vehicle order by position) filter(where not ((vehicle->>'id')::uuid=any(p_wash_ids))),
        count(*) filter(where (vehicle->>'id')::uuid=any(p_wash_ids))
 into remaining,removed_count
 from jsonb_array_elements(a.snapshot) with ordinality as snapshot(vehicle,position);
 if removed_count=0 or removed_count is distinct from cardinality(p_wash_ids)
 then raise exception 'Wybór prań zmienił się. Otwórz ponownie edycję faktury.';end if;
 if remaining is null then raise exception 'Zostaw przynajmniej jedno pranie albo usuń całą fakturę.';end if;
 if p_payload->'source' is distinct from r.payload->'source'
    or p_payload->>'currency' is distinct from r.payload->>'currency'
    or jsonb_array_length(p_payload->'lines') is distinct from (
     select sum(1+jsonb_array_length(coalesce(vehicle->'additional_services','[]'::jsonb)))
     from jsonb_array_elements(remaining) as snapshot(vehicle)
    )
 then raise exception 'Dane pozostałych pozycji nie pasują do rozliczenia CleanFleet.';end if;

 -- Hold both parent row locks while removing only the specified invoice items.
 -- Restore the link before the BILL update so the ordinary sync trigger updates
 -- the remaining lines, total and date in the same transaction.
 update public.bill_fleet_attachments set snapshot=remaining,cf_invoice_id=null where invoice_id=p_id;
 delete from public.invoice_items where invoice_id=a.cf_invoice_id and wash_record_id=any(p_wash_ids);
 get diagnostics removed_count=row_count;
 if removed_count<>cardinality(p_wash_ids) then raise exception 'Brakuje pozycji w rozliczeniu CleanFleet.';end if;
 delete from public.bill_fleet_items where invoice_id=p_id and wash_record_id=any(p_wash_ids);
 get diagnostics removed_count=row_count;
 if removed_count<>cardinality(p_wash_ids) then raise exception 'Brakuje przypisań prań w CleanFleet.';end if;
 update public.bill_fleet_attachments set cf_invoice_id=a.cf_invoice_id where invoice_id=p_id;
 update public.bill_invoices set payload=p_payload,revision=r.revision+1,xml=null,ksef_message=null,updated_at=now()
 where id=p_id returning * into r;
 return r;
end $$;
revoke all on function public.bill_remove_fleet_washes(uuid,integer,uuid[],jsonb) from public,anon,authenticated;
grant execute on function public.bill_remove_fleet_washes(uuid,integer,uuid[],jsonb) to service_role;
