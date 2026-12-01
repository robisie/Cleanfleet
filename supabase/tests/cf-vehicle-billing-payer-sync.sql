begin;
do $$
declare
 u uuid; company uuid:=gen_random_uuid(); old_payer uuid:=gen_random_uuid(); new_payer uuid:=gen_random_uuid();
 billed uuid:=gen_random_uuid(); unpaid uuid:=gen_random_uuid(); paid_wash uuid:=gen_random_uuid(); other_wash uuid:=gen_random_uuid();
 original public.bill_invoices; correction public.bill_invoices;
 linked uuid; d date:=(now() at time zone 'Europe/Warsaw')::date;
 selected_period text:=to_char(d,'YYYY-MM');
 draft jsonb:=jsonb_build_object('issueDate',d,'lines','[{"name":"Test"}]'::jsonb);
 amended jsonb;
begin
 select user_id into strict u from public.user_roles where role='admin' limit 1;
 insert into public.companies(id,name,active) values(company,'Vehicle payer QA',true);
 insert into public.billing_companies(id,company_id,name,active,currency) values
 (old_payer,company,'Previous payer',true,'PLN'),(new_payer,company,'New payer',true,'PLN');
 insert into public.vehicles(company_id,plate,billing_company_id,currency) values
 (company,'QAP001',old_payer,'PLN'),(company,'QAP002',old_payer,'PLN');
 insert into public.wash_records(id,company_id,plate,performed_by,approved,wash_date,cost,currency,paid)
 values (billed,company,'QAP001','Michał',true,d,250,'PLN',false),
        (unpaid,company,'QAP001','Michał',true,d,300,'PLN',false),
        (paid_wash,company,'QAP001','Michał',true,d,100,'PLN',true),
        (other_wash,company,'QAP002','Michał',true,d,200,'PLN',false);
 original:=public.bill_create_fleet_draft(gen_random_uuid(),u,company,old_payer,selected_period,array[billed],draft,'{}',25000);
 original:=public.bill_issue_prepared(original.id,original.revision,original.payload);
 update public.bill_invoices set status='accepted',ksef_number='0000000000-20261201-000000000002-AA'
 where id=original.id returning * into original;
 select cf_invoice_id into strict linked from public.bill_fleet_attachments where invoice_id=original.id;

 update public.vehicles set billing_company_id=new_payer where company_id=company and plate='QAP001';
 if (select count(*) from public.wash_records where id in (billed,unpaid) and billing_company_id=new_payer)<>2
    or (select count(*) from public.wash_records where id in (paid_wash,other_wash) and billing_company_id=old_payer)<>2
    or (select billing_company_id from public.invoices where id=linked) is distinct from old_payer
    or not exists(select 1 from public.invoice_items where invoice_id=linked and wash_record_id=billed)
 then raise exception 'Vehicle edit affected the wrong payer or document';end if;

 -- Simulate a legacy wash whose payer differs from the current vehicle card.
 update public.wash_records set billing_company_id=old_payer where id=billed;
 amended:=original.payload||jsonb_build_object('lines','[]'::jsonb,
   'correction',jsonb_build_object('mode','amount','originalId',original.id,'fleetRemovedWashIds',jsonb_build_array(billed)));
 insert into public.bill_invoices(id,creator_id,payload) values(gen_random_uuid(),u,amended) returning * into correction;
 correction:=public.bill_issue_fleet_correction(correction.id,correction.revision,amended);
 if correction.status<>'issued'
    or (select billing_company_id from public.wash_records where id=billed) is distinct from new_payer
    or (select billing_company_id from public.invoices where id=linked) is distinct from old_payer
 then raise exception 'Correction did not copy the current vehicle payer';end if;
 perform public.bill_create_fleet_draft(gen_random_uuid(),u,company,new_payer,selected_period,array[billed],draft,'{}',25000);

 update public.vehicles set billing_company_id=null where company_id=company and plate='QAP001';
 if (select billing_company_id from public.wash_records where id=unpaid) is not null
    or (select billing_company_id from public.wash_records where id=paid_wash) is distinct from old_payer
 then raise exception 'Clearing the vehicle payer affected the wrong wash'; end if;
end $$;
rollback;
select 'Vehicle payer sync and correction payer sync verified' as result;
