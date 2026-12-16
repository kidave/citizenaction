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
        organizationResult,
        positionsResult,
      ] = await Promise.all([
        supabase.from("attachment").select("*").eq("governance_id", entityId)
          .order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
        supabase.from("link").select("*").eq("governance_id", entityId)
          .order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
        supabase.from("governance").select("geography_id,email,phone,website,address,metadata,has_term,display_term").eq("id", entityId).maybeSingle(),
        supabase.from("position").select("id,name,slug,is_primary,is_vacant")
          .eq("appointing_organization_id", entityId).eq("is_primary", true)
          .order("name", { ascending: true }),
      ]);

      for (const result of [attachmentResult, linkResult, organizationResult, positionsResult]) {
        if (result.error) throw result.error;
      }

      let geography = null;
      if (organizationResult.data?.geography_id) {
        const { data, error } = await supabase.from("geographies")
          .select("id,name,official_name,slug,type,category,parent_id,country_code,source,source_type,source_id,admin_level,source_url,center,metadata,code")
          .eq("id", organizationResult.data.geography_id).maybeSingle();
        if (error) throw error;
        geography = data;
      }

      const positions = positionsResult.data || [];
      let appointments = [];
      if (positions.length) {
        const { data, error } = await supabase.from("position_appointment")
          .select("id,position_id,person_id,started_at,ended_at,is_vacant,term_id")
          .in("position_id", positions.map((position) => position.id))
.order("started_at", { ascending: false, nullsFirst: false })
          .order("id", { ascending: false });
        if (error) throw error;

        const appointmentRows = data || [];
        const termIds = [...new Set(appointmentRows.map((item) => item.term_id).filter(Boolean))];
        let termsById = new Map();
        if (termIds.length) {
          const { data: termRows, error: termsError } = await supabase
            .from("governance_term")
            .select("id,governance_id,started_at,ended_at")
            .in("id", termIds);
          if (termsError) throw termsError;
          termsById = new Map((termRows || []).map((term) => [term.id, term]));
        }

        const asOfDate = String(effectiveAsOf).slice(0, 10);
        const isWithinDates = (start, end) =>
          Boolean(start && String(start).slice(0, 10) <= asOfDate &&
            (!end || String(end).slice(0, 10) >= asOfDate));
        appointments = appointmentRows.filter((appointment) => {
          if (appointment.term_id) {
            const term = termsById.get(appointment.term_id);
            return Boolean(
              term && term.governance_id === entityId &&
              isWithinDates(term.started_at, term.ended_at)
            );
          }
          return isWithinDates(appointment.started_at, appointment.ended_at);
        });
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
        appointments: position.is_vacant ? [] : appointmentsByPosition.get(position.id) || [],
        is_vacant: position.is_vacant === true || !(appointmentsByPosition.get(position.id) || []).length,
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
        geographyId: organizationResult.data?.geography_id || null,
        attachments: attachmentResult.data || [],
        links: linkResult.data || [],
      };
    },
  });
}
