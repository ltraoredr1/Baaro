-- BAARO : sécurisation et normalisation des hashtags vidéo.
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
begin
  if p_video_id is null then
    return;
  end if;

  -- Le service_role conserve son accès serveur.
  -- Tout utilisateur authentifié doit posséder la vidéo.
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

  -- Suppression et réinsertion dans la même transaction RPC.
  delete from public.video_hashtags
   where video_id = p_video_id;

  if p_text is null then
    return;
  end if;

  -- Lettres et chiffres Unicode, avec normalisation NFC.
  for t in
    select lower(normalize(m[1], NFC))
      from regexp_matches(
        p_text,
        '#([[:alnum:]_]{2,40})',
        'g'
      ) as m
  loop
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

commit;
