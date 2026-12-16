-- Governance terms are public institutional reference data.
grant select on table public.governance_term to anon, authenticated;
do $policy$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='governance_term' and policyname='Governance terms are publicly readable') then
    create policy "Governance terms are publicly readable" on public.governance_term for select to anon, authenticated using (true);
  end if;
end;
$policy$;
notify pgrst, 'reload schema';
