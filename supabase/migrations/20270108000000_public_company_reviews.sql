-- Les avis entreprise sont visibles publiquement; l'identifiant privé du membre ne l'est pas.
begin;

revoke select on table public.company_reviews from anon;
grant select (id, company_id, rating, comment, created_at)
  on table public.company_reviews to anon;

drop policy if exists "company_reviews_public_read" on public.company_reviews;
create policy "company_reviews_public_read"
  on public.company_reviews for select to anon
  using (true);

commit;
