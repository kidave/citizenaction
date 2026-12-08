-- Scope position slug uniqueness to governance organizations.
-- NULL governance_id values share one fallback namespace.
drop index if exists public.position_slug_uidx;

create unique index if not exists position_governance_slug_uidx
  on public.position (coalesce(governance_id::text, ''), slug);

create or replace function public.set_position_slug()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_base_slug text;
  v_slug text;
  v_counter integer := 1;
  v_scope text;
begin
  if tg_op = 'UPDATE'
     and new.name is not distinct from old.name
     and new.department is not distinct from old.department
     and new.governance_id is not distinct from old.governance_id
     and new.slug is not distinct from old.slug then
    return new;
  end if;

  v_base_slug := public.slugify(
    concat_ws(' ', nullif(btrim(new.name), ''), nullif(btrim(new.department), ''))
  );
  if v_base_slug = '' then
    v_base_slug := 'position';
  end if;

  v_scope := coalesce(new.governance_id::text, '');
  perform pg_advisory_xact_lock(hashtextextended(v_scope || ':' || v_base_slug, 0));

  v_slug := v_base_slug;
  while exists (
    select 1 from public.position p
    where p.slug = v_slug
      and p.governance_id is not distinct from new.governance_id
      and (tg_op = 'INSERT' or p.id <> new.id)
  ) loop
    v_slug := v_base_slug || '-' || v_counter;
    v_counter := v_counter + 1;
  end loop;

  new.slug := v_slug;
  return new;
end;
$$;

drop trigger if exists position_set_slug on public.position;
create trigger position_set_slug
before insert or update on public.position
for each row execute function public.set_position_slug();

update public.position set slug = null;

notify pgrst, 'reload schema';
