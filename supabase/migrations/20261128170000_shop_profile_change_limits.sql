-- Boutique : photo modifiable tous les 6 mois, nom tous les 12 mois

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS name_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS logo_changed_at timestamptz;

CREATE OR REPLACE FUNCTION public.shops_limit_profile_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
begin
  -- Serveur et admins : aucune limite
  if auth.role() is distinct from 'authenticated'
     or exists (select 1 from profiles where id = auth.uid() and is_admin = true) then
    return new;
  end if;

  -- Les dates ne sont pas modifiables par le vendeur
  new.name_changed_at := old.name_changed_at;
  new.logo_changed_at := old.logo_changed_at;

  if new.name is distinct from old.name then
    if old.name_changed_at > now() - interval '1 year' then raise exception 'NAME_CHANGE_TOO_SOON'; end if;
    new.name_changed_at := now();
  end if;

  if new.logo_url is distinct from old.logo_url then
    if old.logo_changed_at > now() - interval '6 months' then raise exception 'LOGO_CHANGE_TOO_SOON'; end if;
    -- Le tout premier ajout d'une photo ne lance pas le délai
    if old.logo_url is not null then new.logo_changed_at := now(); end if;
  end if;

  return new;
end;
$$;

DROP TRIGGER IF EXISTS trg_shops_limit_profile_changes ON public.shops;
CREATE TRIGGER trg_shops_limit_profile_changes BEFORE UPDATE ON public.shops
  FOR EACH ROW EXECUTE FUNCTION public.shops_limit_profile_changes();
