import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import Link from "next/link";
import { toast } from "sonner";
import { Building2, ChevronDown, ChevronRight, ExternalLink, Network, Mail, MapPin, Phone, Search, MoreHorizontal, Plus, Link2, Globe, SlidersHorizontal, Check } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import LoadingState from "@/components/ui/loading-state";
import ErrorState from "@/components/ui/error-state";
import EmptyState from "@/components/ui/empty-state";
import { formatGovernanceDate, getGovernanceInitials, getGovernanceHref } from "@/utils/governance";
import { getGovernanceDisplaySettings } from "@/utils/governanceDisplay";
import { supabase } from "@/lib/supabase/client";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import GovernanceDirectoryPagination from "@/components/governance/GovernanceDirectoryPagination";
import GovernanceAppointmentDialog from "@/components/governance/GovernanceAppointmentDialog";
import GovernanceCardActions from "@/components/governance/GovernanceCardActions";
import GovernanceAppointmentDeleteButton from "@/components/governance/GovernanceAppointmentDeleteButton";
import GovernanceResourceDialogs from "@/components/governance/GovernanceResourceDialogs";
import GovernanceResources from "@/components/governance/GovernanceResources";

const LeafletMap = dynamic(() => import("@/components/geography/LeafletMap"), { ssr: false, loading: () => <div className="flex h-full min-h-[320px] items-center justify-center text-sm text-muted-foreground">Loading map…</div> });
import { useGovernanceOrganizationContext } from "@/hooks/governance/useGovernanceOrganizationContext";
import { GovernanceActionDropdown } from "@/components/governance/GovernanceActionMenu";


function getTermStatus(term, today) {
  const start = term.started_at ? String(term.started_at).slice(0, 10) : null;
  const end = term.ended_at ? String(term.ended_at).slice(0, 10) : null;
  if (start && end && end < start) return { label: "Invalid dates", cardClass: "bg-destructive/5", textClass: "text-destructive" };
  if (start && start > today) return { label: "Upcoming", cardClass: "bg-info/5", textClass: "text-info" };
  if (end && end < today) return { label: "Concluded", cardClass: "bg-warning/5", textClass: "text-warning" };
  if (start && start <= today && (!end || end >= today)) return { label: "Ongoing", cardClass: "bg-success/5", textClass: "text-success" };
  return { label: "Dates unavailable", cardClass: "bg-muted/30", textClass: "text-muted-foreground" };
}

