import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import GovernanceAppointmentDialog from "@/components/governance/GovernanceAppointmentDialog";
import GovernancePositionSheet from "@/components/governance/GovernancePositionSheet";
import GovernanceResourceDialogs from "@/components/governance/GovernanceResourceDialogs";
import LoadingState from "@/components/ui/loading-state";
import ErrorState from "@/components/ui/error-state";
import GovernancePageHeader from "@/components/governance/GovernancePageHeader";
import GovernancePositionTimeline from "@/components/governance/GovernancePositionTimeline";
import { useMyProfile } from "@/hooks/user/useMyProfile";
import { usePositionTimeline } from "@/hooks/governance/usePositionTimeline";
import { supabase } from "@/lib/supabase/client";
import { GovernanceActionDropdown } from "@/components/governance/GovernanceActionMenu";

function getValue(value) {
  if (Array.isArray(value)) return value[0] || null;
  return typeof value === "string" ? value : null;
}

export default function GovernancePositionPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const organizationSlug = getValue(router.query.organizationSlug);
  const positionSlug = getValue(router.query.positionSlug);
  const { data: profile } = useMyProfile();
  const canManage = profile?.role === "admin";
  const [appointmentOpen, setAppointmentOpen] = useState(false);
  const [appointmentRecord, setAppointmentRecord] = useState(null);
  const [editOpen, setEditOpen] = useState(false);
  const [resourceOpen, setResourceOpen] = useState(null);

  const positionQuery = useQuery({
    queryKey: ["governance", "position", organizationSlug, positionSlug],
    enabled: router.isReady && !!organizationSlug && !!positionSlug,
    queryFn: async () => {
      const organizationResult = await supabase
        .from("governance")
        .select("id,name,short_name,slug,type,image_url,address,lat,lng,metadata,domain,has_term,display_term,display_department,display_contact,display_geography,display_address,display_position_contact,display_position_address,display_position_boundary,display_appointment_contact,display_appointment_address,display_appointment_boundary,display_appointment_political_party")
        .eq("slug", organizationSlug)
        .maybeSingle();
      if (organizationResult.error) throw organizationResult.error;
      if (!organizationResult.data) return null;

      const positionResult = await supabase
        .from("position")
        .select("id,name,slug,department,description,appointing_organization_id,category_id,metadata,address,lat,lng,geography_id,official_phone,official_email,geographies(id,name,official_name,type,parent_id,geom)")
        .eq("slug", positionSlug)
        .eq("appointing_organization_id", organizationResult.data.id)
        .maybeSingle();
      if (positionResult.error) throw positionResult.error;
      if (!positionResult.data) return null;

      const { data: links, error: linksError } = await supabase
        .from("link")
        .select("id,url,title,sort_order")
        .eq("position_id", positionResult.data.id)
        .order("sort_order", { ascending: true });
      if (linksError) throw linksError;
      return { organization: organizationResult.data, position: positionResult.data, links: links || [] };
    },
  });

  const timelineQuery = usePositionTimeline(positionQuery.data?.position?.id, !!positionQuery.data?.position?.id);
  const routeDomain = positionQuery.data?.organization?.domain || null;
  const routeBase = routeDomain ? `/${routeDomain}` : "/governance";

  useEffect(() => {
    if (!router.isReady || !positionQuery.data || !organizationSlug || !positionSlug) return;
    const target = `${routeBase}/${organizationSlug}/${positionSlug}`;
    if (router.asPath.split("?")[0] !== target) router.replace(target);
  }, [router, positionQuery.data, organizationSlug, positionSlug, routeBase]);

  if (positionQuery.isLoading || timelineQuery.isLoading) {
    return <div className="flex min-h-dvh w-full flex-col"><GovernancePageHeader items={[{ label: "Governance", href: `${routeBase}?tab=organizations` }, { label: "Loading..." }]} backHref={`${routeBase}?tab=organizations`} /><main className="flex flex-1"><LoadingState className="w-full" label="Loading position" /></main></div>;
  }

  if (positionQuery.error) {
    return <div className="flex min-h-dvh w-full flex-col"><GovernancePageHeader items={[{ label: "Governance", href: `${routeBase}?tab=organizations` }, { label: "Error" }]} backHref={`${routeBase}?tab=organizations`} /><main className="flex flex-1"><ErrorState className="w-full" title="Unable to load position" description={positionQuery.error.message || "The position could not be loaded."} /></main></div>;
  }

  if (!positionQuery.data) {
    return <div className="flex min-h-dvh w-full flex-col"><GovernancePageHeader items={[{ label: "Governance", href: `${routeBase}?tab=organizations` }, { label: "Not found" }]} backHref={`${routeBase}?tab=organizations`} /><main className="flex flex-1"><ErrorState className="w-full" title="Governance position not found" /></main></div>;
  }

  if (timelineQuery.error) {
    return <div className="flex min-h-dvh w-full flex-col"><GovernancePageHeader items={[{ label: "Governance", href: `${routeBase}?tab=organizations` }, { label: "Error" }]} backHref={`${routeBase}?tab=organizations`} /><main className="flex flex-1"><ErrorState className="w-full" title="Unable to load position appointments" description={timelineQuery.error.message || "The appointments for this position could not be loaded."} /></main></div>;
  }

  const { organization, position, links } = positionQuery.data;
  const timelinePosition = { ...(timelineQuery.data?.position || {}), ...position, links };

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["position-timeline", position.id] }, { throwOnError: true }),
      queryClient.invalidateQueries({ queryKey: ["position-term-people", position.id] }, { throwOnError: true }),
      queryClient.invalidateQueries({ queryKey: ["governance", "position", organizationSlug, positionSlug] }, { throwOnError: true }),
      queryClient.invalidateQueries({ queryKey: ["governance-directory"] }, { throwOnError: true }),
    ]);
  };

  return (
    <div className="flex min-h-dvh w-full flex-col">
      <GovernancePageHeader
        items={[{ label: "Governance", href: `${routeBase}?tab=organizations` }, { label: organization.name, href: `${routeBase}/${organization.slug}` }, { label: position.name }]}
        backHref={`${routeBase}?tab=organizations`}
        actions={
          canManage ? (
            <GovernanceActionDropdown
              onEdit={() => setEditOpen(true)}
              editLabel="Edit Position"
              onPrimaryAction={() => { setAppointmentRecord(null); setAppointmentOpen(true); }}
              primaryActionLabel="Add Person"
              onAddAddress={() => setResourceOpen("address")}
              onRemoveAddress={position.address ? async () => { const { error } = await supabase.from("position").update({ address: null }).eq("id", position.id); if (error) { const { toast } = await import("sonner"); toast.error(error.message); return; } await refresh(); } : undefined}
              onManageLinks={() => setResourceOpen("links")}
              onAddGeography={() => setResourceOpen("geography")}
              onRemoveGeography={position.geography_id ? async () => { const { error } = await supabase.from("position").update({ geography_id: null }).eq("id", position.id); if (error) { const { toast } = await import("sonner"); toast.error(error.message); return; } await refresh(); } : undefined}
              hasAddress={Boolean(position.address)}
              hasLinks={Boolean(links.length)}
              hasGeography={Boolean(position.geography_id)}
              className="h-8 w-8"
            />
          ) : null
        }
      />
      <main className="min-h-0 flex-1">
        <GovernancePositionTimeline
          position={timelinePosition}
          organization={organization}
          terms={timelineQuery.data?.terms || []}
          currentTermId={timelineQuery.data?.currentTermId || null}
          timeline={timelineQuery.data?.timeline || []}
          canManage={canManage}
          onEdit={(record) => { setAppointmentRecord(record); setAppointmentOpen(true); }}
          onDeleted={refresh}
        />
      </main>

      {canManage && resourceOpen && (
        <GovernanceResourceDialogs
          entity={position}
          entityType="position"
          addressOpen={resourceOpen === "address"}
          onAddressOpenChange={(value) => { if (!value) setResourceOpen(null); }}
          geographyOpen={resourceOpen === "geography"}
          onGeographyOpenChange={(value) => { if (!value) setResourceOpen(null); }}
          linksOpen={resourceOpen === "links"}
          onLinksOpenChange={(value) => { if (!value) setResourceOpen(null); }}
          onSaved={refresh}
        />
      )}

      {canManage && (
        <GovernancePositionSheet
          open={editOpen}
          onOpenChange={setEditOpen}
          record={position}
          onSaved={refresh}
        />
      )}

      {canManage && (
        <GovernanceAppointmentDialog
          open={appointmentOpen}
          onOpenChange={setAppointmentOpen}
          mode="position"
          organizationId={organization.id}
          positionId={position.id}
          record={appointmentRecord}
          onSaved={refresh}
        />
      )}
    </div>
  );
}
