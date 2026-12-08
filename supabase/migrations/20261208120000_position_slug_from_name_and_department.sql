-- Position slugs are derived from the position name and department.
-- The trigger is the single source of truth for inserts and edits; the unique
-- index protects the invariant across all write paths and concurrent requests.

create or replace function public.set_position_slug()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_base_slug text;
  v_slug text;
  v_counter integer := 1;
begin
  if tg_op = 'UPDATE'
     and new.name is not distinct from old.name
     and new.department is not distinct from old.department
     and new.slug is not distinct from old.slug then
    return new;
  end if;

  v_base_slug := public.slugify(
    concat_ws(' ', nullif(btrim(new.name), ''), nullif(btrim(new.department), ''))
  );
  if v_base_slug = '' then
    v_base_slug := 'position';
  end if;

  -- Serialize generation for the same base slug so concurrent writes cannot
  -- choose the same suffix. The unique index remains the final safeguard.
  perform pg_advisory_xact_lock(hashtextextended(v_base_slug, 0));

  v_slug := v_base_slug;
  while exists (
    select 1
    from public.position p
    where p.slug = v_slug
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
before insert or update
on public.position
for each row
execute function public.set_position_slug();

-- Normalize existing rows through the same trigger before adding uniqueness.
update public.position set slug = null;

create unique index if not exists position_slug_uidx
  on public.position (slug);

notify pgrst, 'reload schema';
