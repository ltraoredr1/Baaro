begin;

create or replace function public.companies_guard_billing()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if auth.role() is distinct from 'authenticated'
     or current_setting('baaro.billing', true) = 'on' then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    new.is_active := old.is_active;
    new.subscription_status := old.subscription_status;
    new.trial_ends_at := old.trial_ends_at;
    new.subscription_ends_at := old.subscription_ends_at;
  elsif exists (
    select 1 from public.companies where owner_id = new.owner_id
  ) then
    new.is_active := false;
    new.subscription_status := 'none';
    new.trial_ends_at := null;
    new.subscription_ends_at := null;
  else
    new.is_active := true;
    new.subscription_status := 'trial';
    new.trial_ends_at := now() + interval '2 years';
    new.subscription_ends_at := null;
  end if;

  return new;
end;
$$;

commit;
