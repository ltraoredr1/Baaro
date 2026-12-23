-- BAARO fil : épingle utilisable, mention « Modifiée » persistante (rejouable)
begin;

grant update (is_pinned) on public.posts to authenticated;

create or replace function public.posts_touch_edited_at()
returns trigger language plpgsql set search_path to 'pg_catalog' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists posts_touch_edited_at on public.posts;
create trigger posts_touch_edited_at before update of text on public.posts
  for each row when (old.text is distinct from new.text)
  execute function public.posts_touch_edited_at();

drop function if exists public.get_visible_feed_posts(timestamptz, uuid, integer, uuid, uuid);
CREATE FUNCTION "public"."get_visible_feed_posts"("p_cursor_created_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_cursor_id" "uuid" DEFAULT NULL::"uuid", "p_page_size" integer DEFAULT 30, "p_author_id" "uuid" DEFAULT NULL::"uuid", "p_post_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("id" "uuid", "text" "text", "media_url" "text", "media_type" "text", "media_urls" "jsonb", "created_at" timestamp with time zone, "author_id" "uuid", "audience" "text", "likes_count" integer, "reposts_count" integer, "comments_count" integer, "views_count" integer, "is_shadow" boolean, "shadow_village" "text", "profiles" "jsonb", "is_pinned" boolean, "updated_at" timestamp with time zone)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'pg_catalog', 'public'
    AS $$
  SELECT
    p.id,
    p.text,
    p.media_url,
    p.media_type,
    p.media_urls,
    p.created_at,
    CASE WHEN p.is_shadow IS TRUE AND p.author_id IS DISTINCT FROM auth.uid() THEN NULL ELSE p.author_id END,
    p.audience,
    p.likes_count,
    p.reposts_count,
    p.comments_count,
    p.views_count,
    p.is_shadow,
    p.shadow_village,
    CASE WHEN p.is_shadow IS TRUE THEN NULL ELSE
      (SELECT jsonb_build_object(
        'display_name', pr.display_name,
        'handle', pr.handle,
        'flag', pr.flag,
        'avatar_url', pr.avatar_url
      ) FROM public.profiles AS pr WHERE pr.id = p.author_id)
    END,
    p.is_pinned,
    p.updated_at
  FROM public.posts AS p
  WHERE public.can_view_post(p.author_id, p.audience)
    AND NOT COALESCE(public.is_blocked(auth.uid(), p.author_id), false)
    AND (p_author_id IS NULL OR p.author_id = p_author_id)
    AND (p_author_id IS NULL OR p.is_shadow IS NOT TRUE OR p.author_id = auth.uid())
    AND (p_post_id IS NULL OR p.id = p_post_id)
    AND (
      p_cursor_created_at IS NULL
      OR p.created_at < p_cursor_created_at
      OR (p.created_at = p_cursor_created_at AND p_cursor_id IS NOT NULL AND p.id < p_cursor_id)
    )
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT LEAST(GREATEST(COALESCE(p_page_size, 30), 1), 100);
$$;

revoke all on function public.get_visible_feed_posts(timestamptz, uuid, integer, uuid, uuid) from public;
grant execute on function public.get_visible_feed_posts(timestamptz, uuid, integer, uuid, uuid) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
