-- Include the governance domain in the post-card governance payload.
-- GovernanceAvatarGroup opens EntityListSheet, which builds the organization
-- URL from this payload. Without domain, getGovernanceHref falls back to
-- /governance/:slug even when the organization belongs to a domain.

create or replace function public.get_post_governance(p_post_ids uuid[])
returns table(post_id uuid, governance jsonb)
language sql stable
set search_path to public, pg_catalog
as $$
  select x.id as post_id,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', g.id,
          'name', g.name,
          'label', g.name,
          'short_name', g.short_name,
          'slug', g.slug,
          'domain', g.domain,
          'image_url', g.image_url,
          'type', g.type::text,
          'lat', g.lat,
          'lng', g.lng,
          'address', g.address,
          'geography_id', g.geography_id
        ) order by g.name
      ) filter (where g.id is not null),
      '[]'::jsonb
    )
  from unnest(coalesce(p_post_ids, '{}'::uuid[])) x(id)
  left join public.post_governance pg on pg.post_id = x.id
  left join public.governance g on g.id = pg.governance_id
  group by x.id;
$$;
