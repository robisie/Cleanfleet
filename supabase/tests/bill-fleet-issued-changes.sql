begin;
do $$
declare
 u uuid; company uuid:=gen_random_uuid(); wash1 uuid:=gen_random_uuid(); wash2 uuid:=gen_random_uuid();
 bill_id uuid:=gen_random_uuid(); replacement uuid:=gen_random_uuid(); linked uuid;
 r public.bill_invoices; period text; before_delete int;
 issue_date date:=(now() at time zone 'Europe/Warsaw')::date;
 changed jsonb;
begin
 select user_id into strict u from public.user_roles where role='admin' limit 1;
 period:=to_char(issue_date,'YYYY-MM');
 insert into public.companies(id,name,active) values(company,'BILL fleet change QA',true);
 insert into public.wash_records(id,company_id,plate,performed_by,approved,wash_date,cost,wash_base_cost,additional_services,currency)
 values (wash1,company,'QA001','Michał',true,issue_date,140,100,'[{"name":"Ozonowanie","price":40}]','PLN'),
        (wash2,company,'QA002','Michał',true,issue_date,50,null,'[]','PLN');
 r:=public.bill_create_fleet_draft(bill_id,u,company,null,period,array[wash1,wash2],
    jsonb_build_object('issueDate',issue_date,'lines','[{"name":"Test"}]'::jsonb),'{}',19000);
 r:=public.bill_issue_prepared(bill_id,r.revision,r.payload);
 select cf_invoice_id into strict linked from public.bill_fleet_attachments where invoice_id=bill_id;
 -- Locate the vehicle rather than relying on the fixture UUID sort order.
 select jsonb_agg(case when line->>'name'='Test — QA001' then
      line||'{"name":"Czyszczenie — QA001","qty":"1.5","price":"120.03"}'
    when line->>'name'='Usługa dodatkowa — Ozonowanie' then
      line||'{"name":"Usługa dodatkowa — Ozonowanie kabiny","price":"22.25"}'
    else line end order by position) into changed
 from jsonb_array_elements(r.payload->'lines') with ordinality as items(line,position);
 update public.bill_invoices set payload=jsonb_set(r.payload,'{lines}',changed),revision=r.revision+1
 where bill_invoices.id=r.id returning * into r;
 if (select amount from public.invoices where invoices.id=linked) is distinct from 252.30
    or (select cost from public.invoice_items where invoice_id=linked and wash_record_id=wash1) is distinct from 202.30
    or (select bill_lines->1->>'name' from public.invoice_items where invoice_id=linked and wash_record_id=wash1)
       is distinct from 'Usługa dodatkowa — Ozonowanie kabiny'
    or (select cost from public.wash_records where wash_records.id=wash1) is distinct from 140
 then raise exception 'Incorrect settlement sync';end if;

 begin
  perform public.bill_delete_fleet_issued(r.id,r.revision-1);
  raise exception 'Stale deletion succeeded';
 exception when raise_exception then
  if sqlerrm not like 'Faktura została zmieniona.%' then raise;end if;
 end;
 update public.bill_invoices set send_attempt=gen_random_uuid() where bill_invoices.id=r.id;
 begin
  perform public.bill_delete_fleet_issued(r.id,r.revision);
  raise exception 'Deletion during KSeF attempt succeeded';
 exception when raise_exception then
  if sqlerrm not like 'Można usunąć tylko fakturę%' then raise;end if;
 end;
 update public.bill_invoices set send_attempt=null where bill_invoices.id=r.id;
 update public.invoices set status='paid',paid_at=now() where invoices.id=linked;
 begin
  perform public.bill_delete_fleet_issued(r.id,r.revision);
  raise exception 'Paid deletion succeeded';
 exception when raise_exception then
  if sqlerrm not like 'Faktura ma wpłatę,%' then raise;end if;
 end;
 update public.invoices set status='pending',paid_at=null where invoices.id=linked;
 select last_number into strict before_delete from public.bill_counters where bill_counters.period=to_char(issue_date,'YYYY-MM');
 perform public.bill_delete_fleet_issued(r.id,r.revision);
 perform public.bill_delete_fleet_issued(r.id,r.revision);
 if exists(select 1 from public.bill_invoices where bill_invoices.id=r.id)
    or exists(select 1 from public.invoices where invoices.id=linked)
    or exists(select 1 from public.invoice_items where invoice_id=linked)
    or exists(select 1 from public.bill_fleet_items where invoice_id=r.id)
    or (select last_number from public.bill_counters where bill_counters.period=to_char(issue_date,'YYYY-MM')) is distinct from before_delete
 then raise exception 'Deletion did not release the correct records';end if;
 perform public.bill_create_fleet_draft(replacement,u,company,null,period,array[wash1,wash2],
   jsonb_build_object('issueDate',issue_date,'lines','[{"name":"Test"}]'::jsonb),'{}',19000);
 if has_function_privilege('authenticated','public.bill_delete_fleet_issued(uuid,integer)','EXECUTE') then
  raise exception 'Client can bypass BILL';
 end if;
end $$;
rollback;
select 'Bill fleet edit, guards, deletion and redrafting passed' as result;
