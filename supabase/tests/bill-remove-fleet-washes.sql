begin;
do $$
declare
 u uuid; company uuid:=gen_random_uuid(); first_wash uuid:=gen_random_uuid(); second_wash uuid:=gen_random_uuid();
 bill_id uuid:=gen_random_uuid(); linked uuid;
 r public.bill_invoices; a public.bill_fleet_attachments;
 issue_date date:=(now() at time zone 'Europe/Warsaw')::date;
 selected_period text:=to_char(issue_date,'YYYY-MM');
 draft_payload jsonb:=jsonb_build_object('issueDate',issue_date,'lines','[{"name":"Test"}]'::jsonb);
 reduced_payload jsonb;
begin
 select user_id into strict u from public.user_roles where role='admin' limit 1;
 insert into public.companies(id,name,active) values(company,'BILL remove wash QA',true);
 insert into public.wash_records(id,company_id,plate,performed_by,approved,wash_date,cost,wash_base_cost,additional_services,currency)
 values (first_wash,company,'QA001','Michał',true,issue_date,250,220,'[{"name":"Ozonowanie","price":30}]','PLN'),
        (second_wash,company,'QA001','Michał',true,issue_date,200,null,'[]','PLN');
 r:=public.bill_create_fleet_draft(bill_id,u,company,null,selected_period,array[first_wash,second_wash],draft_payload,'{}',45000);
 r:=public.bill_issue_prepared(r.id,r.revision,r.payload);
 select * into strict a from public.bill_fleet_attachments where invoice_id=r.id;
 linked:=a.cf_invoice_id;
 reduced_payload:=jsonb_set(r.payload,'{lines}','[{"name":"Test — QA001","unit":"szt.","qty":"1","price":"205.00"}]');

 begin
  perform public.bill_remove_fleet_washes(r.id,r.revision,array[first_wash,second_wash],reduced_payload);
  raise exception 'Last vehicle removed';
 exception when raise_exception then
  if sqlerrm not like 'Zostaw przynajmniej jedno%' then raise;end if;
 end;
 update public.bill_invoices set send_attempt=gen_random_uuid() where id=r.id;
 begin
  perform public.bill_remove_fleet_washes(r.id,r.revision,array[first_wash],reduced_payload);
  raise exception 'Wash removed during send';
 exception when raise_exception then
  if sqlerrm not like 'Prania można odpiąć%' then raise;end if;
 end;
 update public.bill_invoices set send_attempt=null where id=r.id;
 update public.invoices set status='paid',paid_at=now() where id=linked;
 begin
  perform public.bill_remove_fleet_washes(r.id,r.revision,array[first_wash],reduced_payload);
  raise exception 'Wash removed after payment';
 exception when raise_exception then
  if sqlerrm not like 'Faktura ma zarejestrowaną wpłatę%' then raise;end if;
 end;
 update public.invoices set status='pending',paid_at=null where id=linked;

 r:=public.bill_remove_fleet_washes(r.id,r.revision,array[first_wash],reduced_payload);
 if (select count(*) from public.invoice_items where invoice_id=linked)<>1
    or (select cost from public.invoice_items where invoice_id=linked and wash_record_id=second_wash) is distinct from 205
    or (select amount from public.invoices where id=linked) is distinct from 205
    or exists(select 1 from public.bill_fleet_items where wash_record_id=first_wash)
    or not exists(select 1 from public.bill_fleet_items where wash_record_id=second_wash and invoice_id=r.id)
    or (select cost from public.wash_records where id=first_wash) is distinct from 250
    or (select snapshot->0->>'id' from public.bill_fleet_attachments where invoice_id=r.id) is distinct from second_wash::text
    or r.number is null or r.status<>'issued' or r.payload is distinct from reduced_payload
 then raise exception 'Wrong wash or total after saving';end if;
 begin
  perform public.bill_remove_fleet_washes(r.id,r.revision-1,array[first_wash],reduced_payload);
  raise exception 'Stale request accepted';
 exception when raise_exception then
  if sqlerrm not like 'Faktura została zmieniona.%' then raise;end if;
 end;
 perform public.bill_create_fleet_draft(gen_random_uuid(),u,company,null,selected_period,array[first_wash],draft_payload,'{}',25000);
 if has_function_privilege('authenticated','public.bill_remove_fleet_washes(uuid,integer,uuid[],jsonb)','EXECUTE') then
  raise exception 'Client can bypass BILL';
 end if;
end $$;
rollback;
select 'Duplicate plates, amount, guards and redrafting passed' as result;
