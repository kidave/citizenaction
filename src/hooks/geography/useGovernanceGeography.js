import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase/client";



const resourceConfig = {
  governance: { table: "governance", key: "governanceId" },
  position: { table: "position", key: "positionId" },
  appointment: { table: "position_appointment", key: "appointmentId" },
};

function getConfig(entityType = "governance") {
  const config = resourceConfig[entityType];
  if (!config) throw new Error(`Unsupported geography entity: ${entityType}`);
  return config;
}

export function useGovernanceGeography(entityId, enabled = true, entityType = "governance") {
  return useQuery({
    queryKey: [`${entityType}-geography`, entityId],
    enabled: Boolean(entityId) && enabled,
    queryFn: async () => {
      const { table, key } = getConfig(entityType);
      const { data, error } = await supabase
        .from(table)
        .select("geography_id")
        .eq("id", entityId)
        .maybeSingle();

      if (error) throw error;
      if (!data?.geography_id) return [];
      const { data: geography, error: geographyError } = await supabase
        .from("geography_boundary")
        .select("id,name,official_name,type,category,parent_id,country_code,source,source_type,source_id,admin_level,source_url,center,metadata,code")
        .eq("id", data.geography_id)
        .maybeSingle();
      if (geographyError) throw geographyError;
      return [{
        [key]: entityId,
        geography_id: data.geography_id,
        geographies: geography,
      }];
    },
  });
}

export function useGovernanceGeographyMutation() {
  const queryClient = useQueryClient();

  const invalidate = (entityId, entityType = "governance") => {
    queryClient.invalidateQueries({ queryKey: [`${entityType}-geography`, entityId] });
    queryClient.invalidateQueries({ queryKey: ["governance-entity", entityId] });
    queryClient.invalidateQueries({ queryKey: ["governance-entity-details", entityId] });
    queryClient.invalidateQueries({ queryKey: ["governance-directory"] });
  };

  const set = useMutation({
    mutationFn: async ({ entityId, geographyId, entityType = "governance", governanceId, positionId }) => {
      const id = entityId || governanceId || positionId;
      const { table } = getConfig(entityType);
      if (entityType === "appointment") {
        const { data, error } = await supabase.rpc("set_position_appointment_geography", {
          p_appointment_id: id,
          p_geography_id: geographyId,
        });
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase
        .from(table)
        .update({ geography_id: geographyId })
        .eq("id", id)
        .select("id,geography_id")
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error("No matching record was updated. Check your permissions and try again.");
      return data;
    },
    onSuccess: (_, variables) => invalidate(variables.entityId || variables.governanceId || variables.positionId, variables.entityType),
  });

  const clear = useMutation({
    mutationFn: async ({ entityId, entityType = "governance", governanceId, positionId }) => {
      const id = entityId || governanceId || positionId;
      const { table } = getConfig(entityType);
      if (entityType === "appointment") {
        const { data, error } = await supabase.rpc("set_position_appointment_geography", {
          p_appointment_id: id,
          p_geography_id: null,
        });
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase
        .from(table)
        .update({ geography_id: null })
        .eq("id", id)
        .select("id,geography_id")
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error("No matching record was updated. Check your permissions and try again.");
      return data;
    },
    onSuccess: (_, variables) => invalidate(variables.entityId || variables.governanceId || variables.positionId, variables.entityType),
  });

  return {
    setGeography: set.mutateAsync,
    removeGeography: clear.mutateAsync,
    isSetting: set.isPending,
    isRemoving: clear.isPending,
  };
}
