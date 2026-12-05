-- Internal assignment is separate from the immutable fiscal payload.
alter table public.bill_invoices add column investment_link jsonb;
create table public.bill_investment_link_history (
 id bigint generated always as identity primary key,
 invoice_id uuid not null references public.bill_invoices(id),
 actor_id uuid not null references auth.users(id),
 previous_link jsonb, new_link jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.bill_investment_link_history enable row level security;
revoke all on public.bill_investment_link_history from public, anon, authenticated;
grant select,insert on public.bill_investment_link_history to service_role;
create function public.bill_set_investment_link(p_invoice uuid,p_owner uuid,p_revision integer,p_link jsonb)
returns public.bill_invoices language plpgsql security invoker set search_path='' as $$
declare r public.bill_invoices; previous jsonb;
begin
 select * into r from public.bill_invoices where id=p_invoice and creator_id=p_owner for update;
 if not found or r.number is null or r.status='draft' or r.revision is distinct from p_revision then
  raise exception 'Faktura niedostępna lub zmieniona. Odśwież dane.';
 end if;
 if not exists(select 1 from public.user_roles where user_id=p_owner and role='admin') then raise exception 'Brak uprawnień.'; end if;
 previous := coalesce(r.investment_link,r.payload->'source','{}'::jsonb);
 if p_link = previous then return r; end if;
 if jsonb_typeof(p_link) is distinct from 'object' or (p_link <> '{}'::jsonb and (
   coalesce(p_link->>'app','') not in ('robisie','cleanfleet','billing') or
   coalesce(p_link->>'id','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' or
   p_link <> jsonb_build_object('app',p_link->>'app','id',p_link->>'id'))) then raise exception 'Nieprawidłowe powiązanie.'; end if;
 if p_link->>'app'='robisie' and not exists(select 1 from public.rs_projects where id=(p_link->>'id')::uuid and owner_id=p_owner) then raise exception 'Nie znaleziono inwestycji.'; end if;
 if p_link->>'app'='cleanfleet' and not exists(select 1 from public.companies where id=(p_link->>'id')::uuid) then raise exception 'Nie znaleziono firmy.'; end if;
 if p_link->>'app'='billing' and not exists(select 1 from public.billing_companies where id=(p_link->>'id')::uuid) then raise exception 'Nie znaleziono spółki.'; end if;
 if r.status in ('sending','pending','uncertain') then raise exception 'Najpierw zakończ sprawdzanie statusu wysyłki.'; end if;
 if r.payload#>>'{source,fleetId}' is not null or r.payload#>>'{source,stageId}' is not null or
  coalesce(r.payload->>'documentType','standard') <> 'standard' or nullif(r.payload->'correction','null'::jsonb) is not null or
  exists(select 1 from public.bill_invoices b where b.payload#>>'{correction,originalId}'=r.id::text) or
  exists(select 1 from public.rs_projects p where p.owner_id=p_owner and (p.payload->'invoiceSettlements') @> jsonb_build_array(jsonb_build_object('id',r.id))) or
  exists(select 1 from public.rs_ksef_links k where k.owner_id=p_owner and k.kind='sales' and (k.ksef_number=r.ksef_number or k.document->>'id'=r.id::text)) then
  raise exception 'Faktura ma istniejące rozliczenie, etap, korektę lub powiązanie KSeF. Zmiana wymaga osobnego bezpiecznego rozliczenia.';
 end if;
 insert into public.bill_investment_link_history(invoice_id,actor_id,previous_link,new_link) values(r.id,p_owner,previous,p_link);
 update public.bill_invoices set investment_link=p_link,revision=revision+1 where id=r.id returning * into r;
 return r;
end $$;
revoke all on function public.bill_set_investment_link(uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.bill_set_investment_link(uuid,uuid,integer,jsonb) to service_role;

-- Verify new or edited settlements against the linked sales document.
create or replace function private.rs_verify_sales_invoice_settlements()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  settlement jsonb;
  invoice_id uuid;
  invoice_payload jsonb;
  invoice_number text;
  document_amount numeric;
  document_currency text;
  previous_settlements jsonb := '[]'::jsonb;
begin
  if tg_op = 'UPDATE' then
    previous_settlements := coalesce(old.payload->'invoiceSettlements', '[]'::jsonb);
  end if;
  for settlement in
    select s.value
    from jsonb_array_elements(coalesce(new.payload->'invoiceSettlements', '[]'::jsonb)) s
    where not exists (select 1 from jsonb_array_elements(previous_settlements) prior where prior.value = s.value)
  loop
    if auth.uid() is not null and (auth.uid() is distinct from new.owner_id or not public.cf_is_admin()) then
      raise exception 'Brak uprawnień do rozliczeń inwestycji.';
    end if;
    if coalesce(settlement->>'id', '') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
      raise exception 'Nieprawidłowy identyfikator faktury sprzedażowej.';
    end if;
    invoice_id := (settlement->>'id')::uuid;

    select b.payload, b.number into invoice_payload, invoice_number
    from public.bill_invoices b
    where b.id = invoice_id and b.creator_id = new.owner_id
      and b.status <> 'draft' and b.number is not null
      and (
        (coalesce(b.investment_link,b.payload->'source')->>'app' = 'robisie' and coalesce(b.investment_link,b.payload->'source')->>'id' = new.id::text)
        or exists (
          select 1 from public.rs_ksef_links k
          where k.ksef_number = b.ksef_number and k.project_id = new.id
            and k.owner_id = new.owner_id and k.kind = 'sales'
            and k.document->>'id' = invoice_id::text
            and not coalesce((k.document->>'referenceOnly')::boolean, false)
        )
      );

    if found then
      if nullif(invoice_payload->'correction', 'null'::jsonb) is not null then
        raise exception 'Korekta wymaga osobnego rozliczenia.';
      end if;
      document_currency := invoice_payload->>'currency';
      -- BILL rounds the gross line and each percentage discount separately in cents.
      if invoice_payload->>'documentType' = 'advance' then
        document_amount := replace(invoice_payload->>'advanceAmount', ',', '.')::numeric;
      else
        select sum(line_cents - round(line_cents * discount_percent / 100)) / 100
        into document_amount
        from jsonb_array_elements(invoice_payload->'lines') item
        cross join lateral (
          select round(replace(item->>'qty', ',', '.')::numeric *
                       replace(item->>'price', ',', '.')::numeric * 100)
                 - coalesce(nullif(replace(btrim(item->>'discount'), ',', '.'), ''), '0')::numeric * 100 as line_cents,
                 coalesce(nullif(replace(btrim(invoice_payload->>'globalDiscount'), ',', '.'), ''), '0')::numeric as discount_percent
        ) amounts;
        if invoice_payload->>'documentType' = 'final' then
          document_amount := document_amount - (
            select coalesce(sum(replace(a->>'amount', ',', '.')::numeric), 0)
            from jsonb_array_elements(invoice_payload->'advances') a
          );
        end if;
      end if;
    else
      select (k.document->>'grossAmount')::numeric, k.document->>'number', k.document#>>'{payload,currency}'
      into document_amount, invoice_number, document_currency
      from public.rs_ksef_links k
      where k.project_id = new.id and k.owner_id = new.owner_id and k.kind = 'sales'
        and k.document->>'id' = invoice_id::text
        and not coalesce((k.document->>'referenceOnly')::boolean, false)
        and not exists (select 1 from public.bill_invoices b where b.id = invoice_id);
    end if;

    if document_currency is distinct from 'PLN' or invoice_number is null
       or invoice_number is distinct from settlement->>'number'
       or document_amount is null or document_amount < 0
       or document_amount::text in ('NaN','Infinity','-Infinity')
       or document_amount is distinct from (settlement->>'total')::numeric then
      raise exception 'Rozliczenie musi mieć numer i kwotę z faktury sprzedażowej w PLN przypisanej do tej inwestycji.';
    end if;
  end loop;
  return new;
end;
$$;

