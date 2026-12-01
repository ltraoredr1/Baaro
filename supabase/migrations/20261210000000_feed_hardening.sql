-- BAARO — fil : visibilité, compteurs protégés, modération, suggestions (rejouable)
begin;

-- Un auteur ne peut modifier que son texte (plus de compteurs falsifiés)
revoke update on public.posts from anon, authenticated;
grant update (text) on public.posts to authenticated;

-- Commentaires, sondages et réactions suivent la visibilité de la publication
-- (les règles de lecture de posts s'appliquent à la sous-requête)
do $$
declare t text;
begin
  foreach t in array array['comments', 'polls'] loop
    execute format('drop policy if exists %I on public.%I', t || '_follow_post_visibility', t);
    execute format('create policy %I on public.%I as restrictive for select to anon, authenticated
      using (exists (select 1 from public.posts p where p.id = %I.post_id))',
      t || '_follow_post_visibility', t, t);
  end loop;
  foreach t in array array['comments', 'post_likes', 'post_reposts', 'post_shares', 'post_bookmarks'] loop
    execute format('drop policy if exists %I on public.%I', t || '_visible_post_only', t);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated
      with check (exists (select 1 from public.posts p where p.id = %I.post_id))',
      t || '_visible_post_only', t, t);
  end loop;
end $$;

drop policy if exists "comments_post_owner_delete" on public.comments;
create policy "comments_post_owner_delete" on public.comments for delete to authenticated
  using (exists (select 1 from public.posts p where p.id = comments.post_id and p.author_id = auth.uid()));

-- « Comptes à découvrir » : fonction absente des migrations
do $$
begin
  if to_regprocedure('public.get_social_suggestions(integer)') is null then
    execute $f$
      create function public.get_social_suggestions(p_limit integer default 6)
      returns table(id uuid, full_name text, handle text, avatar_url text)
      language sql stable security definer set search_path to 'public' as $q$
        select p.id, p.display_name, p.handle, p.avatar_url
          from profiles p
          left join follows f on f.followed_id = p.id and f.status = 'accepted'
         where auth.uid() is not null and p.id <> auth.uid()
           and not p.restricted and not p.is_private
           and not exists (select 1 from follows x where x.follower_id = auth.uid() and x.followed_id = p.id)
           and not coalesce(public.is_blocked(auth.uid(), p.id), false)
         group by p.id
         order by count(f.follower_id) desc, p.id
         limit least(greatest(coalesce(p_limit, 6), 1), 20);
      $q$
    $f$;
    revoke all on function public.get_social_suggestions(integer) from public, anon;
    grant execute on function public.get_social_suggestions(integer) to authenticated, service_role;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
