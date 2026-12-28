-- BAARO : hashtags vidéo robustes
-- limite 15 tags + index
-- conserve [[:alnum:]_] (Postgres n'accepte pas \p{})
begin;

create or replace function public.register_video_hashtags(
  p_video_id uuid,
  p_text text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_author_id uuid;
  t text;
  cnt int := 0;
begin
  if p_video_id is null then
    return;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is null then
      raise exception 'AUTH_REQUIRED'
        using errcode = '42501';
    end if;

    select v.author_id
      into v_author_id
      from public.videos v
     where v.id = p_video_id
     for update;

    if not found or v_author_id is distinct from auth.uid() then
      raise exception 'VIDEO_NOT_OWNED'
        using errcode = '42501';
    end if;
  end if;

  delete from public.video_hashtags
   where video_id = p_video_id;

  if p_text is null or length(btrim(p_text)) = 0 then
    return;
  end if;

  for t in
    select lower(normalize(m[1], NFC))
      from regexp_matches(
        p_text,
        '#([[:alnum:]_]{2,40})',
        'g'
      ) as m
  loop
    cnt := cnt + 1;
    exit when cnt > 15;

    insert into public.video_hashtags (video_id, tag)
    values (p_video_id, t)
    on conflict (video_id, tag) do nothing;
  end loop;
end;
$$;

revoke all on function public.register_video_hashtags(uuid, text)
  from public, anon;

grant execute on function public.register_video_hashtags(uuid, text)
  to authenticated, service_role;

create index if not exists idx_video_hashtags_tag
  on public.video_hashtags (tag);

commit;
