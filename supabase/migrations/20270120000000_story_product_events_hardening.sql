-- Statistiques boutique des stories : le navigateur ne peut plus déclarer d'achat,
-- ni écrire un événement sur une story invisible ou un autre produit.
-- Les achats devront venir d'une fonction serveur liée à un paiement confirmé.
begin;

create or replace function public.record_story_product_event(
  p_story_id uuid,
  p_product_id text,
  p_event text,
  p_quantity integer default 1,
  p_order_id text default null
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return; end if;
  if p_event is null or p_event not in ('view', 'click', 'add_to_cart') then return; end if;
  if not public.can_view_story(p_story_id) then return; end if;
  if not exists (
    select 1 from public.stories s
    where s.id = p_story_id
      and s.author_id <> uid
      and s.product ->> 'id' = p_product_id
      and not coalesce(public.is_blocked(uid, s.author_id), false)
  ) then return; end if;
  if p_event = 'view' and exists (
    select 1 from public.story_product_events e
    where e.story_id = p_story_id and e.product_id = p_product_id
      and e.user_id = uid and e.event_type = 'view'
  ) then return; end if;
  insert into public.story_product_events (story_id, product_id, user_id, event_type, quantity)
  values (p_story_id, p_product_id, uid, p_event, 1);
end $$;

revoke all on function public.record_story_product_event(uuid, text, text, integer, text) from public, anon;
grant execute on function public.record_story_product_event(uuid, text, text, integer, text) to authenticated, service_role;

commit;
