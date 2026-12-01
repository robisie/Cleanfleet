begin;
do $$
declare
 u uuid; company uuid:=gen_random_uuid(); removed_id uuid:=gen_random_uuid(); kept_id uuid:=gen_random_uuid();
 original public.bill_invoices; correction public.bill_invoices; updated public.bill_invoices;
 linked uuid; original_snapshot jsonb;
 d date:=(now() at time zone 'Europe/Warsaw')::date;
 selected_period text:=to_char(d,'YYYY-MM');
 draft jsonb:=jsonb_build_object('issueDate',d,'lines','[{"name":"Test"}]'::jsonb);
 payload jsonb;
begin
 select user_id into strict u from public.user_roles where role='admin' limit 1;
 insert into public.companies(id,name,active) values(company,'BILL correction release QA',true);
 insert into public.wash_records(id,company_id,plate,performed_by,approved,wash_date,cost,wash_base_cost,additional_services,currency)
 values (removed_id,company,'QA001','Michał',true,d,250,220,'[{"name":"Ozonowanie","price":30}]','PLN'),
        (kept_id,company,'QA001','Michał',true,d,200,null,'[]','PLN');
 original:=public.bill_create_fleet_draft(gen_random_uuid(),u,company,null,selected_period,array[removed_id,kept_id],draft,'{}',45000);
 original:=public.bill_issue_prepared(original.id,original.revision,original.payload);
 -- Simulate acceptance on the fixture only. No XML is sent.
 update public.bill_invoices set status='accepted',ksef_number='0000000000-20261201-000000000001-AA'
 where id=original.id returning * into original;
 select cf_invoice_id,snapshot into linked,original_snapshot from public.bill_fleet_attachments where invoice_id=original.id;

 payload:=original.payload||jsonb_build_object('lines','[{"name":"Test — QA001","unit":"szt.","qty":"1","price":"200.00"}]'::jsonb,
   'correction',jsonb_build_object('mode','amount','originalId',original.id,'fleetRemovedWashIds',jsonb_build_array(removed_id)));
 insert into public.bill_invoices(id,creator_id,payload) values(gen_random_uuid(),u,payload) returning * into correction;
 if (select count(*) from public.invoice_items where invoice_id=linked)<>2 then raise exception 'Draft released wash';end if;
 begin
  perform public.bill_issue_fleet_correction(correction.id,correction.revision,payload||jsonb_build_object('issueDate',d-1));
  raise exception 'Invalid issue date accepted';
 exception when raise_exception then
  if sqlerrm='Invalid issue date accepted' then raise;end if;
 end;
 if not exists(select 1 from public.invoice_items where invoice_id=linked and wash_record_id=removed_id)
 then raise exception 'Failed issue released wash';end if;

 updated:=public.bill_issue_fleet_correction(correction.id,correction.revision,payload);
 if updated.status<>'issued' or updated.ksef_number is not null or updated.number not like 'KA%'
    or exists(select 1 from public.invoice_items where invoice_id=linked and wash_record_id=removed_id)
    or exists(select 1 from public.bill_fleet_items where invoice_id=original.id and wash_record_id=removed_id)
    or not exists(select 1 from public.invoice_items where invoice_id=linked and wash_record_id=kept_id)
    or (select snapshot from public.bill_fleet_attachments where invoice_id=original.id) is distinct from original_snapshot
    or (select b.payload from public.bill_invoices b where b.id=original.id) is distinct from original.payload
    or (select cost from public.wash_records where id=removed_id) is distinct from 250
 then raise exception 'Incorrect release or original changed';end if;
 perform public.bill_create_fleet_draft(gen_random_uuid(),u,company,null,selected_period,array[removed_id],draft,'{}',25000);
 perform public.bill_issue_fleet_correction(correction.id,correction.revision,payload);
 if not exists(select 1 from public.bill_fleet_items where wash_record_id=removed_id and invoice_id<>original.id)
 then raise exception 'Retried issue released wash from another invoice';end if;
 if has_function_privilege('authenticated','public.bill_issue_fleet_correction(uuid,integer,jsonb)','EXECUTE') then
  raise exception 'Browser can bypass BILL';
 end if;
end $$;
rollback;
select 'Correction issue releases only selected wash, atomically and without KSeF' as result;
