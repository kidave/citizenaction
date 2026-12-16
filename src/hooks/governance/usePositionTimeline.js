import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase/client";
import { fetchAllRows } from "@/lib/supabase/pagination";

const ID_BATCH_SIZE = 200;

async function fetchRowsByIds(table, select, column, ids) {
  const uniqueIds = [...new Set((ids || []).filter(Boolean))];
  if (!uniqueIds.length) return [];
  const batches = [];
  for (let index = 0; index < uniqueIds.length; index += ID_BATCH_SIZE) {
    batches.push(uniqueIds.slice(index, index + ID_BATCH_SIZE));
  }
  const results = await Promise.all(
    batches.map(async (batch) => {
      const { data, error } = await supabase.from(table).select(select).in(column, batch);
      if (error) throw error;
      return data || [];
    })
  );
  return results.flat();
}

async function loadAppointmentDetails(rows, positionId) {
  if (!rows.length) return rows;

  // Fetch appointment metadata by position with pagination. Avoid a huge .in()
  // request containing thousands of appointment IDs for term-based offices.
  const details = await fetchAllRows(
    supabase
      .from("position_appointment")
      .select("id,position_id,official_phone,official_email,address,lat,lng,geography_id,political_party_id")
      .eq("position_id", positionId)
  );

  const geographyIds = [...new Set(details.map((item) => item.geography_id).filter(Boolean))];
  const partyIds = [...new Set(details.map((item) => item.political_party_id).filter(Boolean))];

  const [geographies, parties] = await Promise.all([
    fetchRowsByIds("geographies", "id,name,official_name,type,parent_id,geom", "id", geographyIds),
    fetchRowsByIds("governance", "id,name,slug,image_url,domain", "id", partyIds),
  ]);

  const geographiesById = new Map(geographies.map((item) => [item.id, item]));
  const partiesById = new Map(parties.map((item) => [item.id, item]));
  const detailsById = new Map(details.map((item) => [
    item.id,
    {
      ...item,
      geographies: geographiesById.get(item.geography_id) || null,
      political_party: partiesById.get(item.political_party_id) || null,
    },
  ]));

  return rows.map((item) => ({
    ...item,
    ...(detailsById.get(item.appointment_id || item.id) || {}),
  }));
}

export function usePositionTimeline(positionId, enabled = true) {
  return useQuery({
    queryKey: ["position-timeline", positionId],
    enabled: enabled && !!positionId,
    queryFn: async () => {
      const positionResult = await supabase
        .from("position")
        .select("id,name,slug,description,appointing_organization_id,category_id,address,lat,lng,metadata,geography_id,is_primary,is_vacant")
        .eq("id", positionId)
        .maybeSingle();
      if (positionResult.error) throw positionResult.error;
      if (!positionResult.data) throw new Error("Position record not found");

      let organization = null;
      if (positionResult.data.appointing_organization_id) {
        const orgResult = await supabase
          .from("governance")
          .select("id,name,has_term,display_term,display_department,display_contact,display_geography,display_address,display_position,display_boundary,display_position_contact,display_position_address,display_position_boundary,display_appointment_contact,display_appointment_address,display_appointment_boundary,display_appointment_political_party")
          .eq("id", positionResult.data.appointing_organization_id)
          .maybeSingle();
        if (orgResult.error) throw orgResult.error;
        organization = orgResult.data || null;
      }

      const timeline = await fetchAllRows(
        supabase.rpc("get_position_timeline", { p_position_id: positionResult.data.id })
      );
      const hasTermAppointments = timeline.some((item) => item.term_id);

      let terms = [];
      let currentTermId = null;
      if (organization?.has_term || hasTermAppointments) {
        const { data: termRows, error: termsError } = await supabase
          .from("governance_term")
          .select("id,name,slug,started_at,ended_at")
          .eq("governance_id", organization.id)
          .order("started_at", { ascending: false, nullsFirst: false })
          .order("created_at", { ascending: false });
        if (termsError) throw termsError;

        const linkedTermIds = new Set(timeline.map((item) => item.term_id).filter(Boolean));
        terms = (termRows || []).filter((term) => linkedTermIds.has(term.id));
        const today = new Date().toISOString().slice(0, 10);
        const currentTerm = terms.find((term) =>
          term.started_at &&
          term.started_at <= today &&
          (!term.ended_at || term.ended_at >= today)
        ) || terms[0] || null;
        currentTermId = currentTerm?.id || null;
      }

      const enrichedTimeline = await loadAppointmentDetails(timeline, positionResult.data.id);
      enrichedTimeline.sort((a, b) =>
        String(b.term?.started_at || b.term_started_at || "").localeCompare(String(a.term?.started_at || a.term_started_at || "")) ||
        String(b.started_at || "").localeCompare(String(a.started_at || ""))
      );

      return {
        position: { ...positionResult.data, appointing_organization_name: organization?.name || null },
        organization,
        terms,
        currentTermId,
        timeline: enrichedTimeline,
      };
    },
  });
}
