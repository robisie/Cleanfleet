-- Immutable history for wash orders, scheduling and completion. Existing rows
-- have no reconstructed past: their timeline starts with the next real edit.
create table public.cf_wash_record_history (
  id bigint generated always as identity primary key,
  wash_record_id uuid not null,
  company_id uuid not null,
  event_type text not null check (event_type in ('created','updated','deleted')),
  actor_id uuid,
  actor_name text not null,
  changed_at timestamptz not null default statement_timestamp(),
  changes jsonb not null check (jsonb_typeof(changes) = 'object')
);

create index cf_wash_record_history_record_idx
  on public.cf_wash_record_history (wash_record_id, changed_at, id);
create index cf_wash_record_history_company_idx
  on public.cf_wash_record_history (company_id, changed_at);

alter table public.cf_wash_record_history enable row level security;
create policy cf_wash_record_history_select on public.cf_wash_record_history
  for select to authenticated using (public.cf_user_has_company(company_id));
revoke all on public.cf_wash_record_history from public, anon, authenticated;
grant select on public.cf_wash_record_history to authenticated;

create function private.cf_log_wash_record_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous jsonb;
  current_row jsonb;
  delta jsonb;
  key_name text;
  display_name text;
begin
  if current_setting('cf.restore_in_progress', true) = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    current_row := to_jsonb(new);
    delta := jsonb_build_object('record', jsonb_build_object('old', null, 'new', current_row));
  elsif tg_op = 'DELETE' then
    previous := to_jsonb(old);
    delta := jsonb_build_object('record', jsonb_build_object('old', previous, 'new', null));
  else
    previous := to_jsonb(old);
    current_row := to_jsonb(new);
    delta := '{}'::jsonb;
    for key_name in select jsonb_object_keys(current_row) loop
      if previous -> key_name is distinct from current_row -> key_name then
        delta := delta || jsonb_build_object(key_name,
          jsonb_build_object('old', previous -> key_name, 'new', current_row -> key_name));
      end if;
    end loop;
    if delta = '{}'::jsonb then return new; end if;
  end if;

  select coalesce(nullif(p.full_name,''),nullif(u.raw_user_meta_data->>'full_name',''),
                  nullif(u.raw_user_meta_data->>'name',''),u.email,'Użytkownik')
    into display_name
    from auth.users u left join public.cf_employee_profiles p on p.user_id=u.id
    where u.id=auth.uid();
  insert into public.cf_wash_record_history
    (wash_record_id, company_id, event_type, actor_id, actor_name, changes)
  values
    (case when tg_op = 'DELETE' then old.id else new.id end,
     case when tg_op = 'DELETE' then old.company_id else new.company_id end,
     case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end,
     auth.uid(), coalesce(display_name,'System'), delta);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.cf_log_wash_record_change() from public, anon, authenticated;
create trigger cf_wash_record_history_trigger
  after insert or update or delete on public.wash_records
  for each row execute function private.cf_log_wash_record_change();

notify pgrst, 'reload schema';
