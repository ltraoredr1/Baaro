-- Ventes attribuées aux stories, uniquement côté serveur.
-- Une commande payée (ou livrée, paiement à la remise) est rattachée au dernier
-- clic / ajout au panier de l'acheteur dans les 3 jours précédant la commande.
begin;

create or replace function public.attribute_story_sales() returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.payment_status in ('refunded') or new.status = 'cancelled' then
    delete from public.story_product_events
    where order_id = new.id::text and event_type = 'purchase';
  elsif new.payment_status = 'paid' or new.status = 'delivered' then
    insert into public.story_product_events (story_id, product_id, user_id, event_type, quantity, order_id)
    select last_touch.story_id, items.product_id, new.buyer_id, 'purchase', items.quantity, new.id::text
    from (
      select oi.product_id::text as product_id, sum(oi.quantity)::integer as quantity
      from public.order_items oi
      where oi.order_id = new.id and oi.product_id is not null
      group by oi.product_id
    ) items
    cross join lateral (
      select e.story_id
      from public.story_product_events e
      where e.user_id = new.buyer_id
        and e.product_id = items.product_id
        and e.event_type in ('click', 'add_to_cart')
        and e.created_at between new.created_at - interval '3 days' and new.created_at
      order by e.created_at desc
      limit 1
    ) last_touch
    on conflict do nothing;
  end if;
  return new;
exception when others then
  -- Une statistique ne doit jamais bloquer un paiement ou une commande.
  raise warning 'attribute_story_sales: %', sqlerrm;
  return new;
end $$;

revoke all on function public.attribute_story_sales() from public, anon, authenticated;

drop trigger if exists trg_attribute_story_sales on public.orders;
create trigger trg_attribute_story_sales
after update of status, payment_status on public.orders
for each row
when (old.status is distinct from new.status or old.payment_status is distinct from new.payment_status)
execute function public.attribute_story_sales();

commit;
