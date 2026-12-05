-- Run only against an isolated database with the migration applied.
begin;
do $$
declare
  owner uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  doc uuid := gen_random_uuid();
  original jsonb := '{"documentType":"standard","currency":"PLN","lines":[{"qty":"1","price":"100"}]}'::jsonb;
  link jsonb;
  saved public.bill_invoices;
begin
  insert into auth.users(id) values(owner);
  insert into public.user_roles(user_id,role) values(owner,'admin');
  insert into public.rs_projects(id,owner_id,contract_number,year,month,serial,payload)
    values(project,owner,'QA-'||project,2099,12,2147483647,'{}');
  insert into public.bill_invoices(id,creator_id,number,payload,status,xml)
    values(doc,owner,'QA internal assignment',original,'issued','QA XML');
  link := jsonb_build_object('app','robisie','id',project);
  saved := public.bill_set_investment_link(doc,owner,1,link);
  if saved.investment_link is distinct from link or saved.payload is distinct from original
     or saved.number <> 'QA internal assignment' or saved.xml <> 'QA XML' or saved.revision <> 2 then
    raise exception 'QA assignment altered original document or failed to save';
  end if;
  begin
    perform public.bill_set_investment_link(doc,owner,1,'{}');
    raise exception 'QA stale revision accepted';
  exception when raise_exception then
    if sqlerrm not like 'Faktura niedostępna%' then raise; end if;
  end;
  saved := public.bill_set_investment_link(doc,owner,2,'{}');
  if saved.investment_link <> '{}' or saved.payload is distinct from original then
    raise exception 'QA unlink did not preserve original';
  end if;
  saved := public.bill_set_investment_link(doc,owner,3,link);
  update public.rs_projects set payload=jsonb_build_object('invoiceSettlements',
    jsonb_build_array(jsonb_build_object('id',doc,'number',saved.number,'total',100))) where id=project;
  begin
    perform public.bill_set_investment_link(doc,owner,4,'{}');
    raise exception 'QA existing settlement was detached';
  exception when raise_exception then
    if sqlerrm not like 'Faktura ma istniejące rozliczenie%' then raise; end if;
  end;
  if (select count(*) from public.bill_investment_link_history where invoice_id=doc) <> 3 then
    raise exception 'QA incorrect history';
  end if;
end $$;
rollback;