function OrganizationUnit({ node, childrenByParent, canEdit, onSelect, expandedPath, onToggle }) {
  const children = childrenByParent.get(node.id) || [];
  const hasChildren = children.length > 0;
  const open = expandedPath.includes(node.id);

  return (
    <div className="space-y-2">
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <div className="flex items-start gap-3 p-4">
            <Avatar className="h-10 w-10 shrink-0 rounded-lg">
              <AvatarImage src={node.image_url || undefined} alt="" />
              <AvatarFallback className="rounded-lg"><Building2 className="h-4 w-4" /></AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={{ pathname: "/governance/[...path]", query: { path: [node.slug], view: "organization" } }}
                  className="font-medium hover:underline"
                >
                  {node.name}
                </Link>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>{node.position_count || 0} positions</span>
                <span>{node.filled_position_count || 0} filled</span>
              </div>
            </div>
            {hasChildren && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                onClick={() => onToggle(node.id)}
                aria-label={open ? "Collapse unit" : "Expand unit"}
              >
                {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {open && hasChildren && (
        <div className="ml-4 space-y-2 border-l pl-4 sm:ml-6 sm:pl-6">
          {children.map((child) => (
            <OrganizationUnit
              key={child.id}
              node={child}
              childrenByParent={childrenByParent}
              canEdit={canEdit}
              onSelect={onSelect}
              expandedPath={expandedPath}
              onToggle={onToggle}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ReportingNode({ node, childrenByParent, depth = 0 }) {
  const [open, setOpen] = useState(depth < 2);
  const children = childrenByParent.get(node.appointment_id) || [];
  const personLabel = node.is_vacant ? "Vacant" : node.person_name || "Unassigned";
  const positionHref = node.position_slug && node.organization_slug
    ? `/governance/${node.organization_slug}/${node.position_slug}`
    : null;
  const personHref = node.person_slug ? `/person/${node.person_slug}` : null;

  return (
    <div className="relative">
      <Card>
        <CardContent className="p-3 sm:p-4">
          <div className="flex items-center gap-3">
            <Avatar className="h-10 w-10 shrink-0 rounded-lg">
              <AvatarImage src={node.person_avatar_url || node.position_avatar_url || undefined} alt="" />
              <AvatarFallback className="rounded-lg">{getGovernanceInitials(personLabel)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              {positionHref ? (
                <Link href={positionHref} className="block truncate text-sm font-semibold hover:underline">{node.position_name || "Position"}</Link>
              ) : (
                <div className="truncate text-sm font-semibold">{node.position_name || "Position"}</div>
              )}
              {personHref ? (
                <Link href={personHref} className="block truncate text-sm text-muted-foreground hover:underline">{personLabel}</Link>
              ) : (
                <div className="truncate text-sm text-muted-foreground">{personLabel}</div>
              )}
              <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
                <span>{node.organization_name}</span>
                {node.started_at && <span>{formatGovernanceDate(node.started_at)}{node.ended_at ? ` – ${formatGovernanceDate(node.ended_at)}` : ""}</span>}
              </div>
            </div>
            {children.length > 0 && (
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => setOpen((value) => !value)} aria-label={open ? "Collapse reporting branch" : "Expand reporting branch"}>
                {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {open && children.length > 0 && (
        <div className="ml-4 mt-2 space-y-2 border-l pl-4 sm:ml-8 sm:pl-6">
          {children.map((child) => <ReportingNode key={child.appointment_id} node={child} childrenByParent={childrenByParent} depth={depth + 1} />)}
        </div>
      )}
    </div>
  );
}

export default function GovernanceOrganizationOverview({ governance, asOf, canEdit = false, onEdit, onEditPosition, onDeletePosition, onViewTree, onAddPosition, onManageRelations, onAddParent, onAddChild, onAddAddress, onRemoveAddress, onAddGeography, onRemoveGeography, onManageLinks, onDelete, onOpenSettings }) {
  const query = useGovernanceOrganizationContext({ governanceId: governance?.id, asOf });
  const organizations = query.data?.organizations || [];
  const appointments = query.data?.appointments || [];
  const [positionSearch, setPositionSearch] = useState("");
  const [positionView, setPositionView] = useState("appointments");
  const [joinedFrom, setJoinedFrom] = useState("");
  const [joinedTo, setJoinedTo] = useState("");
  const [positionsPage, setPositionsPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [editingContact, setEditingContact] = useState(null);
  const [contactDraft, setContactDraft] = useState("");
  const [editingJoinedId, setEditingJoinedId] = useState(null);
  const [joinedDraft, setJoinedDraft] = useState("");
  const positionsPageSize = 10;
  const [appointmentDialogOpen, setAppointmentDialogOpen] = useState(false);
  const [appointmentRecord, setAppointmentRecord] = useState(null);
  const [appointmentPositionId, setAppointmentPositionId] = useState(null);
  const [appointmentLocationRecord, setAppointmentLocationRecord] = useState(null);
  const [appointmentAddressOpen, setAppointmentAddressOpen] = useState(false);
  const [appointmentGeographyOpen, setAppointmentGeographyOpen] = useState(false);
  const [positionLocationRecord, setPositionLocationRecord] = useState(null);
  const [positionAddressOpen, setPositionAddressOpen] = useState(false);
  const [positionGeographyOpen, setPositionGeographyOpen] = useState(false);
  const [organizationAddressOpen, setOrganizationAddressOpen] = useState(false);
  const [organizationGeographyOpen, setOrganizationGeographyOpen] = useState(false);
  const [organizationLinksOpen, setOrganizationLinksOpen] = useState(false);
  const openPositionResource = (item, resource) => {
    setPositionLocationRecord({
      id: item.position_id,
      name: item.position_name || "Position",
      address: item.address || "",
      lat: item.lat ?? null,
      lng: item.lng ?? null,
      geography_id: item.geography_id || null,
    });
    setPositionAddressOpen(resource === "address");
    setPositionGeographyOpen(resource === "geography");
  };
  const positionsQuery = useQuery({
    queryKey: ["governance-organization-positions", governance?.id],
    enabled: Boolean(governance?.id),
    queryFn: async () => {
      const baseSelect = "id,name,slug,image_url,appointing_organization_id,address,metadata,geography_id,lat,lng,official_phone,official_email,is_primary,is_vacant";
      let { data, error } = await supabase.from("position")
        .select(`${baseSelect},department`)
        .eq("appointing_organization_id", governance.id)
        .order("is_primary", { ascending: false })
        .order("name");
      if (error && /department.*(column|schema cache)|column.*department/i.test(error.message || "")) {
        ({ data, error } = await supabase.from("position")
          .select(baseSelect)
          .eq("appointing_organization_id", governance.id)
          .order("is_primary", { ascending: false })
          .order("name"));
        data = (data || []).map((item) => ({ ...item, department: null }));
      }
      if (error) throw error;

      const positions = data || [];
      if (!positions.length) return [];
      const geographyIds = [...new Set(positions.map((item) => item.geography_id).filter(Boolean))];
      const geographyResult = geographyIds.length
        ? await supabase.from("geographies").select("id,name,official_name,type,parent_id").in("id", geographyIds)
        : { data: [], error: null };
      if (geographyResult.error) throw geographyResult.error;
      const geographiesById = new Map((geographyResult.data || []).map((item) => [item.id, item]));
      const positionsWithGeographies = positions.map((item) => ({
        ...item,
        geographies: geographiesById.get(item.geography_id) || null,
      }));

      const { data: history, error: historyError } = await supabase
        .from("position_appointment")
        .select("position_id")
        .in("position_id", positions.map((item) => item.id));
      if (historyError) throw historyError;
      const counts = new Map();
      (history || []).forEach((item) => counts.set(item.position_id, (counts.get(item.position_id) || 0) + 1));
      return positionsWithGeographies.map((item) => ({
        ...item,
        is_primary: item.is_primary === true,
        appointment_history_count: counts.get(item.id) || 0,
      }));
    },
  });
  const appointmentIds = appointments.map((item) => item.appointment_id || item.id).filter(Boolean);
  const appointmentLocationsQuery = useQuery({
    queryKey: ["governance-appointment-locations", governance?.id, appointmentIds.join(",")],
    enabled: appointmentIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("position_appointment").select("id,geography_id,address,lat,lng,official_phone,official_email,term_id,political_party_id,geographies(id,name,official_name,type,parent_id)").in("id", appointmentIds);
      if (error) throw error;
      const rows = data || [];
      const partyIds = [...new Set(rows.map((item) => item.political_party_id).filter(Boolean))];
      if (!partyIds.length) return rows;
      const partiesResult = await supabase.from("governance").select("id,name,slug,image_url,domain").in("id", partyIds);
      if (partiesResult.error) throw partiesResult.error;
      const partiesById = new Map((partiesResult.data || []).map((party) => [party.id, party]));
      return rows.map((item) => ({ ...item, political_party: partiesById.get(item.political_party_id) || null }));
    },
  });
  const termsQuery = useQuery({
    queryKey: ["governance-terms", governance?.id],
    enabled: Boolean(governance?.id) && Boolean(governance?.has_term || governance?.display_term),
    queryFn: async () => {
      const { data, error } = await supabase.from("governance_term").select("id,name,slug,started_at,ended_at").eq("governance_id", governance.id).order("started_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },
  });
  const termsById = new Map((termsQuery.data || []).map((item) => [item.id, item]));
  const appointmentLocations = new Map((appointmentLocationsQuery.data || []).map((item) => [item.id, { ...item, term: termsById.get(item.term_id) || null }]));

  const organizationResourcesQuery = useQuery({
    queryKey: ["governance-organization-resources", governance?.id],
    enabled: Boolean(governance?.id),
    queryFn: async () => {
      const [attachmentsResult, linksResult] = await Promise.all([
        supabase.from("attachment").select("*").eq("governance_id", governance.id).order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
        supabase.from("link").select("*").eq("governance_id", governance.id).order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
      ]);
      if (attachmentsResult.error) throw attachmentsResult.error;
      if (linksResult.error) throw linksResult.error;
      return { attachments: attachmentsResult.data || [], links: linksResult.data || [] };
    },
  });
  const organizationResources = organizationResourcesQuery.data || { attachments: [], links: [] };

  const { data: locationData } = useQuery({
    queryKey: ["governance-organization-map", governance?.id],
    enabled: Boolean(governance?.id),
    queryFn: async () => {
      const { data, error } = await supabase.from("governance").select("id,address,lat,lng,geom,geography_id,metadata,email,phone,geographies(name,official_name)").eq("id", governance.id).maybeSingle();
      if (error) throw error;
      return data || {};
    },
  });
  const { data: boundary } = useQuery({
    queryKey: ["governance-jurisdiction-geometry", locationData?.geography_id],
    enabled: Boolean(locationData?.geography_id),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_geography_geometry", { p_geography_id: locationData.geography_id });
      if (error) throw error;
      return data?.type === "Feature" ? data.geometry : data?.geometry || data || null;
    },
  });

  const childrenByParent = useMemo(() => {
    const map = new Map();
    organizations.forEach((item) => {
      if (!item.parent_entity_id) return;
      const children = map.get(item.parent_entity_id) || [];
      children.push(item);
      map.set(item.parent_entity_id, children);
    });
    return map;
  }, [organizations]);

  const appointmentsByParent = useMemo(() => {
    const map = new Map();
    appointments.forEach((item) => {
      if (!item.reports_to_position_id || item.reports_to_position_id === item.position_id) return;
      const children = map.get(item.reports_to_position_id) || [];
      children.push(item);
      map.set(item.reports_to_position_id, children);
    });
    return map;
  }, [appointments]);

  const reportingRoots = useMemo(() => {
    const positionIds = new Set(appointments.map((item) => item.position_id));
    return appointments.filter((item) => !item.reports_to_position_id || !positionIds.has(item.reports_to_position_id));
  }, [appointments]);

  const unmapped = useMemo(
    () => appointments.filter((item) => !item.reports_to_position_id),
    [appointments],
  );

  const [expandedPath, setExpandedPath] = useState(() => (governance?.id ? [governance.id] : []));

  const toggleOrganizationUnit = (id) => {
    setExpandedPath((currentPath) => {
      const index = currentPath.indexOf(id);
      if (index >= 0) return currentPath.slice(0, index);
      const parentId = organizations.find((item) => item.id === id)?.parent_entity_id;
      const parentIndex = parentId ? currentPath.indexOf(parentId) : -1;
      return [...(parentIndex >= 0 ? currentPath.slice(0, parentIndex + 1) : []), id];
    });
  };

  const root = organizations.find((item) => item.id === governance?.id) || {
    ...governance,
    depth: 0,
    position_count: appointments.filter((item) => item.organization_id === governance?.id).length,
    filled_position_count: appointments.filter((item) => item.organization_id === governance?.id && !item.is_vacant && item.person_id).length,
  };

  if (query.isLoading) {
    return <LoadingState className="min-h-[50vh]" label="Loading organization" />;
  }

  const domainBase = governance?.domain ? `/${governance.domain}` : "/governance";
  const organizationAppointments = appointments.filter((item) => item.organization_id === governance?.id);
  const hasTerm = Boolean(governance?.has_term || governance?.display_term);
  const today = new Date().toISOString().slice(0, 10);
  const {
    displayTerm, displayDepartment, displayGeography,
    displayPositionContact, displayPositionAddress, displayPositionBoundary,
    displayAppointmentContact, displayAppointmentAddress, displayAppointmentBoundary,
    displayAppointmentPoliticalParty, displayPosition, displayBoundary,
  } = getGovernanceDisplaySettings(governance);
  // Render one row per current appointment. A position may legitimately have
  // multiple simultaneous appointments, so never collapse them to the latest row.
  const currentPositions = query.error ? [] : (positionsQuery.data || []).flatMap((position) => {
    const currentAppointments = position.is_vacant ? [] : organizationAppointments
      .filter((item) => item.position_id === position.id && !item.is_vacant && item.person_id);
    const sharedPosition = {
      ...position,
      position_id: position.id,
      position_name: position.name,
      position_address: position.address || null,
      position_slug: position.slug,
      position_avatar_url: position.image_url,
      position_is_primary: position.is_primary === true,
      organization_slug: governance?.slug,
      address: position.address || locationData?.address || null,
      lat: position.lat ?? position.metadata?.office_lat ?? locationData?.lat ?? locationData?.metadata?.office_lat ?? null,
      lng: position.lng ?? position.metadata?.office_lng ?? locationData?.lng ?? locationData?.metadata?.office_lng ?? null,
      geography_id: position.geography_id || locationData?.geography_id || null,
      geographies: position.geographies || null,
      official_phone: null,
      official_email: null,
    };
    if (!currentAppointments.length) {
      return [{
        ...sharedPosition,
        appointment_id: null,
        person_id: null,
        person_name: null,
        person_slug: null,
        person_avatar_url: null,
        started_at: null,
        ended_at: null,
        is_vacant: position.is_vacant === true,
        position_is_primary: position.is_primary === true,
      }];
    }
    return currentAppointments.map((appointment) => {
      const appointmentId = appointment.appointment_id || appointment.id || null;
      const appointmentLocation = appointmentLocations.get(appointmentId) || {};
      return {
        ...sharedPosition,
        ...appointment,
        ...appointmentLocation,
        position_is_primary: position.is_primary === true,
        appointment_address: appointmentLocation.address || appointment.address || null,
        appointment_geography_id: appointmentLocation.geography_id || appointment.geography_id || null,
        position_id: position.id,
        position_name: position.name,
        position_slug: position.slug,
        position_avatar_url: position.image_url,
        organization_slug: governance?.slug,
        appointment_id: appointmentId,
        address: appointmentLocation.address || appointment.address || position.address || locationData?.address || null,
        address_source: appointmentLocation.address || appointment.address ? "position_appointment" : position.address ? "position" : locationData?.address ? "governance" : "position_appointment",
        lat: appointmentLocation.lat ?? appointment.lat ?? position.lat ?? position.metadata?.office_lat ?? locationData?.lat ?? locationData?.metadata?.office_lat ?? null,
        lng: appointmentLocation.lng ?? appointment.lng ?? position.lng ?? position.metadata?.office_lng ?? locationData?.lng ?? locationData?.metadata?.office_lng ?? null,
        geography_id: appointmentLocation.geography_id || appointment.geography_id || position.geography_id || locationData?.geography_id || null,
        geographies: appointmentLocation.geographies || appointment.geographies || position.geographies || locationData?.geographies || null,
        appointment_geographies: appointmentLocation.geographies || null,
        appointment_geography_id: appointmentLocation.geography_id || appointment.geography_id || null,
        boundary_source: appointmentLocation.geography_id || appointment.geography_id ? "position_appointment" : position.geography_id ? "position" : locationData?.geography_id ? "governance" : "position_appointment",
        official_phone: appointmentLocation.official_phone || appointment.official_phone || null,
        official_email: appointmentLocation.official_email || appointment.official_email || null,
        phone_source: "position_appointment",
        email_source: "position_appointment",
        is_vacant: position.is_vacant === true,
      };
    });
  }).sort((a, b) =>
    Number(Boolean(b.position_is_primary)) - Number(Boolean(a.position_is_primary)) ||
    String(a.position_name || "").localeCompare(String(b.position_name || ""))
  );
  const positionRows = (positionsQuery.data || []).map((position) => {
    const incumbents = currentPositions.filter((item) => item.position_id === position.id && !item.is_vacant && item.person_id);
    return {
      ...position,
      position_id: position.id,
      position_name: position.name,
      position_slug: position.slug,
      organization_slug: governance?.slug,
      incumbent_count: incumbents.length,
      is_primary: position.is_primary === true,
      position_is_primary: position.is_primary === true,
      position_address: position.address || null,
      address: position.address || null,
      official_phone: position.official_phone || null,
      official_email: position.official_email || null,
      geographies: position.geographies || null,
    };
  }).sort((a, b) =>
    Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)) ||
    String(a.position_name || "").localeCompare(String(b.position_name || ""))
  );
  const filteredPositions = currentPositions.filter((item) => {
    const needle = positionSearch.trim().toLowerCase();
    const matchesSearch = !needle || [item.position_name, item.person_name].some((value) => String(value || "").toLowerCase().includes(needle));
    const joined = item.started_at ? String(item.started_at).slice(0, 10) : "";
    return matchesSearch && (!joinedFrom || (joined && joined >= joinedFrom)) && (!joinedTo || (joined && joined <= joinedTo));
  });
  const filteredPositionRows = positionRows.filter((item) => {
    const needle = positionSearch.trim().toLowerCase();
    const matchesSearch = !needle || String(item.position_name || "").toLowerCase().includes(needle);
    return matchesSearch;
  });
  const displayedRows = positionView === "positions" ? filteredPositionRows : filteredPositions;
  const positionsPageCount = Math.max(1, Math.ceil(displayedRows.length / positionsPageSize));
  const paginatedPositions = displayedRows.slice((positionsPage - 1) * positionsPageSize, positionsPage * positionsPageSize);
  const activePositionFilters = Boolean(!displayTerm && (joinedFrom || joinedTo));
  const clearPositionFilters = () => { setJoinedFrom(""); setJoinedTo(""); setPositionsPage(1); };
  const saveInlinePositionField = async (item, field, value, table = "position") => {
    if (!canEdit) return;
    const targetTable = table;
    const targetId = targetTable === "position_appointment" ? item.appointment_id : targetTable === "governance" ? governance?.id : item.position_id;
    if (!targetId) { toast.error("No editable record is available for this value"); return; }
    const { error } = await supabase.from(targetTable).update({ [field]: value || null }).eq("id", targetId);
    if (error) { toast.error(error.message || "Unable to save changes"); return; }
    toast.success("Changes saved");
    await Promise.all([query.refetch(), positionsQuery.refetch(), appointmentLocationsQuery.refetch()]);
  };
  return (
    <div className="min-h-[calc(100vh-5.5rem)] bg-background">
      <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-5 sm:px-6 lg:px-8">
        <section className="grid items-stretch gap-4 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex items-start gap-3">
              <Avatar className="h-14 w-14 shrink-0 rounded-xl sm:h-16 sm:w-16">
                <AvatarImage src={root.image_url || undefined} alt="" />
                <AvatarFallback className="rounded-xl text-lg">{getGovernanceInitials(root.name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{root.name}</h1>
                {root.short_name && <p className="mt-1 text-sm text-muted-foreground">{root.short_name}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {canEdit && <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={onOpenSettings} aria-label="Display settings"><SlidersHorizontal className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>Display settings</TooltipContent></Tooltip>}
                {onViewTree && <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={onViewTree} aria-label="View organization tree"><Network className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>View organization tree</TooltipContent></Tooltip>}
                {canEdit && <GovernanceActionDropdown
                  onViewTree={() => onViewTree?.()}
                  onEdit={() => onEdit?.(governance)}
                  onPrimaryAction={() => onAddPosition?.(governance)}
                  primaryActionLabel="Add Position"
                  onManageRelations={() => onManageRelations?.(governance)}
                  onAddParent={() => onAddParent?.(governance)}
                  onAddChild={() => onAddChild?.(governance)}
                  onAddAddress={() => setOrganizationAddressOpen(true)}
                  onRemoveAddress={() => onRemoveAddress?.(governance)}
                  onAddGeography={() => setOrganizationGeographyOpen(true)}
                  onRemoveGeography={() => onRemoveGeography?.(governance)}
                  onManageLinks={() => setOrganizationLinksOpen(true)}
                  onDelete={() => onDelete?.(governance)}
                  hasAddress={Boolean(locationData?.address || root.address)}
                  hasGeography={Boolean(locationData?.geography_id || root.geography_id)}
                  hasLinks={organizationResources.links.length > 0}
                ><Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label="Organization actions"><MoreHorizontal className="h-5 w-5" /></Button></GovernanceActionDropdown>}
              </div>
            </div>
            {root.description && <p className="text-sm leading-6 text-muted-foreground">{root.description}</p>}
            <div className="space-y-3 text-sm">
              {(root.metadata?.official_email || root.official_email || root.email || locationData?.metadata?.official_email || locationData?.official_email || locationData?.email) && <a className="flex min-w-0 items-center gap-2 hover:underline" href={`mailto:${root.metadata?.official_email || root.official_email || root.email || locationData?.metadata?.official_email || locationData?.official_email || locationData?.email}`}><Mail className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="break-all">{root.metadata?.official_email || root.official_email || root.email || locationData?.metadata?.official_email || locationData?.official_email || locationData?.email}</span></a>}
              {(root.metadata?.official_phone || root.official_phone || root.phone || locationData?.metadata?.official_phone || locationData?.official_phone || locationData?.phone) && <a className="flex items-center gap-2 hover:underline" href={`tel:${root.metadata?.official_phone || root.official_phone || root.phone || locationData?.metadata?.official_phone || locationData?.official_phone || locationData?.phone}`}><Phone className="h-4 w-4 shrink-0 text-muted-foreground" /><span>{root.metadata?.official_phone || root.official_phone || root.phone || locationData?.metadata?.official_phone || locationData?.official_phone || locationData?.phone}</span></a>}
              {root.website && <a className="flex min-w-0 items-center gap-2 underline underline-offset-4 hover:text-foreground" href={root.website} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="break-all">{root.website}</span></a>}
              {(locationData?.address || root.address) && <div className="flex items-start gap-2 text-sm text-muted-foreground"><MapPin className="mt-0.5 h-4 w-4 shrink-0" /><span className="whitespace-pre-wrap">{locationData?.address || root.address}</span></div>}
            </div>
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
              {(locationData?.address || root.address) && <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={() => setOrganizationAddressOpen(true)} aria-label="View or edit organization address"><MapPin className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>{locationData?.address || root.address || "Add organization address"}</TooltipContent></Tooltip>}
              {displayGeography && <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={() => setOrganizationGeographyOpen(true)} aria-label="View or edit organization boundary"><Globe className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>{locationData?.geographies?.official_name || locationData?.geographies?.name || root.geographies?.official_name || root.geographies?.name || (locationData?.geography_id || root.geography_id ? "View or edit boundary" : "Add organization boundary")}</TooltipContent></Tooltip>}
            </div>
          </div>
          {displayGeography && <Card className="min-w-0 overflow-hidden">
            <CardContent className="h-full min-h-[360px] p-0 sm:min-h-[420px]">
              <div className="h-full min-h-[360px] w-full sm:min-h-[420px]">
                <LeafletMap
                  lat={Number(locationData?.lat ?? locationData?.metadata?.office_lat ?? locationData?.metadata?.lat) || 19.076}
                  lng={Number(locationData?.lng ?? locationData?.metadata?.office_lng ?? locationData?.metadata?.lng) || 72.8777}
                  showMarker={(locationData?.lat != null && locationData?.lng != null) || (locationData?.metadata?.office_lat != null && locationData?.metadata?.office_lng != null) || (locationData?.metadata?.lat != null && locationData?.metadata?.lng != null)}
                  zoom={14}
                  boundary={displayBoundary ? boundary || locationData?.geom || null : null}
                  markers={[]}
                  citizenMarker={{ image_url: governance?.image_url || null, label: governance?.name || "Organization" }}
                />
              </div>
              {displayBoundary && !locationData?.geography_id && !locationData?.geom && <div className="border-t px-3 py-2 text-xs text-muted-foreground">No boundary linked yet.</div>}
            </CardContent>
          </Card>}
        </section>

        {hasTerm && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3"><div><h2 className="text-sm font-semibold">Terms</h2><p className="mt-1 text-xs text-muted-foreground">Institutional terms and their recorded periods.</p></div><span className="text-xs text-muted-foreground">{(termsQuery.data || []).length} terms</span></div>
            {termsQuery.isLoading ? <LoadingState label="Loading terms" /> : termsQuery.error ? <ErrorState title="Unable to load terms" /> : (termsQuery.data || []).length ? (
              <div className="grid grid-cols-2 overflow-hidden rounded-md border sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {(termsQuery.data || []).map((term) => {
                  const status = getTermStatus(term, today);
                  return (
                    <div key={term.id} className={`flex min-h-[104px] min-w-0 flex-col justify-center gap-1.5 border-t px-3 py-3 ${status.cardClass}`}>
                      <span className="line-clamp-2 text-sm font-medium">{term.name}</span>
                      <span className="text-xs text-muted-foreground">{formatGovernanceDate(term.started_at) || "Start date unknown"}{term.ended_at ? ` – ${formatGovernanceDate(term.ended_at)}` : " – No end date"}</span>
                      <span className={`text-[11px] font-semibold ${status.textClass}`}>{status.label}</span>
                    </div>
                  );
                })}
              </div>
            ) : <EmptyState className="min-h-0 py-6" title="No terms recorded" />}
          </section>
        )}
        <section className="space-y-3">
          <h2 className="sr-only">Roles and appointments</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="order-1 flex shrink-0 items-center gap-2 rounded-md border px-3 py-2">
<span className={`text-sm ${positionView === "appointments" ? "font-medium text-foreground" : "text-muted-foreground"}`}>Appointments</span>
              <Switch checked={positionView === "positions"} onCheckedChange={(checked) => { setPositionView(checked ? "positions" : "appointments"); setPositionsPage(1); }} aria-label="Switch between Appointments and Positions" />
              <span className={`text-sm ${positionView === "positions" ? "font-medium text-foreground" : "text-muted-foreground"}`}>Positions</span>
            </div>
            <div className="relative order-4 min-w-0 w-full sm:order-2 sm:flex-1 sm:w-auto">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={positionSearch} onChange={(event) => { setPositionSearch(event.target.value); setPositionsPage(1); }} placeholder="Search positions or people…" className="pl-9" aria-label="Search positions or people" />
            </div>
            {!displayTerm && (
            <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
              <Tooltip><TooltipTrigger asChild><Button type="button" variant={activePositionFilters ? "default" : "outline"} size="icon" className="relative order-2 h-10 w-10 shrink-0" aria-label="Filter positions" onClick={() => setFiltersOpen(true)}>
                <SlidersHorizontal className="h-4 w-4" />
                {activePositionFilters && <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-primary" />}
              </Button></TooltipTrigger><TooltipContent>Filter positions</TooltipContent></Tooltip>
              <SheetContent side="right" className="flex h-full w-full flex-col gap-0 overflow-hidden sm:max-w-md">
                <SheetHeader className="shrink-0 border-b pb-4">
                  <SheetTitle>Filter positions</SheetTitle>
                </SheetHeader>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain py-5">
                  {!displayTerm && <div className="space-y-2">
                    <p className="text-sm font-medium">Joining date</p>
                    <Calendar
                      mode="range"
                      numberOfMonths={1}
                      selected={{
                        from: joinedFrom ? new Date(joinedFrom + "T12:00:00") : undefined,
                        to: joinedTo ? new Date(joinedTo + "T12:00:00") : undefined,
                      }}
                      onSelect={(range) => {
                        setJoinedFrom(range?.from ? `${range.from.getFullYear()}-${String(range.from.getMonth() + 1).padStart(2, "0")}-${String(range.from.getDate()).padStart(2, "0")}` : "");
                        setJoinedTo(range?.to ? `${range.to.getFullYear()}-${String(range.to.getMonth() + 1).padStart(2, "0")}-${String(range.to.getDate()).padStart(2, "0")}` : "");
                        setPositionsPage(1);
                      }}
                    />
                  </div>}

                </div>
                <div className="mt-auto flex shrink-0 justify-between gap-2 border-t bg-background pt-4">
                  <Button type="button" variant="ghost" onClick={clearPositionFilters}>Clear filters</Button>
                  <Button type="button" onClick={() => setFiltersOpen(false)}>Apply filters</Button>
                </div>
              </SheetContent>
            </Sheet>
            )}
            {canEdit && <Tooltip><TooltipTrigger asChild><Button type="button" size="icon" variant="outline" className="order-3 h-10 w-10 shrink-0" aria-label="Add position" onClick={() => onAddPosition?.(governance)}><Plus className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>Add position</TooltipContent></Tooltip>}
          </div>
          {query.error && positionView === "appointments" ? <ErrorState title="Unable to load current appointments" description={query.error.message || "The organization appointment data could not be loaded."} /> : positionsQuery.isLoading ? <LoadingState label="Loading positions" /> : positionsQuery.error ? <ErrorState title="Unable to load positions" description={positionsQuery.error.message || "The position list could not be loaded."} /> : displayedRows.length ? (
            <div className="overflow-hidden rounded-lg border">
              <TooltipProvider>
                <Table>
                  <TableHeader>
                    {positionView === "appointments" ? (
                    <TableRow><TableHead>Person</TableHead>{displayPosition && <TableHead>Position</TableHead>}{displayTerm && <TableHead>Term</TableHead>}{displayAppointmentPoliticalParty && <TableHead>Party</TableHead>}{displayDepartment && <TableHead className="hidden md:table-cell">Department</TableHead>}{displayAppointmentContact && <><TableHead className="hidden lg:table-cell">Phone</TableHead><TableHead className="hidden lg:table-cell">Email</TableHead></>}{displayAppointmentAddress && <TableHead className="hidden md:table-cell">Address</TableHead>}{displayAppointmentBoundary && <TableHead className="hidden xl:table-cell">Boundary</TableHead>}{!displayTerm && <TableHead className="hidden sm:table-cell">Joined</TableHead>}<TableHead className="w-12"><span className="sr-only">Actions</span></TableHead></TableRow>
                  ) : (
                    <TableRow><TableHead>Position</TableHead>{displayDepartment && <TableHead className="hidden md:table-cell">Department</TableHead>}{displayPositionContact && <><TableHead className="hidden lg:table-cell">Phone</TableHead><TableHead className="hidden lg:table-cell">Email</TableHead></>}{displayPositionAddress && <TableHead className="hidden md:table-cell">Address</TableHead>}{displayPositionBoundary && <TableHead className="hidden xl:table-cell">Boundary</TableHead>}<TableHead className="w-12"><span className="sr-only">Actions</span></TableHead></TableRow>
                  )}
                  </TableHeader>
                  {positionView === "appointments" ? (
                  <TableBody>
                    {paginatedPositions.map((item) => {
                      const positionHref = item.position_slug && item.organization_slug ? `${domainBase}/${item.organization_slug}/${item.position_slug}` : null;
                      const personHref = item.person_slug ? `/person/${item.person_slug}` : null;
                      const vacant = item.is_vacant === true;
                      return (
                        <TableRow
                          key={item.appointment_id || item.position_id}
                          className={item.position_is_primary ? "border-l-2 border-l-success bg-success/5" : ""}
                        >
                          <TableCell className="max-w-[220px]">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Avatar className="h-8 w-8 shrink-0 rounded-md">
                                <AvatarImage src={!vacant ? item.person_avatar_url || undefined : undefined} alt="" />
                                <AvatarFallback className="rounded-md text-xs">{getGovernanceInitials(vacant ? "Vacant" : item.person_name || "Unassigned")}</AvatarFallback>
                              </Avatar>
                              <div className="min-w-0">
                                <Tooltip>
                                  <TooltipTrigger asChild><div className="min-w-0">
                                    {personHref && !vacant ? <Link href={personHref} className="block truncate text-sm hover:underline">{item.person_name}</Link> : <span className={`block truncate text-sm ${vacant ? "text-muted-foreground" : ""}`}>{vacant ? "Vacant" : item.person_name || "Unassigned"}</span>}
                                  </div></TooltipTrigger>
                                  <TooltipContent>{vacant ? "Vacant — no current person assigned" : item.person_name || "No current person assigned"}</TooltipContent>
                                </Tooltip>
                              </div>
                            </div>
                          </TableCell>
                          {displayPosition && <TableCell className="max-w-[280px]">
                            <Tooltip><TooltipTrigger asChild><div className="min-w-0">{positionHref ? <Link href={positionHref} className="block truncate font-medium hover:underline">{item.position_name || "Position"}</Link> : <span className="block truncate font-medium">{item.position_name || "Position"}</span>}</div></TooltipTrigger><TooltipContent>{item.position_name || "Position"}</TooltipContent></Tooltip>
                          </TableCell>}
                {displayTerm && <TableCell className="text-sm">
                  {item.term_id
                    ? item.term?.name || item.term_name || "—"
                    : item.started_at
                      ? formatGovernanceDate(item.started_at)
                      : "—"}
                </TableCell>}
                {displayAppointmentPoliticalParty && <TableCell className="w-20">
                            {item.political_party ? <Tooltip><TooltipTrigger asChild><Link href={getGovernanceHref(item.political_party) || "/governance"} aria-label={item.political_party.name} className="inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"><Avatar className="h-8 w-8 rounded-md border"><AvatarImage src={item.political_party.image_url || undefined} alt={item.political_party.name} /><AvatarFallback className="rounded-md text-[9px]">{getGovernanceInitials(item.political_party.name)}</AvatarFallback></Avatar></Link></TooltipTrigger><TooltipContent>{item.political_party.name}</TooltipContent></Tooltip> : <span className="text-muted-foreground">—</span>}
                          </TableCell>}
                {displayDepartment && <TableCell className="hidden max-w-[180px] md:table-cell"><span className="text-sm text-muted-foreground">{item.department || "—"}</span></TableCell>}
                          {displayAppointmentContact && <TableCell className="hidden max-w-[150px] lg:table-cell">
                            {canEdit && item.appointment_id ? (
                              <Popover open={editingContact === `${item.appointment_id}:phone`} onOpenChange={(open) => { if (open) { setEditingContact(`${item.appointment_id}:phone`); setContactDraft(item.official_phone || ""); } else setEditingContact(null); }}>
                                <Tooltip><TooltipTrigger asChild><PopoverTrigger asChild><button type="button" className="max-w-full truncate text-left text-sm text-muted-foreground hover:text-foreground" onDoubleClick={() => { setEditingContact(`${item.appointment_id}:phone`); setContactDraft(item.official_phone || ""); }}>{item.official_phone || "—"}</button></PopoverTrigger></TooltipTrigger><TooltipContent>Double-click to edit phone</TooltipContent></Tooltip>
                                <PopoverContent align="start" className="w-72 space-y-3">
                                  <Input autoFocus value={contactDraft} aria-label="Edit appointment phone" onChange={(event) => setContactDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setEditingContact(null); }} />
                                  <div className="flex items-center justify-end gap-1">
                                    <Button size="sm" variant="ghost" onClick={() => { setContactDraft(""); void saveInlinePositionField(item, "official_phone", "", "position_appointment"); setEditingContact(null); }}>Clear</Button>
                                    <Button size="sm" variant="ghost" onClick={() => setEditingContact(null)}>Cancel</Button>
                                    <Button size="icon" className="h-8 w-8" aria-label="Save phone" onClick={async () => { await saveInlinePositionField(item, "official_phone", contactDraft.trim(), "position_appointment"); setEditingContact(null); }}><Check className="h-4 w-4" /></Button>
                                  </div>
                                </PopoverContent>
                              </Popover>
                            ) : <span className="text-sm text-muted-foreground">{item.official_phone ? <a href={`tel:${item.official_phone}`} className="hover:underline">{item.official_phone}</a> : "—"}</span>}
                          </TableCell>}
                {displayAppointmentContact && <TableCell className="hidden max-w-[190px] lg:table-cell">
                            {canEdit && item.appointment_id ? (
                              <Popover open={editingContact === `${item.appointment_id}:email`} onOpenChange={(open) => { if (open) { setEditingContact(`${item.appointment_id}:email`); setContactDraft(item.official_email || ""); } else setEditingContact(null); }}>
                                <Tooltip><TooltipTrigger asChild><PopoverTrigger asChild>
                                  <button type="button" className="max-w-full truncate text-left text-sm text-muted-foreground hover:text-foreground" onDoubleClick={() => { setEditingContact(`${item.appointment_id}:email`); setContactDraft(item.official_email || ""); }}>{item.official_email || "—"}</button></PopoverTrigger></TooltipTrigger><TooltipContent>Double-click to edit email</TooltipContent></Tooltip>
                                <PopoverContent align="start" className="w-80 space-y-3">
                                  <Input autoFocus type="email" value={contactDraft} aria-label="Edit appointment email" onChange={(event) => setContactDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setEditingContact(null); }} />
                                  <div className="flex items-center justify-end gap-1">
                                    <Button size="sm" variant="ghost" onClick={() => { setContactDraft(""); void saveInlinePositionField(item, "official_email", "", "position_appointment"); setEditingContact(null); }}>Clear</Button>
                                    <Button size="sm" variant="ghost" onClick={() => setEditingContact(null)}>Cancel</Button>
                                    <Button size="icon" className="h-8 w-8" aria-label="Save email" onClick={async () => { await saveInlinePositionField(item, "official_email", contactDraft.trim(), "position_appointment"); setEditingContact(null); }}><Check className="h-4 w-4" /></Button>
                                  </div>
                                </PopoverContent>
                              </Popover>
                            ) : <span className="text-sm text-muted-foreground">{item.official_email ? <a href={`mailto:${item.official_email}`} className="hover:underline">{item.official_email}</a> : "—"}</span>}
                          </TableCell>}
                          {displayAppointmentAddress && <TableCell className="hidden md:table-cell">
                            {item.appointment_address ? <Tooltip><TooltipTrigger asChild>{canEdit ? <button type="button" onClick={() => { setAppointmentLocationRecord({ ...item, address: item.appointment_address }); setAppointmentAddressOpen(true); }} aria-label={`Edit address for ${item.position_name || "position"}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><MapPin className="h-4 w-4" /></button> : <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.appointment_address)}`} target="_blank" rel="noreferrer" aria-label={`Open map for ${item.position_name || "position"}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><MapPin className="h-4 w-4" /></a>}</TooltipTrigger><TooltipContent>{item.appointment_address}</TooltipContent></Tooltip> : <span className="text-sm text-muted-foreground">—</span>}
                          </TableCell>}
                          {displayAppointmentBoundary && <TableCell className="hidden max-w-[190px] xl:table-cell">
                            {item.appointment_geographies?.name ? <Tooltip><TooltipTrigger asChild><button type="button" onClick={() => { setAppointmentLocationRecord({ ...item, geographies: item.appointment_geographies, geography_id: item.appointment_geography_id }); setAppointmentGeographyOpen(true); }} className="max-w-full truncate text-left text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">{item.appointment_geographies.name}</button></TooltipTrigger><TooltipContent>View or edit boundary: {item.appointment_geographies.name}</TooltipContent></Tooltip> : <span className="text-sm text-muted-foreground">—</span>}
                          </TableCell>}
                {!displayTerm && <TableCell className="hidden sm:table-cell text-sm text-muted-foreground">
                            {canEdit && item.appointment_id ? (
                              <Popover open={editingJoinedId === item.appointment_id} onOpenChange={(open) => { if (open) { setEditingJoinedId(item.appointment_id); setJoinedDraft(item.started_at ? String(item.started_at).slice(0, 10) : ""); } else setEditingJoinedId(null); }}>
                                <PopoverTrigger asChild>
                                  <button type="button" className="text-left" onClick={() => { setEditingJoinedId(item.appointment_id); setJoinedDraft(item.started_at ? String(item.started_at).slice(0, 10) : ""); }}>{vacant || !item.started_at ? "—" : formatGovernanceDate(item.started_at)}</button>
                                </PopoverTrigger>
                                <PopoverContent align="start" className="w-auto space-y-3 p-3">
                                  <Input type="date" value={joinedDraft} onChange={(event) => setJoinedDraft(event.target.value)} aria-label="Edit joining date" />
                                  <div className="flex justify-end gap-2">
                                    <Button size="sm" variant="ghost" onClick={() => setEditingJoinedId(null)}>Cancel</Button>
                                    <Button size="sm" onClick={async () => { const { error } = await supabase.rpc("update_position_appointment_dates", { p_appointment_id: item.appointment_id, p_started_at: joinedDraft ? `${joinedDraft}T00:00:00Z` : null, p_ended_at: item.ended_at ? `${item.ended_at}T00:00:00Z` : null }); if (error) { toast.error(error.message || "Unable to update joining date"); return; } toast.success("Joining date updated"); setEditingJoinedId(null); await Promise.all([query.refetch(), positionsQuery.refetch(), appointmentLocationsQuery.refetch()]); }}>Save</Button>
                                  </div>
                                </PopoverContent>
                              </Popover>
                            ) : <span>{vacant || !item.started_at ? "—" : formatGovernanceDate(item.started_at)}</span>}
                          </TableCell>}
                          <TableCell>
                            {canEdit && item.appointment_id ? <GovernanceAppointmentDeleteButton appointmentId={item.appointment_id} personName={item.person_name} positionName={item.position_name} onAssignPerson={() => { setAppointmentRecord(null); setAppointmentPositionId(item.position_id); setAppointmentDialogOpen(true); }} onEdit={() => { setAppointmentRecord(item); setAppointmentPositionId(item.position_id); setAppointmentDialogOpen(true); }} onManageAddress={() => { setAppointmentLocationRecord(item); setAppointmentAddressOpen(true); }} hasAddress={Boolean(item.appointment_address)} onRemoveAddress={async () => { const { error } = await supabase.rpc("update_position_appointment_location", { p_appointment_id: item.appointment_id, p_address: null, p_lat: null, p_lng: null }); if (error) { toast.error(error.message || "Unable to remove appointment address"); return; } toast.success("Appointment address removed"); await query.refetch({ throwOnError: true }); await positionsQuery.refetch({ throwOnError: true }); await appointmentLocationsQuery.refetch({ throwOnError: true }); }} onManageGeography={() => { setAppointmentLocationRecord(item); setAppointmentGeographyOpen(true); }} hasGeography={Boolean(item.appointment_geography_id)} onRemoveGeography={async () => { const { error } = await supabase.rpc("set_position_appointment_geography", { p_appointment_id: item.appointment_id, p_geography_id: null }); if (error) { toast.error(error.message || "Unable to remove appointment boundary"); return; } toast.success("Appointment boundary removed"); await query.refetch({ throwOnError: true }); await positionsQuery.refetch({ throwOnError: true }); await appointmentLocationsQuery.refetch({ throwOnError: true }); }} onDeleted={async () => { await query.refetch({ throwOnError: true }); await positionsQuery.refetch({ throwOnError: true }); await appointmentLocationsQuery.refetch({ throwOnError: true }); }} /> : canEdit ? <GovernanceCardActions onPrimaryAction={() => { setAppointmentRecord(null); setAppointmentPositionId(item.position_id); setAppointmentDialogOpen(true); }} primaryActionLabel="Assign person" onDelete={item.appointment_history_count ? undefined : () => onDeletePosition?.(item)} entityLabel="position"><span className="block h-8 w-8" aria-hidden="true" /></GovernanceCardActions> : null}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                  ) : (
                  <TableBody>
                    {paginatedPositions.map((item) => {
                      const positionHref = item.position_slug && item.organization_slug ? `${domainBase}/${item.organization_slug}/${item.position_slug}` : null;
                      const boundaryName = item.geographies?.name;
                      const startEdit = (field) => { setEditingContact(`position:${item.position_id}:${field}`); setContactDraft(item[field] || ""); };
                      return <TableRow key={item.position_id} className={item.is_primary ? "border-l-2 border-l-success bg-success/5" : ""}>
                        <TableCell className="max-w-[280px]"><div className="min-w-0">{positionHref ? <Link href={positionHref} className="block truncate text-sm font-medium hover:underline">{item.position_name || "Position"}</Link> : <span className="block truncate text-sm font-medium">{item.position_name || "Position"}</span>}<span className="text-xs text-muted-foreground">{query.error ? "Incumbent data unavailable" : item.incumbent_count ? `${item.incumbent_count} ${item.incumbent_count === 1 ? "incumbent" : "incumbents"}` : "Vacant"}</span></div></TableCell>
                        {displayDepartment && <TableCell className="hidden md:table-cell">{canEdit ? <Popover open={editingContact === `position:${item.position_id}:department`} onOpenChange={(open) => { if (open) startEdit("department"); else setEditingContact(null); }}><PopoverTrigger asChild><button type="button" className="max-w-full truncate text-left text-sm text-muted-foreground hover:text-foreground" aria-label={`Edit department for ${item.position_name || "position"}`}>{item.department || "Add department"}</button></PopoverTrigger><PopoverContent align="start" className="w-72 space-y-3"><Input autoFocus value={contactDraft} aria-label="Edit position department" placeholder="Department" onChange={(event) => setContactDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setEditingContact(null); }} /><div className="flex items-center justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => setEditingContact(null)}>Cancel</Button><Button size="icon" className="h-8 w-8" aria-label="Save department" onClick={async () => { await saveInlinePositionField(item, "department", contactDraft.trim(), "position"); setEditingContact(null); }}><Check className="h-4 w-4" /></Button></div></PopoverContent></Popover> : <span className="text-sm text-muted-foreground">{item.department || "—"}</span>}</TableCell>}
{displayPositionContact && <TableCell className="hidden lg:table-cell max-w-[150px]">
                          {canEdit ? <Popover open={editingContact === `position:${item.position_id}:official_phone`} onOpenChange={(open) => open ? startEdit("official_phone") : setEditingContact(null)}>
                            <Tooltip><TooltipTrigger asChild><PopoverTrigger asChild><button type="button" className="max-w-full truncate text-left text-sm text-muted-foreground hover:text-foreground">{item.official_phone || "—"}</button></PopoverTrigger></TooltipTrigger><TooltipContent>Edit position phone</TooltipContent></Tooltip>
                            <PopoverContent align="start" className="w-72 space-y-3"><Input autoFocus value={contactDraft} aria-label="Edit position phone" onChange={(event) => setContactDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setEditingContact(null); }} /><div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => setEditingContact(null)}>Cancel</Button><Button size="sm" onClick={async () => { await saveInlinePositionField(item, "official_phone", contactDraft.trim(), "position"); setEditingContact(null); }}>Save</Button></div></PopoverContent>
                          </Popover> : <span className="text-sm text-muted-foreground">{item.official_phone ? <a href={`tel:${item.official_phone}`} className="hover:underline">{item.official_phone}</a> : "—"}</span>}
                        </TableCell>}
                        {displayPositionContact && <TableCell className="hidden lg:table-cell max-w-[190px]">
                          {canEdit ? <Popover open={editingContact === `position:${item.position_id}:official_email`} onOpenChange={(open) => open ? startEdit("official_email") : setEditingContact(null)}>
                            <Tooltip><TooltipTrigger asChild><PopoverTrigger asChild><button type="button" className="max-w-full truncate text-left text-sm text-muted-foreground hover:text-foreground">{item.official_email || "—"}</button></PopoverTrigger></TooltipTrigger><TooltipContent>Edit position email</TooltipContent></Tooltip>
                            <PopoverContent align="start" className="w-80 space-y-3"><Input autoFocus type="email" value={contactDraft} aria-label="Edit position email" onChange={(event) => setContactDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setEditingContact(null); }} /><div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => setEditingContact(null)}>Cancel</Button><Button size="sm" onClick={async () => { await saveInlinePositionField(item, "official_email", contactDraft.trim(), "position"); setEditingContact(null); }}>Save</Button></div></PopoverContent>
                          </Popover> : <span className="text-sm text-muted-foreground">{item.official_email ? <a href={`mailto:${item.official_email}`} className="hover:underline">{item.official_email}</a> : "—"}</span>}
                        </TableCell>}
                        {displayPositionAddress && <TableCell className="hidden md:table-cell">{item.position_address ? <Tooltip><TooltipTrigger asChild>{canEdit ? <button type="button" onClick={() => openPositionResource(item, "address")} aria-label={`Edit address for ${item.position_name || "position"}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><MapPin className="h-4 w-4" /></button> : <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.position_address)}`} target="_blank" rel="noreferrer" aria-label={`Open map for ${item.position_name || "position"}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><MapPin className="h-4 w-4" /></a>}</TooltipTrigger><TooltipContent>{item.position_address}</TooltipContent></Tooltip> : <span className="text-sm text-muted-foreground">—</span>}</TableCell>}
                        {displayPositionBoundary && <TableCell className="hidden xl:table-cell max-w-[190px]">{canEdit ? <button type="button" onClick={() => openPositionResource(item, "geography")} className="block max-w-full truncate text-left text-sm text-muted-foreground hover:text-foreground hover:underline" aria-label={`Edit boundary for ${item.position_name || "position"}`}>{boundaryName || "Add boundary"}</button> : <span className="block truncate text-sm text-muted-foreground">{boundaryName || "—"}</span>}</TableCell>}
                        <TableCell className="w-12">{canEdit ? <GovernanceCardActions onEdit={() => onEditPosition?.(item)} editLabel="Edit position" onPrimaryAction={() => { setAppointmentRecord(null); setAppointmentPositionId(item.position_id); setAppointmentDialogOpen(true); }} primaryActionLabel="Assign person" onDelete={item.appointment_history_count ? undefined : () => onDeletePosition?.(item)} entityLabel="position"><span className="block h-8 w-8" aria-hidden="true" /></GovernanceCardActions> : null}</TableCell>
                      </TableRow>;
                    })}
                  </TableBody>
                  )}
                </Table>
              </TooltipProvider>
            </div>
          ) : (
            <EmptyState title={currentPositions.length ? "No matching positions" : "No positions found"} description={currentPositions.length ? "Try changing your search or date range." : canEdit ? "Add the first position for this organization." : "No positions have been recorded."} />
          )}
          <GovernanceDirectoryPagination page={positionsPage} pageCount={positionsPageCount} total={displayedRows.length} pageSize={positionsPageSize} onPageChange={setPositionsPage} />
        </section>
        <section className="pt-5">
          <GovernanceResources title="Media and documents" governanceId={governance?.id} attachments={organizationResources.attachments} links={[]} canEdit={canEdit} showEmptyStateWhenEmpty onChanged={() => organizationResourcesQuery.refetch()} />
        </section>
        <section className="space-y-3 border-t pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Links and References</h2>
              <p className="text-sm text-muted-foreground">Official websites, source material, and other useful information.</p>
            </div>
            <span className="inline-flex items-center gap-2">
              {canEdit ? <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="relative h-9 w-9" onClick={() => setOrganizationLinksOpen(true)} aria-label={`Manage links and references (${organizationResources.links.length})`}><Link2 className="h-4 w-4" />{organizationResources.links.length > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-secondary px-1 text-[10px]">{organizationResources.links.length}</span>}</Button></TooltipTrigger><TooltipContent>Manage links and references</TooltipContent></Tooltip> : <><Link2 className="h-4 w-4 text-muted-foreground" />{organizationResources.links.length > 0 && <span className="rounded-full bg-secondary px-1.5 py-0.5 text-xs">{organizationResources.links.length}</span>}</>}
            </span>
          </div>
          {organizationResources.links.length ? (
            <ol className="space-y-4">
              {organizationResources.links.map((link, index) => {
                const title = link.title || link.provider_name || link.hostname || link.url;
                return (
                  <li key={link.id ?? `${link.url}-${link.sort_order ?? index}`} className="flex min-w-0 gap-3">
                    <span className="w-5 shrink-0 pt-0.5 text-sm text-muted-foreground">{index + 1}.</span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <a href={link.url} target="_blank" rel="noopener noreferrer" className="break-words text-sm font-medium text-blue-600 underline-offset-4 hover:underline dark:text-blue-400">
                        {title}
                      </a>
                      {link.url && <p className="break-all text-xs text-muted-foreground">{link.url}</p>}
                      {link.description && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{link.description}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <EmptyState title="No links or references yet" description={canEdit ? "Add official websites, source material, and other useful links using Manage links." : "No links or references have been added."} className="min-h-32 rounded-md border border-dashed" />
          )}
        </section>
        <GovernanceResourceDialogs
          entity={governance ? { ...governance, address: locationData?.address || governance.address, lat: locationData?.lat, lng: locationData?.lng, geography_id: locationData?.geography_id } : null}
          entityType="governance"
          addressOpen={organizationAddressOpen}
          onAddressOpenChange={setOrganizationAddressOpen}
          geographyOpen={organizationGeographyOpen}
          onGeographyOpenChange={setOrganizationGeographyOpen}
          linksOpen={organizationLinksOpen}
          onLinksOpenChange={setOrganizationLinksOpen}
          onSaved={async () => { await query.refetch({ throwOnError: true }); await positionsQuery.refetch({ throwOnError: true }); await appointmentLocationsQuery.refetch({ throwOnError: true }); await organizationResourcesQuery.refetch({ throwOnError: true }); }}
        />
        <GovernanceResourceDialogs
          entity={positionLocationRecord}
          entityType="position"
          addressOpen={positionAddressOpen}
          onAddressOpenChange={(value) => {
            setPositionAddressOpen(value);
            if (!value && !positionGeographyOpen) setPositionLocationRecord(null);
          }}
          geographyOpen={positionGeographyOpen}
          onGeographyOpenChange={(value) => {
            setPositionGeographyOpen(value);
            if (!value && !positionAddressOpen) setPositionLocationRecord(null);
          }}
          onSaved={async () => {
            await query.refetch({ throwOnError: true });
            await positionsQuery.refetch({ throwOnError: true });
            await appointmentLocationsQuery.refetch({ throwOnError: true });
          }}
        />
        <GovernanceResourceDialogs
          entity={appointmentLocationRecord ? {
            id: appointmentLocationRecord.appointment_id || appointmentLocationRecord.id,
            name: appointmentLocationRecord.person_name ? appointmentLocationRecord.person_name + "'s appointment" : appointmentLocationRecord.position_name || "Appointment",
            address: appointmentLocationRecord.address || "",
            lat: appointmentLocationRecord.lat,
            lng: appointmentLocationRecord.lng,
            geography_id: appointmentLocationRecord.geography_id || null,
          } : null}
          entityType="appointment"
          addressOpen={appointmentAddressOpen}
          onAddressOpenChange={setAppointmentAddressOpen}
          geographyOpen={appointmentGeographyOpen}
          onGeographyOpenChange={setAppointmentGeographyOpen}
          onSaved={async () => { await query.refetch({ throwOnError: true }); await positionsQuery.refetch({ throwOnError: true }); await appointmentLocationsQuery.refetch({ throwOnError: true }); }}
        />
        {canEdit && <GovernanceAppointmentDialog open={appointmentDialogOpen} onOpenChange={setAppointmentDialogOpen} mode="position" organizationId={governance?.id} positionId={appointmentPositionId} record={appointmentRecord} onSaved={async () => { await query.refetch({ throwOnError: true }); await positionsQuery.refetch({ throwOnError: true }); }} />}
      </div>
    </div>
  );
}
