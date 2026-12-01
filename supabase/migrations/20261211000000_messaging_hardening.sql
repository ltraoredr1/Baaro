-- BAARO — messagerie : temps réel, réactions, épingles (rejouable sans risque)
begin;

-- Changer de réaction échouait : aucune règle UPDATE
drop policy if exists "reactions_update_own" on public.message_reactions;
create policy "reactions_update_own" on public.message_reactions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Réagir / épingler : uniquement sur un message de ses propres conversations
drop policy if exists "reactions_participant_only" on public.message_reactions;
create policy "reactions_participant_only" on public.message_reactions as restrictive
  for insert to authenticated with check (exists (
    select 1 from public.messages m
     where m.id = message_reactions.message_id
       and m.conversation_id = message_reactions.conversation_id
       and auth.uid() in (m.sender_id, m.recipient_id)));

drop policy if exists "pins_participant_only" on public.message_pins;
create policy "pins_participant_only" on public.message_pins as restrictive
  for insert to authenticated with check (exists (
    select 1 from public.messages m
     where m.id = message_pins.message_id and auth.uid() in (m.sender_id, m.recipient_id)));

-- Temps réel des messages
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
