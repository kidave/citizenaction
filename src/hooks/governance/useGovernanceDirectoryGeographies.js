import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase/client";

export function useGovernanceDirectoryGeographies({ enabled = true } = {}) {
  return useQuery({
    queryKey: ["governance-directory-geographies"],
    enabled,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data: links, error: linksError } = await supabase
        .from("governance")
        .select("geography_id")
        .not("geography_id", "is", null);
      if (linksError) throw linksError;

      const ids = [...new Set((links || []).map((row) => row.geography_id).filter(Boolean))];
      if (!ids.length) return [];

      const { data, error } = await supabase
        .from("geography_boundary")
        .select("id,name,type")
        .in("id", ids)
        .order("name");
      if (error) throw error;
      return data || [];
    },
  });
}
