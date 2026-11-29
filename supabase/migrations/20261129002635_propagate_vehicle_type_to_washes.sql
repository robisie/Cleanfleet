create function private.cf_propagate_vehicle_type()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A vehicle editor may change the type only for washes belonging to that vehicle and company.
  if auth.uid() is not null and not coalesce(public.cf_user_has_company(old.company_id), false) then
    raise insufficient_privilege using message = 'Brak dostępu do pojazdu w tej firmie.';
  end if;

  update public.wash_records
  set type = new.type
  where company_id = old.company_id
    and plate = old.plate
    and type is distinct from new.type;

  return new;
end;
$$;

revoke all on function private.cf_propagate_vehicle_type() from public, anon, authenticated;

create trigger cf_propagate_vehicle_type
after update of type on public.vehicles
for each row
when (old.type is distinct from new.type and old.company_id = new.company_id)
execute function private.cf_propagate_vehicle_type();
