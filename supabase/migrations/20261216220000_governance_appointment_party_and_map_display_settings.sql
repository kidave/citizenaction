alter table public.governance
  add column if not exists display_position boolean not null default false,
  add column if not exists display_boundary boolean not null default false,
  add column if not exists display_appointment_political_party boolean not null default false;

alter table public.position
  add column if not exists is_vacant boolean not null default false;

alter table public.position_appointment
  add column if not exists political_party_id uuid references public.governance(id) on delete set null;

create index if not exists position_appointment_political_party_id_idx
  on public.position_appointment(political_party_id);

create or replace function public.validate_position_appointment_political_party()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.political_party_id is not null and not exists (
    select 1 from public.governance g
    where g.id = new.political_party_id and g.type::text = 'political_party'
  ) then
    raise exception 'Political party reference must point to a political_party governance organization';
  end if;
  return new;
end;
$$;

drop trigger if exists position_appointment_validate_political_party on public.position_appointment;
create trigger position_appointment_validate_political_party
before insert or update of political_party_id on public.position_appointment
for each row execute function public.validate_position_appointment_political_party();

create or replace function public.update_governance_display_settings(
  p_governance_id uuid,
  p_display_term boolean,
  p_display_department boolean,
  p_display_contact boolean,
  p_display_geography boolean,
  p_display_address boolean,
  p_display_position_contact boolean,
  p_display_position_address boolean,
  p_display_position_boundary boolean,
  p_display_appointment_contact boolean,
  p_display_appointment_address boolean,
  p_display_appointment_boundary boolean,
  p_display_position boolean,
  p_display_boundary boolean,
  p_display_appointment_political_party boolean
)
returns public.governance
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record public.governance;
begin
  perform public.require_governance_admin();
  if p_governance_id is null then raise exception 'Governance organization is required'; end if;
  update public.governance
  set display_term = coalesce(p_display_term, false),
      display_department = coalesce(p_display_department, false),
      display_contact = coalesce(p_display_contact, false),
      display_geography = coalesce(p_display_geography, false),
      display_address = coalesce(p_display_address, false),
      display_position_contact = coalesce(p_display_position_contact, false),
      display_position_address = coalesce(p_display_position_address, false),
      display_position_boundary = coalesce(p_display_position_boundary, false),
      display_appointment_contact = coalesce(p_display_appointment_contact, false),
      display_appointment_address = coalesce(p_display_appointment_address, false),
      display_appointment_boundary = coalesce(p_display_appointment_boundary, false),
      display_position = coalesce(p_display_position, false),
      display_boundary = coalesce(p_display_boundary, false),
      display_appointment_political_party = coalesce(p_display_appointment_political_party, false)
  where id = p_governance_id returning * into v_record;
  if not found then raise exception 'Governance organization not found'; end if;
  return v_record;
end;
$$;

notify pgrst, 'reload schema';
