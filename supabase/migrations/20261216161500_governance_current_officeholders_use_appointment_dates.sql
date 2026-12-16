-- Governance overview officeholders are current only when their own
-- appointment dates cover the requested as-of date. Institutional term dates
-- must not be used as substitutes for missing individual appointment dates.
do $migration$
declare
  v_definition text;
begin
  select pg_get_functiondef(
    'public.get_governance_organization_context(uuid,timestamptz)'::regprocedure
  ) into v_definition;

  if position('coalesce(pa.started_at, gt.started_at) <= p_at' in v_definition) = 0
     or position('coalesce(pa.ended_at, gt.ended_at)' in v_definition) = 0 then
    raise exception 'Expected term-date fallback was not found in governance context RPC';
  end if;

  v_definition := replace(
    v_definition,
    'coalesce(pa.started_at, gt.started_at) <= p_at',
    'pa.started_at <= p_at::date'
  );
  v_definition := replace(
    v_definition,
    '(coalesce(pa.ended_at, gt.ended_at) is null or coalesce(pa.ended_at, gt.ended_at) >= p_at)',
    '(pa.ended_at is null or pa.ended_at >= p_at::date)'
  );
  v_definition := replace(
    v_definition,
    ' left join public.governance_term gt on gt.id = pa.term_id',
    ''
  );

  execute v_definition;
end;
$migration$;

notify pgrst, 'reload schema';
