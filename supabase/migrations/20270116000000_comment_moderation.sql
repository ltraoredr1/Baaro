-- Modération des commentaires signalés, réservée aux administrateurs (rejouable).
begin;

alter table public.comment_reports add column if not exists resolved_at timestamptz;

-- Un membre ne peut pas créer un signalement déjà « traité ».
revoke insert on public.comment_reports from authenticated;
grant insert (comment_id, video_comment_id, reporter_id, reason) on public.comment_reports to authenticated;

create index if not exists comment_reports_pending_idx
  on public.comment_reports (created_at desc) where resolved_at is null;

-- Journal des décisions : écrit et lu uniquement par le serveur.
create table if not exists public.comment_moderation_log (
  id uuid primary key default gen_random_uuid(),
  moderator_id uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('post', 'video')),
  comment_id uuid not null,
  author_id uuid references auth.users(id) on delete set null,
  content text,
  action text not null check (action in ('delete', 'dismiss')),
  created_at timestamptz not null default now()
);

alter table public.comment_moderation_log enable row level security;
revoke all on public.comment_moderation_log from public, anon, authenticated;
grant all on public.comment_moderation_log to service_role;

create or replace function public.admin_list_comment_reports(p_limit integer default 100)
returns table (
  kind text, comment_id uuid, content_id uuid, content text, audio_url text,
  author_id uuid, author_name text, author_handle text,
  report_count bigint, reasons text[], last_reported_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_baaro_admin() then
    raise exception 'Accès réservé aux administrateurs.' using errcode = '42501';
  end if;

  return query
    select 'post'::text, c.id, c.post_id, c.text::text, null::text,
           c.author_id, p.display_name::text, p.handle::text,
           count(*), array_agg(distinct r.reason), max(r.created_at)
      from public.comment_reports r
      join public.comments c on c.id = r.comment_id
      left join public.profiles p on p.id = c.author_id
     where r.resolved_at is null
     group by c.id, p.display_name, p.handle
    union all
    select 'video'::text, c.id, c.video_id, c.content::text, c.audio_url::text,
           c.author_id, p.display_name::text, p.handle::text,
           count(*), array_agg(distinct r.reason), max(r.created_at)
      from public.comment_reports r
      join public.video_comments c on c.id = r.video_comment_id
      left join public.profiles p on p.id = c.author_id
     where r.resolved_at is null
     group by c.id, p.display_name, p.handle
    order by 9 desc, 11 desc
    limit least(greatest(p_limit, 1), 200);
end;
$$;

revoke all on function public.admin_list_comment_reports(integer) from public, anon;
grant execute on function public.admin_list_comment_reports(integer) to authenticated;

commit;
