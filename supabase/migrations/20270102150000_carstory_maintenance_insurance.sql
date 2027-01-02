-- CarStory: records share the existing private vehicle and owner boundary.
create table public.carstory_service_records (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  vehicle_id uuid not null,
  kind text not null check (kind in ('service', 'inspection')),
  title text not null check (length(btrim(title)) between 1 and 120),
  performed_on date not null,
  odometer integer check (odometer between 0 and 99999999),
  provider text not null default '' check (length(provider) <= 120),
  cents integer not null default 0 check (cents between 0 and 999999999),
  notes text not null default '' check (length(notes) <= 4000),
  next_due_date date,
  next_due_odometer integer check (next_due_odometer between 0 and 99999999),
  next_done_on date,
  remind_days smallint not null default 14 check (remind_days between 0 and 365),
  revision uuid not null default gen_random_uuid(),
  unique (owner_id, id),
  unique (owner_id, vehicle_id, id),
  foreign key (owner_id, vehicle_id) references public.carstory_vehicles(owner_id, id) on delete cascade,
  check (next_due_odometer is null or odometer is null or next_due_odometer > odometer)
);

create table public.carstory_policies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  vehicle_id uuid not null,
  insurer text not null check (length(btrim(insurer)) between 1 and 120),
  policy_number text not null default '' check (length(policy_number) <= 120),
  coverage text not null check (coverage in ('OC', 'OC+AC', 'AC', 'INNE')),
  valid_from date not null,
  valid_to date not null,
  premium_cents integer not null default 0 check (premium_cents between 0 and 999999999),
  contact text not null default '' check (length(contact) <= 250),
  notes text not null default '' check (length(notes) <= 4000),
  remind_days smallint not null default 30 check (remind_days between 0 and 365),
  revision uuid not null default gen_random_uuid(),
  unique (owner_id, id),
  unique (owner_id, vehicle_id, id),
  foreign key (owner_id, vehicle_id) references public.carstory_vehicles(owner_id, id) on delete cascade,
  check (valid_to >= valid_from)
);

create table public.carstory_policy_installments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  policy_id uuid not null,
  due_date date not null,
  cents integer not null check (cents between 0 and 999999999),
  paid_on date,
  remind_days smallint not null default 7 check (remind_days between 0 and 365),
  revision uuid not null default gen_random_uuid(),
  foreign key (owner_id, policy_id) references public.carstory_policies(owner_id, id) on delete cascade
);

create table public.carstory_documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  vehicle_id uuid not null,
  service_id uuid,
  policy_id uuid,
  name text not null check (length(btrim(name)) between 1 and 200),
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  created_at timestamptz not null default now(),
  foreign key (owner_id, vehicle_id) references public.carstory_vehicles(owner_id, id) on delete cascade,
  foreign key (owner_id, vehicle_id, service_id) references public.carstory_service_records(owner_id, vehicle_id, id) on delete cascade,
  foreign key (owner_id, vehicle_id, policy_id) references public.carstory_policies(owner_id, vehicle_id, id) on delete cascade,
  check (service_id is null or policy_id is null),
  check (storage_path like owner_id::text || '/' || vehicle_id::text || '/%')
);

create index carstory_service_by_vehicle on public.carstory_service_records(owner_id, vehicle_id, performed_on desc);
create index carstory_policy_by_vehicle on public.carstory_policies(owner_id, vehicle_id, valid_to desc);
create index carstory_installments_by_policy on public.carstory_policy_installments(owner_id, policy_id, due_date);
create index carstory_documents_by_vehicle on public.carstory_documents(owner_id, vehicle_id);

create function public.carstory_touch_revision() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.revision := pg_catalog.gen_random_uuid();
  return new;
end;
$$;
revoke all on function public.carstory_touch_revision() from public, anon, authenticated;
create trigger carstory_service_revision before update on public.carstory_service_records
  for each row execute function public.carstory_touch_revision();
create trigger carstory_policy_revision before update on public.carstory_policies
  for each row execute function public.carstory_touch_revision();
create trigger carstory_installment_revision before update on public.carstory_policy_installments
  for each row execute function public.carstory_touch_revision();

alter table public.carstory_service_records enable row level security;
alter table public.carstory_policies enable row level security;
alter table public.carstory_policy_installments enable row level security;
alter table public.carstory_documents enable row level security;

revoke all on public.carstory_service_records, public.carstory_policies,
  public.carstory_policy_installments, public.carstory_documents from public, anon, authenticated;
grant select, insert (id, vehicle_id, kind, title, performed_on, odometer, provider, cents, notes, next_due_date, next_due_odometer, next_done_on, remind_days),
  update (kind, title, performed_on, odometer, provider, cents, notes, next_due_date, next_due_odometer, next_done_on, remind_days), delete
  on public.carstory_service_records to authenticated;
grant select, insert (id, vehicle_id, insurer, policy_number, coverage, valid_from, valid_to, premium_cents, contact, notes, remind_days),
  update (insurer, policy_number, coverage, valid_from, valid_to, premium_cents, contact, notes, remind_days), delete
  on public.carstory_policies to authenticated;
grant select, insert (id, policy_id, due_date, cents, paid_on, remind_days),
  update (due_date, cents, paid_on, remind_days), delete
  on public.carstory_policy_installments to authenticated;
grant select, insert (id, vehicle_id, service_id, policy_id, name, storage_path, mime_type), delete
  on public.carstory_documents to authenticated;

create policy carstory_service_owner on public.carstory_service_records for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.cf_is_admin()))
  with check (owner_id = (select auth.uid()) and (select public.cf_is_admin()));
create policy carstory_policy_owner on public.carstory_policies for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.cf_is_admin()))
  with check (owner_id = (select auth.uid()) and (select public.cf_is_admin()));
create policy carstory_installment_owner on public.carstory_policy_installments for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.cf_is_admin()))
  with check (owner_id = (select auth.uid()) and (select public.cf_is_admin()));
create policy carstory_document_owner on public.carstory_documents for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.cf_is_admin()))
  with check (owner_id = (select auth.uid()) and (select public.cf_is_admin()));

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('carstory-documents', 'carstory-documents', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy carstory_document_object_read on storage.objects for select to authenticated
  using (bucket_id = 'carstory-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.cf_is_admin()));
create policy carstory_document_object_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'carstory-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.cf_is_admin()));
create policy carstory_document_object_delete on storage.objects for delete to authenticated
  using (bucket_id = 'carstory-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.cf_is_admin()));
