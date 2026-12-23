-- Bill fiscal tables stay service-only. The authenticated Edge Function checks
-- the caller, then this invoker RPC commits both internal links atomically.
create function public.bill_assign_robisie_sale(p_owner uuid,p_invoice uuid,p_revision integer,p_project uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 b public.bill_invoices; k public.rs_ksef_links; previous jsonb; target jsonb;
 normalized jsonb; parsed record; reference_only boolean;
begin
 if p_owner is null or not exists(select 1 from public.user_roles where user_id=p_owner and role='admin') then raise exception 'Brak uprawnień.';end if;
 -- Same lock order as KSeF assignment: invoice-number lock, project, Bill row.
 select * into b from public.bill_invoices where id=p_invoice and creator_id=p_owner;
 if not found or b.status<>'accepted' or b.number is null or b.ksef_number is null then raise exception 'Nie znaleziono własnej faktury przyjętej w KSeF.';end if;
 perform pg_advisory_xact_lock(hashtextextended(b.ksef_number,0));
 perform 1 from public.rs_projects where id=p_project and owner_id=p_owner for update;
 if not found then raise exception 'Nie znaleziono inwestycji.';end if;
 select * into b from public.bill_invoices where id=p_invoice and creator_id=p_owner for update;
 if not found or b.status<>'accepted' or b.number is null or b.ksef_number is null or b.revision is distinct from p_revision then raise exception 'Faktura zmieniła się. Odśwież dane.';end if;
 target:=jsonb_build_object('app','robisie','id',p_project);
 previous:=coalesce(b.investment_link,b.payload->'source','{}'::jsonb);
 if coalesce(previous->>'app','') in ('robisie','cleanfleet','billing') and (previous->>'app'<>'robisie' or previous->>'id' is distinct from p_project::text) then
  raise exception 'Faktura jest przypisana do innej inwestycji. Najpierw potwierdź zmianę istniejących powiązań w Billu.';
 end if;
 if (b.payload#>>'{source,stageId}' is not null or b.payload#>>'{source,fleetId}' is not null) and (b.payload#>>'{source,app}' is distinct from 'robisie' or b.payload#>>'{source,id}' is distinct from p_project::text) then raise exception 'Faktura ma przypisany etap lub realizację innej inwestycji.';end if;
 select * into k from public.rs_ksef_links where ksef_number=b.ksef_number for update;
 if found and (k.owner_id<>p_owner or k.project_id<>p_project or k.kind<>'sales' or k.document->>'id' is distinct from b.id::text or nullif(k.document->>'sourceBillId','') is not null and k.document->>'sourceBillId'<>b.id::text) then
  raise exception 'Dokument KSeF ma inne przypisanie. Najpierw sprawdź i potwierdź jego zmianę.';
 end if;
 if exists(select 1 from public.rs_projects p where p.owner_id=p_owner and p.id<>p_project and exists(select 1 from jsonb_array_elements(coalesce(p.payload->'invoiceSettlements','[]'::jsonb)) s where s->>'id'=b.id::text)) then raise exception 'Faktura ma rozliczenia w innej inwestycji. Najpierw odepnij przypisane zakupy i wpłaty.';end if;
 if b.xml is null or length(b.xml)>10000000 or b.xml~*'<!DOCTYPE|<!ENTITY' then raise exception 'Brak prawidłowego XML przyjętej faktury.';end if;
 select * into parsed from xmltable('/*[local-name()="Faktura"]' passing xmlparse(document b.xml) columns
  number text path '*[local-name()="Fa"]/*[local-name()="P_2"]',
  gross numeric path '*[local-name()="Fa"]/*[local-name()="P_15"]',
  currency text path '*[local-name()="Fa"]/*[local-name()="KodWaluty"]',
  invoice_type text path '*[local-name()="Fa"]/*[local-name()="RodzajFaktury"]',
  seller_nip text path '*[local-name()="Podmiot1"]/*[local-name()="DaneIdentyfikacyjne"]/*[local-name()="NIP"]'
 );
 if parsed.number is distinct from b.number or parsed.gross is null or parsed.gross::text in ('NaN','Infinity','-Infinity') or parsed.currency is distinct from b.payload->>'currency' or parsed.seller_nip is distinct from '6351861297' or parsed.seller_nip is distinct from left(b.ksef_number,10) then raise exception 'Dane XML nie zgadzają się z fakturą sprzedażową w Billu.';end if;
 reference_only:=parsed.currency<>'PLN' or parsed.gross<0 or coalesce(parsed.invoice_type,'') like 'KOR%' or nullif(b.payload->'correction','null'::jsonb) is not null;
 if k.ksef_number is null then
  normalized:=jsonb_build_object('id',b.id,'number',b.number,'status',b.status,'ksef_number',b.ksef_number,'originKind','sales','externalKsef',true,'sourceBillId',b.id,'referenceOnly',reference_only,'payload',b.payload||jsonb_build_object('source',target),'grossAmount',parsed.gross);
  insert into public.rs_ksef_links(ksef_number,project_id,owner_id,kind,document,items) values(b.ksef_number,p_project,p_owner,'sales',normalized,coalesce(b.payload->'lines','[]'::jsonb)) returning * into k;
 end if;
 if previous->>'app' is distinct from 'robisie' or previous->>'id' is distinct from p_project::text then
  insert into public.bill_investment_link_history(invoice_id,actor_id,previous_link,new_link) values(b.id,p_owner,previous,target);
  update public.bill_invoices set investment_link=target,revision=revision+1 where id=b.id returning * into b;
 end if;
 return jsonb_build_object('link',to_jsonb(k),'invoice',to_jsonb(b)-'xml');
end;
$$;
revoke all on function public.bill_assign_robisie_sale(uuid,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.bill_assign_robisie_sale(uuid,uuid,integer,uuid) to service_role;
