-- Person source payloads are preserved in person.metadata.source_payloads.
-- The separate person_name table is no longer part of the import model.
drop table if exists public.person_name;
