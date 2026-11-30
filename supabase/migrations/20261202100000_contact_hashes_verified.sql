-- BAARO — on n'est trouvable que par un numéro / e-mail vérifié du compte
begin;

-- Calcule les empreintes côté serveur (mêmes variantes que l'application)
create or replace function public.rebuild_contact_hashes(p_user uuid) returns void
language plpgsql security definer set search_path to 'public', 'auth' as $$
declare
  v_phone text; v_email text; v_cc text; v_local text;
  codes text[] := array['225','221','223','226','227','228','229','224','237','243','234','233','255','254','256',
    '27','20','212','213','216','218','249','251','33','1','44','49','34','39','351','32','41','7','86','91','81','82','55','52','61'];
begin
  select case when u.phone_confirmed_at is not null then regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') end,
         case when u.email_confirmed_at is not null then lower(trim(u.email)) end
    into v_phone, v_email from auth.users u where u.id = p_user;

  delete from contact_hashes where profile_id = p_user;
  if not exists (select 1 from profiles where id = p_user) then return; end if;

  if coalesce(v_email, '') <> '' then
    insert into contact_hashes (hash, profile_id, kind)
    values (encode(sha256(convert_to(v_email, 'UTF8')), 'hex'), p_user, 'email')
    on conflict (hash) do update set profile_id = excluded.profile_id, kind = excluded.kind;
  end if;

  if length(coalesce(v_phone, '')) >= 6 then
    -- formes internationales : le propriétaire vérifié le plus récent l'emporte
    insert into contact_hashes (hash, profile_id, kind)
    select encode(sha256(convert_to(v, 'UTF8')), 'hex'), p_user, 'phone'
      from unnest(array['+' || v_phone, v_phone]) v
    on conflict (hash) do update set profile_id = excluded.profile_id, kind = excluded.kind;

    -- formes locales (ambiguës entre pays) : jamais reprises à quelqu'un
    foreach v_cc in array codes loop
      if left(v_phone, length(v_cc)) = v_cc then
        v_local := substr(v_phone, length(v_cc) + 1);
        if length(v_local) >= 6 then
          insert into contact_hashes (hash, profile_id, kind)
          select encode(sha256(convert_to(v, 'UTF8')), 'hex'), p_user, 'phone'
            from unnest(array['0' || v_local, v_local]) v
          on conflict (hash) do nothing;
        end if;
      end if;
    end loop;
  end if;
end $$;
revoke all on function public.rebuild_contact_hashes(uuid) from public, anon, authenticated;

create or replace function public.register_my_contact_identifiers()
returns table(has_phone boolean, has_email boolean)
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  perform rebuild_contact_hashes(auth.uid());
  return query select
    exists (select 1 from contact_hashes c where c.profile_id = auth.uid() and c.kind = 'phone'),
    exists (select 1 from contact_hashes c where c.profile_id = auth.uid() and c.kind = 'email');
end $$;
revoke all on function public.register_my_contact_identifiers() from public, anon;
grant execute on function public.register_my_contact_identifiers() to authenticated;

-- Plus aucune écriture directe (la suppression de ses propres lignes reste permise)
revoke insert, update on public.contact_hashes from anon, authenticated;

-- Numéro ou e-mail changé : on recalcule pour ceux qui avaient accepté d'être trouvables
create or replace function public.on_auth_identifier_change() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from contact_hashes where profile_id = new.id) then
    perform rebuild_contact_hashes(new.id);
  end if;
  return new;
end $$;
drop trigger if exists contact_hashes_resync on auth.users;
create trigger contact_hashes_resync
  after update of phone, email, phone_confirmed_at, email_confirmed_at on auth.users
  for each row execute function public.on_auth_identifier_change();

-- Les anciennes lignes (non prouvées) sont remplacées par les identifiants vérifiés
do $$
declare ids uuid[]; i uuid;
begin
  select array_agg(distinct profile_id) into ids from public.contact_hashes;
  delete from public.contact_hashes;
  foreach i in array coalesce(ids, '{}') loop
    perform public.rebuild_contact_hashes(i);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
