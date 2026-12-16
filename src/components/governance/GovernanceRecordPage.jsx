import { useMemo, useState } from "react";
import { useRouter } from "next/router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import GovernanceEntityModal from "@/components/governance/GovernanceEntityModal";
import GovernanceFamilyTree from "@/components/governance/GovernanceFamilyTree";
import GovernanceOrganizationOverview from "@/components/governance/GovernanceOrganizationOverview";
import GovernancePositionSheet from "@/components/governance/GovernancePositionSheet";
import GovernanceOrganizationSheet from "@/components/governance/GovernanceOrganizationSheet";
import GovernanceDisplaySettingsSheet from "@/components/governance/GovernanceDisplaySettingsSheet";
import GovernancePageHeader from "@/components/governance/GovernancePageHeader";
import GovernanceRelationDialog from "@/components/governance/GovernanceRelationDialog";
import AddGeographyDialog from "@/components/geography/AddGeographyDialog";
import GovernanceOrganizationResourceDialogs from "@/components/governance/GovernanceOrganizationResourceDialogs";
import LoadingState from "@/components/ui/loading-state";
import ErrorState from "@/components/ui/error-state";
import { useGovernanceCatalog } from "@/hooks/governance/useGovernanceCatalog";
import { useGovernanceGeographyMutation } from "@/hooks/geography/useGovernanceGeography";
import { useGovernanceCrud } from "@/hooks/governance/useGovernanceCrud";
import { useMyProfile } from "@/hooks/user/useMyProfile";
import { supabase } from "@/lib/supabase/client";
import { queryKeys } from "@/lib/queryKeys";
import { getGovernanceHref, getGovernanceLabel, getGovernanceRoute } from "@/utils/governance";

function getPathSegments(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value === "string") return value.split("/").filter(Boolean);
  return [];
}

async function getGovernanceBySlug(slug) {
  const [result, domainResult] = await Promise.all([
    supabase.rpc("get_governance_by_slug", { p_slug: slug }),
    supabase.from("governance").select("domain,has_term,has_department,has_geography,display_term,display_department,display_contact,display_geography,display_address,display_position,display_boundary,display_appointment_political_party,display_position_contact,display_position_address,display_position_boundary,display_appointment_contact,display_appointment_address,display_appointment_boundary").eq("slug", slug).maybeSingle(),
  ]);
  if (!result || result.error) throw result?.error || new Error("Unable to load governance entity");
  if (domainResult?.error) throw domainResult.error;
  const record = result.data?.[0] || null;
  return record ? { ...record, domain: domainResult.data?.domain ?? null, has_term: domainResult.data?.has_term ?? false, has_department: domainResult.data?.has_department ?? false, has_geography: domainResult.data?.has_geography ?? false, display_term: domainResult.data?.display_term ?? false, display_department: domainResult.data?.display_department ?? false, display_contact: domainResult.data?.display_contact ?? false, display_geography: domainResult.data?.display_geography ?? false, display_address: domainResult.data?.display_address ?? false, display_position: domainResult.data?.display_position ?? true, display_boundary: domainResult.data?.display_boundary ?? false, display_appointment_political_party: domainResult.data?.display_appointment_political_party ?? false, display_position_contact: domainResult.data?.display_position_contact ?? false, display_position_address: domainResult.data?.display_position_address ?? false, display_position_boundary: domainResult.data?.display_position_boundary ?? false, display_appointment_contact: domainResult.data?.display_appointment_contact ?? false, display_appointment_address: domainResult.data?.display_appointment_address ?? false, display_appointment_boundary: domainResult.data?.display_appointment_boundary ?? false } : null;
}

