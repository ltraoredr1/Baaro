-- Double protection côté serveur.
-- Une personne qui l'a activée doit avoir donné son code (aal2) pour lire ou écrire.
-- Les autres comptes ne changent pas.
-- ANNULER en cas de problème :
--   alter role authenticator reset pgrst.db_pre_request;
--   notify pgrst, 'reload config';
begin;

create or replace function public.require_second_key()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if claims ->> 'role' = 'authenticated'
     and coalesce(claims ->> 'aal', 'aal1') <> 'aal2'
     and exists (
       select 1 from auth.mfa_factors f
       where f.user_id = (claims ->> 'sub')::uuid
         and f.factor_type = 'totp'
         and f.status = 'verified'
     )
  then
    raise exception 'MFA_REQUIRED' using errcode = '42501';
  end if;
end $$;

revoke all on function public.require_second_key() from public;
grant execute on function public.require_second_key() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'public.require_second_key';

commit;

notify pgrst, 'reload config';
