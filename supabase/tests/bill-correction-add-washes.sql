begin;
do $$
declare
 u uuid; company uuid:=gen_random_uuid(); payer uuid:=gen_random_uuid(); other_payer uuid:=gen_random_uuid();
 old_wash uuid:=gen_random_uuid(); added_wash uuid:=gen_random_uuid(); wrong_wash uuid:=gen_random_uuid(); hold uuid:=gen_random_uuid();
 original public.bill_invoices; correction public.bill_invoices; next_correction public.bill_invoices;
 linked uuid; original_link uuid; d date:=(now() at time zone 'Europe/Warsaw')::date;
 selected_period text:=to_char(d,'YYYY-MM');
 draft jsonb:=jsonb_build_object('issueDate',d,'lines','[{"name":"Test"}]'::jsonb);
 amended jsonb;
begin
 select user_id into strict u from public.user_roles where role='admin' limit 1;
 insert into public.companies(id,name,active) values(company,'Add wash to correction QA',true);
 insert into public.billing_companies(id,company_id,name,active,currency) values
 (payer,company,'Correct payer',true,'PLN'),(other_payer,company,'Other payer',true,'PLN');
 insert into public.wash_records(id,company_id,plate,billing_company_id,performed_by,approved,wash_date,cost,wash_base_cost,additional_services,currency)
 values (old_wash,company,'QAF001',payer,'Michał',true,d,250,null,'[]','PLN'),
        (added_wash,company,'QAF002',payer,'Michał',true,d,300,280,'[{"name":"Ozonowanie","price":20}]','PLN'),
        (wrong_wash,company,'QAF002',other_payer,'Michał',true,d,300,null,'[]','PLN');
 original:=public.bill_create_fleet_draft(gen_random_uuid(),u,company,payer,selected_period,array[old_wash],draft,'{}',25000);
 original:=public.bill_issue_prepared(original.id,original.revision,original.payload);
 update public.bill_invoices set status='accepted',ksef_number='0000000000-20261201-000000000003-AA'
 where id=original.id returning * into original;
 select cf_invoice_id into strict original_link from public.bill_fleet_attachments where invoice_id=original.id;
 if (select array_agg(id) from public.bill_search_fleet_correction_washes(original.id,'PLN','QAF002')) is distinct from array[added_wash]
 then raise exception 'Search returned the wrong payer or wash';end if;

 amended:=original.payload||jsonb_build_object(
   'lines','[{"name":"Test — QAF002","unit":"szt.","qty":"1","price":"280.00"},{"name":"Usługa dodatkowa — Ozonowanie","unit":"szt.","qty":"1","price":"20.00"}]'::jsonb,
   'correction',jsonb_build_object('mode','amount','originalId',original.id,'before',original.payload,
    'fleetRemovedWashIds',jsonb_build_array(old_wash),'fleetAddedWashIds',jsonb_build_array(added_wash)));
 insert into public.bill_invoices(id,creator_id,payload) values(gen_random_uuid(),u,amended) returning * into correction;
 perform public.bill_create_fleet_draft(hold,u,company,payer,selected_period,array[added_wash],draft,'{}',30000);
 if exists(select 1 from public.bill_search_fleet_correction_washes(original.id,'PLN','QAF002')) then
  raise exception 'Search returned a reserved wash';end if;
 begin
  perform public.bill_issue_fleet_correction(correction.id,correction.revision,amended);
  raise exception 'Conflicting correction was issued';
 exception when raise_exception then
  if sqlerrm not like 'Pranie jest już rozliczane%' then raise;end if;
 end;
 if not exists(select 1 from public.invoice_items where invoice_id=original_link and wash_record_id=old_wash)
 then raise exception 'Failed issue released the original wash';end if;
 delete from public.bill_invoices where id=hold;

 correction:=public.bill_issue_fleet_correction(correction.id,correction.revision,amended);
 select cf_invoice_id into strict linked from public.bill_fleet_attachments where invoice_id=correction.id;
 if correction.status<>'issued' or correction.ksef_number is not null or linked is null
    or exists(select 1 from public.invoice_items where wash_record_id=old_wash)
    or not exists(select 1 from public.invoice_items where invoice_id=linked and wash_record_id=added_wash and cost=300)
    or not exists(select 1 from public.bill_fleet_items where invoice_id=correction.id and wash_record_id=added_wash)
    or (select amount from public.invoices where id=linked) is distinct from 50
 then raise exception 'Incorrect settlement after replacing the wash';end if;
 perform public.bill_issue_fleet_correction(correction.id,1,amended);
 if exists(select 1 from public.bill_search_fleet_correction_washes(original.id,'PLN','QAF002')) then
  raise exception 'Search returned a wash already assigned to a correction';end if;

 update public.bill_invoices set status='accepted',ksef_number='0000000000-20261201-000000000004-AA'
 where id=correction.id returning * into correction;
 amended:=correction.payload||jsonb_build_object('lines','[]'::jsonb,
   'correction',jsonb_build_object('mode','amount','originalId',correction.id,'fleetRemovedWashIds',jsonb_build_array(added_wash)));
 insert into public.bill_invoices(id,creator_id,payload) values(gen_random_uuid(),u,amended) returning * into next_correction;
 next_correction:=public.bill_issue_fleet_correction(next_correction.id,next_correction.revision,amended);
 if next_correction.status<>'issued' or exists(select 1 from public.invoice_items where wash_record_id=added_wash)
    or exists(select 1 from public.bill_fleet_items where wash_record_id=added_wash)
 then raise exception 'Next correction could not release the previously added wash';end if;
end $$;
rollback;
select 'Search, conflict rollback, issue, correction settlement and subsequent release passed' as result;
