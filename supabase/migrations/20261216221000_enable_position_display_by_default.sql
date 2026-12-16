alter table public.governance alter column display_position set default true;
update public.governance set display_position = true where display_position = false;
