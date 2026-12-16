-- Keep appointment_basis synchronized whenever the appointment dates or term link change.
drop trigger if exists position_appointment_validate_term on public.position_appointment;
create trigger position_appointment_validate_term
before insert or update of organization_id, term_id, started_at, ended_at, appointment_basis
on public.position_appointment
for each row execute function public.validate_position_appointment_term();

notify pgrst, 'reload schema';
