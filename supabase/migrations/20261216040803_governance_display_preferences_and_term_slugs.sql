-- Governance display preferences, institutional term slugs and richer timeline rows.
alter table public.governance
  add column if not exists display_term boolean not null default false,
  add column if not exists display_department boolean not null default false,
  add column if not exists display_contact boolean not null default false,
  add column if not exists display_geography boolean not null default false,
  add column if not exists display_address boolean not null default false;

alter table public.governance_term add column if not exists slug text;

with normalized as (
  select id, governance_id, started_at,
         trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g')) as base_slug
  from public.governance_term
), ranked as (
  select id, base_slug,
         row_number() over (partition by governance_id, base_slug order by started_at, id) as duplicate_number
  from normalized
)
update public.governance_term term
set slug = case when ranked.base_slug = '' then 'term'
                when ranked.duplicate_number = 1 then ranked.base_slug
                else ranked.base_slug || '-' || ranked.duplicate_number::text end
from ranked
where ranked.id = term.id and (term.slug is null or btrim(term.slug) = '');

alter table public.governance_term alter column slug set not null;
create unique index if not exists governance_term_governance_slug_uidx
  on public.governance_term (governance_id, slug);

drop function public.get_position_timeline(uuid);
create function public.get_position_timeline(p_position_id uuid)
returns table(
  appointment_id uuid, person_id uuid, person_name text, person_image_url text,
  organization_id uuid, organization_name text, started_at date, ended_at date,
  is_vacant boolean, is_primary boolean, notes text, term_id uuid, term_name text,
  term_started_at date, term_ended_at date
)
language sql stable set search_path to public, pg_catalog
as $function$
  select pa.id, pa.person_id, pr.name, pr.image_url, pa.organization_id, og.name,
         pa.started_at, pa.ended_at, pa.is_vacant, pa.is_primary, pa.notes,
         gt.id, gt.name, gt.started_at, gt.ended_at
  from public.position_appointment pa
  left join public.person pr on pr.id = pa.person_id
  left join public.governance og on og.id = pa.organization_id
  left join public.governance_term gt on gt.id = pa.term_id
  where pa.position_id = p_position_id
  order by coalesce(pa.started_at, gt.started_at) desc nulls last, pa.id desc;
$function$;
grant execute on function public.get_position_timeline(uuid) to anon, authenticated, service_role;
revoke execute on function public.get_position_timeline(uuid) from public;
notify pgrst, 'reload schema';
