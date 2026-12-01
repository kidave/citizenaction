import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase/client";

export function useGovernanceEntityDetails(entityId, enabled = true, asOf = null) {
  return useQuery({
    queryKey: ["governance-entity-details", entityId, asOf || "current"],
    enabled: Boolean(entityId) && enabled,
    queryFn: async () => {
      const effectiveAsOf = asOf || new Date().toISOString();
      const [
        attachmentResult,
        linkResult,
        geographyResult,
        organizationResult,
        positionsResult,
      ] = await Promise.all([
        supabase.from("attachment").select("*").eq("governance_id", entityId)
          .order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
        supabase.from("link").select("*").eq("governance_id", entityId)
          .order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
        supabase.from("governance").select("geography_id").eq("id", entityId).maybeSingle(),
        supabase.from("governance").select("email,phone,website,address,metadata").eq("id", entityId).maybeSingle(),
        supabase.from("position").select("id,name,slug,is_primary,display_order")
          .eq("appointing_organization_id", entityId).eq("is_primary", true)
          .order("display_order", { ascending: true }).order("name", { ascending: true }),
      ]);

      for (const result of [attachmentResult, linkResult, geographyResult, organizationResult, positionsResult]) {
        if (result.error) throw result.error;
      }

      let geography = null;
      if (geographyResult.data?.geography_id) {
        const { data, error } = await supabase.from("geographies")
          .select("id,name,official_name,slug,type,category,parent_id,country_code,source,source_type,source_id,admin_level,source_url,center,metadata,code")
          .eq("id", geographyResult.data.geography_id).maybeSingle();
        if (error) throw error;
        geography = data;
      }

      const positions = positionsResult.data || [];
      let appointments = [];
      if (positions.length) {
        const { data, error } = await supabase.from("position_appointment")
          .select("id,position_id,person_id,started_at,ended_at,is_vacant")
          .in("position_id", positions.map((position) => position.id))
          .lte("started_at", effectiveAsOf)
          .or(`ended_at.is.null,ended_at.gte.${effectiveAsOf}`)
          .order("started_at", { ascending: false })
          .order("id", { ascending: false });
        if (error) throw error;
        appointments = data || [];
      }

      const personIds = [...new Set(appointments.map((item) => item.person_id).filter(Boolean))];
      let peopleById = new Map();
      if (personIds.length) {
        const { data, error } = await supabase.from("person")
          .select("id,name,slug,image_url").in("id", personIds);
        if (error) throw error;
        peopleById = new Map((data || []).map((person) => [person.id, person]));
      }

      const appointmentsByPosition = new Map();
      appointments.forEach((appointment) => {
        const list = appointmentsByPosition.get(appointment.position_id) || [];
        list.push({
          ...appointment,
          person: appointment.person_id ? peopleById.get(appointment.person_id) || null : null,
        });
        appointmentsByPosition.set(appointment.position_id, list);
      });

      const primaryOfficeholders = positions.map((position) => ({
        ...position,
        appointments: appointmentsByPosition.get(position.id) || [],
      }));

      const organization = organizationResult.data || {};
      const metadata = organization.metadata || {};
      const contact = {
        email: organization.email || metadata.official_email || null,
        phone: organization.phone || metadata.official_phone || null,
        website: organization.website || metadata.website || null,
        address: organization.address || metadata.office_address || null,
      };

      return {
        contact,
        primaryOfficeholders,
        geography,
        geographyId: geographyResult.data?.geography_id || null,
        attachments: attachmentResult.data || [],
        links: linkResult.data || [],
      };
    },
  });
}
