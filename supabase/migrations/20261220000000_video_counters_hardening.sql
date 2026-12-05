-- BAARO : un auteur ne peut plus fixer les compteurs ni le score de ses vidéos (rejouable)
begin;

-- SECURITY INVOKER volontaire : les déclencheurs de comptage (propriétaire) passent.
create or replace function public.protect_video_view_counters() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.views := 0; new.watch_ratio_sum := 0; new.watch_ratio_count := 0;
      new.likes := 0; new.comments_count := 0; new.shares_count := 0; new.saves_count := 0;
      new.recommendation_score := 0; new.completion_rate := 0; new.rewatch_rate := 0;
    else
      new.views := old.views;
      new.watch_ratio_sum := old.watch_ratio_sum;
      new.watch_ratio_count := old.watch_ratio_count;
      new.likes := old.likes;
      new.comments_count := old.comments_count;
      new.shares_count := old.shares_count;
      new.saves_count := old.saves_count;
      new.recommendation_score := old.recommendation_score;
      new.completion_rate := old.completion_rate;
      new.rewatch_rate := old.rewatch_rate;
    end if;
  end if;
  return new;
end $$;

commit;
