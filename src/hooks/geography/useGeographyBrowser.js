import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase/client";
import { queryKeys } from "@/lib/queryKeys";

const geographyGeometryCache = new Map();

export function useGeographyBrowser({ parentId = null, search = "", enabled = true }) {
  return useQuery({
    queryKey: search.trim() ? queryKeys.geography.search(search.trim()) : queryKeys.geography.children(parentId || "india"),
    enabled,
    queryFn: async () => {
      let query = supabase
        .from("geographies")
        .select("id,name,official_name,type,parent_id,country_code,source_type,source_id,admin_level,source,source_url,center,metadata")
        .eq("status", "active")
        .order("name", { ascending: true })
        .limit(search.trim() ? 50 : 200);

      if (search.trim()) {
        const value = search.trim().replace(/[%_]/g, "").slice(0, 80);
        query = query.or(`name.ilike.%${value}%,official_name.ilike.%${value}%`);
      } else if (parentId) {
        query = query.eq("parent_id", parentId);
      } else {
        query = query.eq("type", "country").eq("country_code", "IN");
      }

      const { data, error } = await query;
      if (error) throw error;

      const rows = data || [];
      if (!rows.length) return rows;

      // Navigation follows the actual parent_id relationship, not admin_level
      // or an assumed country/state/district sequence. Mark which records have
      // children so the UI can offer navigation only where it is meaningful.
      const ids = rows.map((item) => item.id);
      const { data: children, error: childError } = await supabase
        .from("geographies")
        .select("parent_id")
        .in("parent_id", ids)
        .eq("status", "active")
        .limit(1000);
      if (childError) throw childError;

      const parentIdsWithChildren = new Set((children || []).map((item) => item.parent_id));
      return rows.map((item) => ({ ...item, has_children: parentIdsWithChildren.has(item.id) }));
    },
  });
}

export async function fetchGeographyGeometry(geography) {
  const geographyId = geography?.id;
  if (!geographyId) return null;
  if (geographyGeometryCache.has(geographyId)) return geographyGeometryCache.get(geographyId);

  const { data, error } = await supabase.rpc("get_geography_geometry", { p_geography_id: geographyId });
  if (error) throw error;
  if (data) {
    const geometry = data?.type === "Feature" ? data.geometry : data?.geometry || data;
    geographyGeometryCache.set(geographyId, geometry);
    return geometry;
  }

  if (geography?.source !== "openstreetmap" || geography?.source_type !== "relation" || !geography?.source_id) return null;
  const response = await fetch(`/api/osm-admin-lookup?osm_type=${encodeURIComponent(geography.source_type)}&osm_id=${encodeURIComponent(geography.source_id)}`);
  if (!response.ok) throw new Error("Boundary lookup failed");
  const fallbackData = await response.json();
  const geometry = fallbackData?.feature?.geometry || null;
  if (geometry) geographyGeometryCache.set(geographyId, geometry);
  return geometry;
}
