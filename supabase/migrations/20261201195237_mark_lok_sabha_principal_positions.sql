update public.position p
set is_primary = true,
    display_order = case p.name
      when 'Speaker' then 10
      when 'Leader of the House' then 20
      when 'Leader of the Opposition' then 30
      when 'Secretary General' then 40
      else p.display_order
    end,
    updated_at = now()
from public.governance g
where g.id = p.appointing_organization_id
  and g.name = 'Lok Sabha'
  and p.name in ('Speaker', 'Leader of the House', 'Leader of the Opposition', 'Secretary General');

notify pgrst, 'reload schema';
