-- Badge "Vérifiée" et modération : réservés aux admins
CREATE OR REPLACE FUNCTION public.shops_protect_verification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
begin
  if auth.role() is distinct from 'authenticated'
     or exists (select 1 from profiles where id = auth.uid() and is_admin = true) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.is_verified := false;
    new.verified_at := null;
    new.moderation_status := 'pending';
    new.moderation_reason := null;
    new.moderated_at := null;
  else
    new.is_verified := old.is_verified;
    new.verified_at := old.verified_at;
    new.moderation_status := old.moderation_status;
    new.moderation_reason := old.moderation_reason;
    new.moderated_at := old.moderated_at;
  end if;
  return new;
end;
$$;

DROP TRIGGER IF EXISTS trg_shops_protect_verification ON public.shops;
CREATE TRIGGER trg_shops_protect_verification BEFORE INSERT OR UPDATE ON public.shops
  FOR EACH ROW EXECUTE FUNCTION public.shops_protect_verification();