export default function GovernanceRecordPage({ expectedDomain = null } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const segments = getPathSegments(router.query.path);
  const slug = segments[segments.length - 1] || null;
  const view = router.query.view === "tree" ? "tree" : "organization";
  const year = Number(router.query.year) || new Date().getFullYear();
  const asOf = useMemo(() => {
    const now = new Date();
    return year === now.getFullYear()
      ? now.toISOString()
      : `${year}-12-31T23:59:59.999Z`;
  }, [year]);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalEntity, setModalEntity] = useState(null);
  const [organizationSheetOpen, setOrganizationSheetOpen] = useState(false);
  const [organizationSheetEntity, setOrganizationSheetEntity] = useState(null);
  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false);
  const [relationOpen, setRelationOpen] = useState(false);
  const [relationMode, setRelationMode] = useState("add-relation");
  const [relationSource, setRelationSource] = useState(null);
  const [geographyOpen, setGeographyOpen] = useState(false);
  const [geographyEntity, setGeographyEntity] = useState(null);
  const [positionOpen, setPositionOpen] = useState(false);
  const [positionOrganizationId, setPositionOrganizationId] = useState(null);
  const [positionEditRecord, setPositionEditRecord] = useState(null);
  const [resourceEntity, setResourceEntity] = useState(null);
  const [addressOpen, setAddressOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);

  const { data: profile } = useMyProfile();
  const canEdit = profile?.role === "admin";
  const { categories = [] } = useGovernanceCatalog({ enabled: canEdit });
  const { removeGeography } = useGovernanceGeographyMutation();
  const { deleteOrganization, deletePosition } = useGovernanceCrud();

  const governanceQuery = useQuery({
    queryKey: queryKeys.governance.record(slug),
    enabled: !!slug,
    queryFn: () => getGovernanceBySlug(slug),
  });
  const governance = governanceQuery.data;

  const { data: family = [], isLoading: familyLoading } = useQuery({
    queryKey: queryKeys.governance.family(slug),
    enabled: !!slug && !!governance,
    queryFn: async () => {
      const [directoryResult, governanceResult, linkResult] = await Promise.all([
        supabase.rpc("get_governance_tree", {
          p_search: null,
          p_parent_id: null,
          p_type: null,
          p_limit: 500,
          p_include_all: true,
        }),
        supabase.from("governance").select("id,address,metadata,geography_id,domain"),
        supabase.from("link").select("governance_id"),
      ]);
      if (!directoryResult || directoryResult.error) throw directoryResult?.error || new Error("Unable to load governance tree");
      if (governanceResult?.error) throw governanceResult.error;
      if (linkResult?.error) throw linkResult.error;
      const governanceById = new Map((governanceResult.data || []).map((item) => [item.id, item]));
      const linkedIds = new Set((linkResult.data || []).map((item) => item.governance_id));
      return (directoryResult.data || []).map((entity) => {
        const resource = governanceById.get(entity.id) || {};
        return {
          ...entity,
          ...resource,
          image_url: entity.image_url || resource.metadata?.image_url || entity.metadata?.image_url || null,
          hasLinks: linkedIds.has(entity.id),
        };
      });
    },
  });

  const byId = useMemo(() => new Map(family.map((item) => [item.id, item])), [family]);
  const currentEntity = modalEntity || governance;

  const lineage = useMemo(() => {
    if (!governance) return [];
    const result = [];
    let current = governance;
    const seen = new Set();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      result.unshift(current);
      current = current.parent_id ? byId.get(current.parent_id) : null;
    }
    return result;
  }, [governance, byId]);

  const treeRecords = useMemo(() => {
    if (!governance) return [];

    const byParent = new Map();
    family.forEach((entity) => {
      if (!entity.parent_id) return;
      const children = byParent.get(entity.parent_id) || [];
      children.push(entity);
      byParent.set(entity.parent_id, children);
    });

    const records = [];
    const queue = [governance.id];
    const seen = new Set();

    while (queue.length) {
      const id = queue.shift();
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const entity = id === governance.id ? governance : byId.get(id);
      if (entity) records.push(entity);

      (byParent.get(id) || []).forEach((child) => queue.push(child.id));
    }

    return records;
  }, [family, governance, byId]);

  const initialExpandedIds = useMemo(
    () => (governance ? [governance.id] : []),
    [governance],
  );

  const getViewHref = (entity, nextView) => getGovernanceRoute(entity, nextView);

  const openEntity = async (entity) => {
    const href = getViewHref(entity, "organization");
    if (!href) return;
    setModalEntity(entity);
    setModalOpen(true);
    await router.push(href, undefined, { shallow: true });
  };

  const openOrganizationPage = async (entity) => {
    const route = getGovernanceRoute(entity, "organization");
    if (route) await router.push(route);
  };

  const openTreePage = async (entity) => {
    const route = getGovernanceRoute(entity, "tree");
    if (route) await router.push(route);
  };

  const selectEntity = (entity) => {
    if (!entity) return;
    setModalEntity(entity);
    setModalOpen(true);
  };
  const editEntity = (entity) => {
    if (!entity?.id) return;
    setOrganizationSheetEntity(entity);
    setOrganizationSheetOpen(true);
  };
  const openRelation = (mode, entity) => {
    if (!entity?.id) return;
    setModalOpen(false);
    setModalEntity(null);
    setRelationMode(mode);
    setRelationSource(entity);
    setRelationOpen(true);
  };
  const openAddPosition = (entity) => { if (!entity?.id) return; setPositionEditRecord(null); setPositionOrganizationId(entity.id); setPositionOpen(true); };
  const openEditPosition = (position) => { if (!position?.id) return; setPositionEditRecord(position); setPositionOrganizationId(governance?.id || position.appointing_organization_id); setPositionOpen(true); };
  const openGeography = (entity) => {
    if (!entity?.id) return;
    setModalOpen(false);
    setModalEntity(null);
    setGeographyEntity(entity);
    setGeographyOpen(true);
  };

  const openResource = (entity, resource) => {
    if (!entity?.id) return;
    setModalOpen(false);
    setModalEntity(null);
    setResourceEntity(entity);
    setAddressOpen(resource === "address");
    setLinksOpen(resource === "links");
  };

  const removeAddress = async (entity) => {
    const { error } = await supabase.rpc("update_governance_location", {
      p_governance_id: entity.id,
      p_address: null,
      p_lat: null,
      p_lng: null,
    });
    if (error) {
      const { toast } = await import("sonner");
      toast.error(error.message || "Unable to remove address");
      return;
    }
    await handleChanged();
    const { toast } = await import("sonner");
    toast.success("Address removed");
  };
  const handleChanged = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.governance.family(slug) }, { throwOnError: true }),
      queryClient.invalidateQueries({ queryKey: ["governance-directory"] }, { throwOnError: true }),
      queryClient.invalidateQueries({ queryKey: queryKeys.governance.organization(governance?.id) }, { throwOnError: true }),
      queryClient.invalidateQueries({ queryKey: ["governance-organization-context", governance?.id] }, { throwOnError: true }),
      slug ? queryClient.invalidateQueries({ queryKey: queryKeys.governance.record(slug) }, { throwOnError: true }) : Promise.resolve(),
    ]);
    setModalEntity(null);
    setOrganizationSheetEntity(null);
    setOrganizationSheetOpen(false);
  };
  const deletePositionEntity = async (entity) => {
    if (!entity?.id) return;
    try {
      await deletePosition(entity.id);
      await handleChanged();
      const { toast } = await import("sonner");
      toast.success("Position deleted");
    } catch (error) {
      const { toast } = await import("sonner");
      toast.error(error?.message || "Unable to delete position. Remove its appointments first.");
    }
  };

  const deleteEntity = async (entity) => {
    if (!entity?.id) return;
    try {
      await deleteOrganization(entity.id);
      await handleChanged();
      const { toast } = await import("sonner");
      toast.success("Organization deleted");
    } catch (error) {
      const { toast } = await import("sonner");
      toast.error(error?.message || "Unable to delete organization");
    }
  };

  const removeEntityGeography = async (entity) => {
    if (!entity?.id) return;
    try {
      await removeGeography({ governanceId: entity.id });
      await handleChanged();
      const { toast } = await import("sonner");
      toast.success("Geography removed");
    } catch (error) {
      const { toast } = await import("sonner");
      toast.error(error?.message || "Unable to remove geography");
    }
  };

  const relationChildren = relationSource ? family.filter((item) => item.parent_id === relationSource.id) : [];
  const loading = governanceQuery.isLoading || familyLoading;
  const profileDomain = governance?.domain || expectedDomain;
  const directoryTabHref = profileDomain ? `/${profileDomain}` : "/governance";

  if (loading) {
    return <div className="flex min-h-dvh w-full max-w-full flex-col overflow-x-hidden"><GovernancePageHeader items={[{ label: "Governance", href: directoryTabHref }, { label: "Loading..." }]} backHref={directoryTabHref} /><main className="flex flex-1"><LoadingState className="w-full" label="Loading governance" /></main></div>;
  }

  if (governanceQuery.error || !governance) {
    return <div className="flex min-h-dvh w-full flex-col"><GovernancePageHeader items={[{ label: "Governance", href: directoryTabHref }, { label: "Not found" }]} backHref={directoryTabHref} /><main className="flex flex-1"><ErrorState className="w-full" title="Governance record not found" /></main></div>;
  }

  return (
    <div className="flex min-h-dvh w-full flex-col">
      <GovernancePageHeader items={[{ label: "Governance", href: directoryTabHref }, ...lineage.slice(0, -1).map((item) => ({ label: getGovernanceLabel(item), href: getGovernanceHref(item) })), { label: governance.name || getGovernanceLabel(governance) }]} backHref={directoryTabHref} />
      <main className="min-h-0 max-w-full flex-1 overflow-x-hidden p-0">
        {view === "organization" ? (
          <GovernanceOrganizationOverview
            governance={governance}
            onOpenSettings={() => setDisplaySettingsOpen(true)}
            asOf={asOf}
            canEdit={canEdit}
            onEdit={editEntity}
            onViewTree={() => openTreePage(governance)}
            onAddPosition={openAddPosition}
            onEditPosition={openEditPosition}
            onDeletePosition={deletePositionEntity}
            onManageRelations={(entity) => openRelation("edit-relations", entity)}
            onAddParent={(entity) => openRelation("add-parent", entity)}
            onAddChild={(entity) => openRelation("add-child", entity)}
            onAddAddress={(entity) => openResource(entity, "address")}
            onRemoveAddress={removeAddress}
            onAddGeography={openGeography}
            onRemoveGeography={removeEntityGeography}
            onManageLinks={(entity) => openResource(entity, "links")}
            onDelete={deleteEntity}
          />
        ) : (
          <GovernanceFamilyTree
            records={treeRecords}
            selectedId={governance.id}
            initialExpandedIds={initialExpandedIds}
            canEdit={canEdit}
            onSelect={selectEntity}
            onViewOrganization={(entity) => openOrganizationPage(entity)}
            onViewTree={(entity) => openTreePage(entity)}
            onEdit={editEntity}
            onPrimaryAction={openAddPosition}
            primaryActionLabel="Add Position"
            onManageRelations={(entity) => openRelation("edit-relations", entity)}
            onAddParent={(entity) => openRelation("add-parent", entity)}
            onAddChild={(entity) => openRelation("add-child", entity)}
            onAddAddress={(entity) => openResource(entity, "address")}
            onRemoveAddress={removeAddress}
            onManageLinks={(entity) => openResource(entity, "links")}
            onAddGeography={openGeography}
            onRemoveGeography={removeEntityGeography}
            onDelete={deleteEntity}
            className="min-h-[calc(100vh-5.5rem)]"
          />
        )}
      </main>

      <GovernanceEntityModal
        open={modalOpen}
        onOpenChange={(value) => { setModalOpen(value); if (!value) setModalEntity(null); }}
        entity={currentEntity}
        asOf={asOf}
        childEntities={currentEntity ? family.filter((entity) => entity.parent_id === currentEntity.id) : []}
        canEdit={canEdit}
        onSelect={selectEntity}
        onSaved={handleChanged}
        onDeleted={handleChanged}
        onAddRelation={(entity) => openRelation("add-relation", entity)}
        onEditRelations={(entity) => openRelation("edit-relations", entity)}
        onManageRelations={(entity) => openRelation("edit-relations", entity)}
        onAddAddress={(entity) => openResource(entity || currentEntity, "address")}
        onRemoveAddress={(entity) => removeAddress(entity || currentEntity)}
        onManageLinks={(entity) => openResource(entity || currentEntity, "links")}
        onAddGeography={(entity) => openGeography(entity || currentEntity)}
        onRemoveGeography={(entity) => removeEntityGeography(entity || currentEntity)}
        categories={categories}
      />

      <GovernanceDisplaySettingsSheet
        open={displaySettingsOpen}
        onOpenChange={setDisplaySettingsOpen}
        organization={governance}
        onSaved={handleChanged}
      />

      <GovernanceOrganizationSheet
        open={organizationSheetOpen}
        onOpenChange={(value) => {
          setOrganizationSheetOpen(value);
          if (!value) setOrganizationSheetEntity(null);
        }}
        record={organizationSheetEntity}
        defaultDomain={governance?.domain ?? expectedDomain}
        categories={categories}
        onSaved={handleChanged}
      />

      <GovernanceRelationDialog
        open={relationOpen}
        onOpenChange={setRelationOpen}
        mode={relationMode}
        sourceEntity={relationSource}
        childEntities={relationChildren}
        categories={categories}
        onCompleted={handleChanged}
      />

      <GovernancePositionSheet
        open={positionOpen}
        record={positionEditRecord}
        onOpenChange={(value) => { setPositionOpen(value); if (!value) { setPositionOrganizationId(null); setPositionEditRecord(null); } }}
        defaultOrganizationId={positionOrganizationId}
        onSaved={handleChanged}
      />

      {resourceEntity && (
        <GovernanceOrganizationResourceDialogs
          entity={resourceEntity}
          addressOpen={addressOpen}
          onAddressOpenChange={(value) => {
            setAddressOpen(value);
            if (!value && !linksOpen) setResourceEntity(null);
          }}
          linksOpen={linksOpen}
          onLinksOpenChange={(value) => {
            setLinksOpen(value);
            if (!value && !addressOpen) setResourceEntity(null);
          }}
          onSaved={handleChanged}
        />
      )}

      {geographyEntity && (
        <AddGeographyDialog
          open={geographyOpen}
          onOpenChange={(value) => { setGeographyOpen(value); if (!value) setGeographyEntity(null); }}
          governanceId={geographyEntity.id}
          entityName={getGovernanceLabel(geographyEntity)}
          onSaved={handleChanged}
        />
      )}
    </div>
  );
}
