create or replace function public.update_governance_display_settings(
  p_governance_id uuid, p_display_term boolean, p_display_department boolean,
  p_display_contact boolean, p_display_geography boolean, p_display_address boolean
)
returns public.governance
language plpgsql security definer set search_path = public
as $function$
declare v_record public.governance;
begin
  perform public.require_governance_admin();
  if p_governance_id is null then raise exception 'Governance organization is required'; end if;
  update public.governance
  set display_term = coalesce(p_display_term, false),
      display_department = coalesce(p_display_department, false),
      display_contact = coalesce(p_display_contact, false),
      display_geography = coalesce(p_display_geography, false),
      display_address = coalesce(p_display_address, false)
  where id = p_governance_id returning * into v_record;
  if not found then raise exception 'Governance organization not found'; end if;
  return v_record;
end;
$function$;
revoke all on function public.update_governance_display_settings(uuid,boolean,boolean,boolean,boolean,boolean) from public, anon;
grant execute on function public.update_governance_display_settings(uuid,boolean,boolean,boolean,boolean,boolean) to authenticated;
notify pgrst, 'reload schema';
