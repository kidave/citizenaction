-- Include appointment coordinates within the selected geography polygon,
-- while retaining explicit geography-parent relationships as the primary path.
do $migration$
declare
  v_definition text;
  v_old text := 'bool_or(ar.appointment_geography_id in (select id from geography_tree)) as matches_geography,';
  v_new text := $replacement$
      bool_or(
        ar.appointment_geography_id in (select id from geography_tree)
        or (
          p_geography_id is not null
          and ar.lat is not null
          and ar.lng is not null
          and exists (
            select 1
            from public.geographies selected_geo
            where selected_geo.id = p_geography_id
              and selected_geo.geom is not null
              and st_intersects(
                selected_geo.geom,
                st_setsrid(st_point(ar.lng, ar.lat), st_srid(selected_geo.geom))
              )
          )
        )
      ) as matches_geography,
  $replacement$;
begin
  select pg_get_functiondef(
    'public.get_position_people_directory(uuid,text,uuid[],text,uuid,text,text,integer,integer,uuid,text,integer,integer)'::regprocedure
  ) into v_definition;

  if position(v_old in v_definition) = 0 then
    raise exception 'Expected geography match expression was not found';
  end if;

  execute replace(v_definition, v_old, v_new);
end;
$migration$;

notify pgrst, 'reload schema';
