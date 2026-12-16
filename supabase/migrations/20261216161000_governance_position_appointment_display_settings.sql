-- Independent presentation preferences for position and appointment details.
-- These flags do not change or delete the underlying records.

alter table public.governance
  add column if not exists display_position_contact boolean not null default false,
  add column if not exists display_position_address boolean not null default false,
  add column if not exists display_position_boundary boolean not null default false,
  add column if not exists display_appointment_contact boolean not null default false,
  add column if not exists display_appointment_address boolean not null default false,
  add column if not exists display_appointment_boundary boolean not null default false;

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
  p_display_appointment_boundary boolean
)
returns public.governance
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_record public.governance;
begin
  perform public.require_governance_admin();
  if p_governance_id is null then
    raise exception 'Governance organization is required';
  end if;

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
      display_appointment_boundary = coalesce(p_display_appointment_boundary, false)
  where id = p_governance_id
  returning * into v_record;

  if not found then
    raise exception 'Governance organization not found';
  end if;
  return v_record;
end;
$function$;

revoke all on function public.update_governance_display_settings(uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean) from public;
grant execute on function public.update_governance_display_settings(uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';
