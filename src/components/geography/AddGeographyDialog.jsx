"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ChevronLeft,
  Loader2,
  Search,
  SlidersHorizontal,
  Map,
  List as ListIcon,
} from "lucide-react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase/client";
import { fetchGeographyGeometry } from "@/hooks/geography/useGeographyBrowser";
import { useGovernanceGeography, useGovernanceGeographyMutation } from "@/hooks/geography/useGovernanceGeography";
import {
  GEOGRAPHY_BOUNDARY_CATEGORIES,
  getGeographyBoundaryCategory,
  getGeographyTypeLabel,
} from "@/config/geography/boundaryCategories";

const GeographyTilesMap = dynamic(() => import("@/components/geography/GeographyTilesMap"), { ssr: false });
const LeafletMap = dynamic(() => import("@/components/geography/LeafletMap"), { ssr: false });
const DEFAULT_GEOGRAPHY_FOCUS_ID = "6f3dda25-6cf4-43f2-a5b7-1c8aa9d2113f";
const PAGE_SIZE = 80;

const FIELDS =
  "id,name,official_name,type,category,parent_id,country_code,source_type,source_id,center,metadata,status";

function getGeographyZoom(geographyType) {
  if (geographyType === "state") return 6;
  if (geographyType === "district") return 8;
  if (geographyType === "parliamentary_constituency" || geographyType === "assembly_constituency") return 8;
  if (geographyType === "metropolitan_area" || geographyType === "local_government") return 11;
  if (geographyType === "zone") return 13;
  if (geographyType === "ward") return 14;
  return 10;
}

async function fetchStatesWithCategoryChildren(category) {
  let statesQuery = supabase.from("geographies").select(FIELDS)
    .eq("parent_id", DEFAULT_GEOGRAPHY_FOCUS_ID).eq("type", "state").eq("status", "active")
    .order("name", { ascending: true });
  if (category === "administrative") {
    statesQuery = statesQuery.or("category.eq.administrative,category.is.null");
  }

  const { data: states, error: statesError } = await statesQuery;
  if (statesError) throw statesError;
  if (!states?.length) return [];

  let childrenQuery = supabase.from("geographies").select("parent_id")
    .in("parent_id", states.map((state) => state.id)).eq("status", "active");
  if (category === "administrative") {
    childrenQuery = childrenQuery.eq("type", "district")
      .or("category.eq.administrative,category.is.null");
  } else if (category === "local_government") {
    childrenQuery = childrenQuery.eq("category", "local_government").eq("type", "local_government");
  } else if (category === "metropolitan_area") {
    childrenQuery = childrenQuery.eq("category", "local_government").eq("type", "metropolitan_area");
  } else if (category === "political") {
    childrenQuery = childrenQuery.eq("category", "political")
      .in("type", ["parliamentary_constituency", "assembly_constituency"]);
  }

  const children = [];
  const batchSize = 1000;
  const pagedChildrenQuery = childrenQuery.order("parent_id", { ascending: true });
  for (let offset = 0; ; offset += batchSize) {
    const { data, error } = await pagedChildrenQuery.range(offset, offset + batchSize - 1);
    if (error) throw error;
    children.push(...(data || []));
    if (!data || data.length < batchSize) break;
  }

  const stateIdsWithChildren = new Set(children.map((child) => child.parent_id));
  return states.filter((state) => stateIdsWithChildren.has(state.id));
}

export default function AddGeographyDialog({ open, onOpenChange, governanceId = null, entityId = null, entityType = "governance", entityName, onSaved, selectionOnly = false, value = null, onSelectBoundary, description: descriptionOverride, embedded = false, mapRenderer = "tiles" }) {
  const targetId = entityId || governanceId;
  const [category, setCategory] = useState("administrative");
  const [politicalLevel, setPoliticalLevel] = useState("state");
  const [browseMode, setBrowseMode] = useState("root");
  const [politicalStateFilter, setPoliticalStateFilter] = useState("all");
  const [administrativeLevel, setAdministrativeLevel] = useState("states");
  const [search, setSearch] = useState("");
  const [mobileView, setMobileView] = useState("map");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [browsePath, setBrowsePath] = useState([]);
  const [geometry, setGeometry] = useState(null);
  const [loadingGeometry, setLoadingGeometry] = useState(false);
  const geometryRequestRef = useRef(0);
  const loadMoreRef = useRef(null);

  const { data: relationships = [] } = useGovernanceGeography(targetId, open && !selectionOnly, entityType);
  const { data: stateOptions = [] } = useQuery({ queryKey: ["geography-picker-state-options"], enabled: open, staleTime: 10 * 60 * 1000, queryFn: async () => { const { data, error } = await supabase.from("geographies").select("id,name,official_name,type,parent_id,status,center").eq("parent_id", DEFAULT_GEOGRAPHY_FOCUS_ID).eq("type", "state").eq("status", "active").order("name", { ascending: true }); if (error) throw error; return data || []; } });
  const { data: focusGeography = null } = useQuery({
    queryKey: ["geography-focus-dialog-selection", value],
    enabled: selectionOnly && Boolean(value),
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.from("geographies").select(FIELDS).eq("id", value).eq("status", "active").maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const currentGeography = selectionOnly ? focusGeography : relationships[0]?.geographies || null;
  const currentGeographyId = selectionOnly ? value : relationships[0]?.geography_id || null;
  const { setGeography, isSetting } = useGovernanceGeographyMutation();

  useEffect(() => {
    if (!open) return;

    const nextCategory = currentGeography
      ? getGeographyBoundaryCategory(currentGeography)
      : "administrative";

    setCategory(nextCategory);
    setPoliticalLevel("state");
    setBrowseMode("root");
    setPoliticalStateFilter("all");
    setAdministrativeLevel("states");
    setSearch("");
    setBrowsePath([]);
    setSelected(currentGeography || null);
    setGeometry(null);
    geometryRequestRef.current += 1;
  }, [open, currentGeography, mapRenderer]);

  const isFlatMode = Boolean(search.trim());



  const {
    data: geographyPages,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: [
      "geography-picker",
      category,
      politicalLevel,
      politicalStateFilter,
      administrativeLevel,
      browseMode,
      search.trim(),
      browsePath.map((item) => item.id).join("/"),
    ],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    initialPageParam: 0,
    queryFn: async ({ pageParam = 0 }) => {
      const from = pageParam * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      const needle = search.trim().replace(/[%_]/g, "").slice(0, 80);
      const parent = browsePath[browsePath.length - 1] || null;

      if (!needle && category === "administrative") {
        if (administrativeLevel === "states") {
          const states = await fetchStatesWithCategoryChildren("administrative");
          return { rows: states.slice(from, to + 1), hasMore: false };
        }
        let query = supabase.from("geographies").select(FIELDS)
          .eq("type", "district").eq("status", "active")
          .or("category.eq.administrative,category.is.null")
          .order("name", { ascending: true }).range(from, to);
        if (politicalStateFilter !== "all") query = query.eq("parent_id", politicalStateFilter);
        const { data, error } = await query;
        if (error) throw error;
        return { rows: data || [], hasMore: data?.length === PAGE_SIZE };
      }

      if (!needle && ["local_government", "metropolitan_area"].includes(category)) {
        if (category === "metropolitan_area") {
          const { data, error } = await supabase.from("geographies").select(FIELDS)
            .eq("category", "local_government").eq("type", "metropolitan_area").eq("status", "active")
            .order("name", { ascending: true }).range(from, to);
          if (error) throw error;
          return { rows: data || [], hasMore: data?.length === PAGE_SIZE };
        }
        if (browseMode === "root" || browseMode === "local-bodies") {
          let localQuery = supabase.from("geographies").select(FIELDS)
            .eq("category", "local_government").eq("type", "local_government").eq("status", "active")
            .order("name", { ascending: true }).range(from, to);
          if (politicalStateFilter !== "all") localQuery = localQuery.eq("parent_id", politicalStateFilter);
          const { data, error } = await localQuery;
          if (error) throw error;
          return { rows: data || [], hasMore: data?.length === PAGE_SIZE };
        }
        if (browseMode === "zones" || browseMode === "wards") {
          if (browseMode === "zones") {
            const { data, error } = await supabase.from("geographies").select(FIELDS)
              .eq("parent_id", parent?.id).eq("type", "zone")
              .order("name", { ascending: true }).range(from, to);
            if (error) throw error;
            return { rows: (data || []).filter((row) => row.status === "active"), hasMore: data?.length === PAGE_SIZE };
          }
          const body = browsePath.find((entry) => entry.type === "local_government");
          const zone = browsePath.find((entry) => entry.type === "zone");
          const { data: zones, error: zonesError } = await supabase.from("geographies")
            .select("id").eq("parent_id", body?.id || parent?.id).eq("type", "zone");
          if (zonesError) throw zonesError;
          const parentIds = zone ? [zone.id] : [body?.id || parent?.id, ...(zones || []).map((zone) => zone.id)].filter(Boolean);
          const { data, error } = await supabase.from("geographies").select(FIELDS)
            .in("parent_id", parentIds).eq("type", "ward")
            .order("name", { ascending: true }).range(from, to);
          if (error) throw error;
          return { rows: (data || []).filter((row) => row.status === "active"), hasMore: data?.length === PAGE_SIZE };
        }
      }

      if (!needle && category === "political" && ["all-parliamentary", "all-assembly"].includes(browseMode)) {
        const type = browseMode === "all-parliamentary" ? "parliamentary_constituency" : "assembly_constituency";
        let politicalQuery = supabase.from("geographies").select(FIELDS)
          .eq("category", "political").eq("type", type)
          .order("name", { ascending: true }).range(from, to);
        if (politicalStateFilter !== "all") politicalQuery = politicalQuery.eq("parent_id", politicalStateFilter);
        const { data, error } = await politicalQuery;
        if (error) throw error;
        return { rows: (data || []).filter((row) => row.status === "active"), hasMore: data?.length === PAGE_SIZE };
      }

      if (!needle && category === "political" && politicalLevel === "state") {
        const states = await fetchStatesWithCategoryChildren("political");
        return { rows: states.slice(from, to + 1), hasMore: false };
      }

      if (category === "political" && !needle && politicalLevel === "parliamentary") {
        let politicalQuery = supabase
          .from("geographies")
          .select(FIELDS)
          .eq("category", "political")
          .eq("type", "parliamentary_constituency")
          .order("name", { ascending: true })
          .range(from, to);
        if (politicalStateFilter !== "all") {
          politicalQuery = politicalQuery.eq("parent_id", politicalStateFilter);
        }
        const { data, error } = await politicalQuery;
        if (error) throw error;
        return { rows: (data || []).filter((row) => row.status === "active"), hasMore: data?.length === PAGE_SIZE };
      }

      if (category === "political" && !needle && ["parliamentary", "assembly"].includes(politicalLevel)) {
        let politicalQuery = supabase.from("geographies").select(FIELDS)
          .eq("category", "political")
          .eq("type", politicalLevel === "parliamentary" ? "parliamentary_constituency" : "assembly_constituency")
          .order("name", { ascending: true }).range(from, to);
        if (politicalStateFilter !== "all") politicalQuery = politicalQuery.eq("parent_id", politicalStateFilter);
        const { data, error } = await politicalQuery;
        if (error) throw error;
        return { rows: (data || []).filter((row) => row.status === "active"), hasMore: data?.length === PAGE_SIZE };
      }

      let query = supabase
        .from("geographies")
        .select(FIELDS)
        .order("name", { ascending: true })
        .range(from, to);

      if (category === "administrative") {
        query = query.or("category.eq.administrative,category.is.null");
      } else {
        query = query.eq("category", category === "metropolitan_area" ? "local_government" : category);
        if (category === "metropolitan_area") query = query.eq("type", "metropolitan_area");
      }

      if (isFlatMode) {
        if (needle) {
          const safeNeedle = needle.replace(/["\\]/g, "\\$&");
          const pattern = `%${safeNeedle}%`;
          query = query.or(
            `name.ilike."${pattern}",official_name.ilike."${pattern}"`,
          );
        }
      } else if (!parent) {
        query = query
          .eq("parent_id", DEFAULT_GEOGRAPHY_FOCUS_ID)
          .eq("type", "state")
          .or("category.eq.administrative,category.is.null");
      } else {
        query = query.eq("parent_id", parent.id);
      }

      const { data, error } = await query;
      if (error) throw error;

      return {
        rows: (data || []).filter((row) => row.status === "active"),
        hasMore: data?.length === PAGE_SIZE,
      };
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length : undefined,
  });

  const items = useMemo(
    () => (geographyPages?.pages || []).flatMap((page) => page.rows || []),
    [geographyPages],
  );



  const selectGeography = async (item) => {
    setMobileView("map");
    if (category === "local_government" && item.type === "local_government") {
      const { data: zones = [] } = await supabase.from("geographies").select("id")
        .eq("parent_id", item.id).eq("type", "zone").eq("status", "active");
      const { data: directWards = [] } = await supabase.from("geographies").select("id")
        .eq("parent_id", item.id).eq("type", "ward").eq("status", "active").limit(1);
      setBrowsePath([item]);
      setBrowseMode(zones.length ? "zones" : directWards.length ? "wards" : "local-bodies");
    } else if (category === "local_government" && item.type === "zone") {
      const body = browsePath.find((entry) => entry.type === "local_government");
      setBrowsePath([...(body ? [body] : []), item]);
      setBrowseMode("wards");
    }
    const requestId = ++geometryRequestRef.current;
    setSelected(item);
    setGeometry(null);
    setLoadingGeometry(true);

    try {
      const nextGeometry = await fetchGeographyGeometry(item);
      if (requestId !== geometryRequestRef.current) return;
      setGeometry(nextGeometry);

      // If the row has no stored center (common for imported political
      // boundaries), derive a safe camera target from its geometry bounds.
      const geometryCoordinates = nextGeometry?.type === "Feature" ? nextGeometry.geometry?.coordinates : nextGeometry?.coordinates;
      if (geometryCoordinates) {
        const points = [];
        const visitCoordinates = (value) => {
          if (!Array.isArray(value)) return;
          if (typeof value[0] === "number" && typeof value[1] === "number") {
            points.push(value);
            return;
          }
          value.forEach(visitCoordinates);
        };
        visitCoordinates(geometryCoordinates);
        if (points.length) {
          const bounds = points.reduce((result, point) => ({
            minLng: Math.min(result.minLng, point[0]),
            maxLng: Math.max(result.maxLng, point[0]),
            minLat: Math.min(result.minLat, point[1]),
            maxLat: Math.max(result.maxLat, point[1]),
          }), { minLng: Infinity, maxLng: -Infinity, minLat: Infinity, maxLat: -Infinity });
          setSelected((current) => current?.id === item.id ? {
            ...current,
            center: current.center || {
              lat: (bounds.minLat + bounds.maxLat) / 2,
              lng: (bounds.minLng + bounds.maxLng) / 2,
            },
            bounds: [[bounds.minLng, bounds.minLat], [bounds.maxLng, bounds.maxLat]],
          } : current);
        }
      }
    } catch {
      if (requestId !== geometryRequestRef.current) return;
      setGeometry(null);
    } finally {
      if (requestId === geometryRequestRef.current) setLoadingGeometry(false);
    }
  };

  // Map tiles only carry vector-tile properties, not the complete geography row.
  // Resolve the canonical row and pass it through the same selection path as the list.
  const handleMapFeatureClick = async (feature) => {
    if (!feature?.id) return;

    const { data, error } = await supabase
      .from("geographies")
      .select(FIELDS)
      .eq("id", feature.id)
      .eq("status", "active")
      .maybeSingle();

    if (error) {
      toast.error(error.message || "Unable to load selected boundary");
      return;
    }

    if (!data) {
      toast.error("The selected boundary is no longer available");
      return;
    }

    await selectGeography(data);
  };

  const goBack = () => {
    if (category === "local_government" && browseMode === "wards" && browsePath.some((item) => item.type === "zone")) {
      setBrowsePath((path) => path.filter((item) => item.type !== "zone"));
      setBrowseMode("zones");
    } else if (category === "local_government" && ["zones", "wards"].includes(browseMode)) {
      setBrowsePath([]);
      setBrowseMode("local-bodies");
    } else {
      setBrowsePath([]);
      setBrowseMode("root");
    }
    setSelected(null);
    setGeometry(null);
    setLoadingGeometry(false);
    setSearch("");
    geometryRequestRef.current += 1;
  };

  const backToStates = () => {
    setBrowsePath([]);
    setBrowseMode("root");
    setSelected(null);
    setGeometry(null);
    setSearch("");
  };

  const handleCategoryChange = (value) => {
    setCategory(value);
    setSearch("");
    setBrowseMode(value === "metropolitan_area" ? "metropolitan" : value === "local_government" ? "local-bodies" : value === "political" ? "all-parliamentary" : "root");
    setPoliticalLevel(value === "political" ? "parliamentary" : "state");
    setAdministrativeLevel("states");
    setBrowsePath([]);
    setSelected(null);
    setGeometry(null);
  };


  const resetActiveSelection = () => {
    setSelected(null);
    setGeometry(null);
    setLoadingGeometry(false);
    geometryRequestRef.current += 1;
  };

  const exploreAll = (mode) => {
    const currentPath = browsePath;
    const selectedState = selected?.type === "state" ? selected : currentPath.find((item) => item.type === "state");
    const selectedLocalBody = selected?.type === "local_government"
      ? selected
      : currentPath.find((item) => item.type === "local_government");

    if (["state-districts", "metropolitan", "local-bodies", "assembly-state"].includes(mode)) {
      const context = mode === "metropolitan" || mode === "local-bodies"
        ? selectedState
        : selected;
      setBrowsePath(context ? [context] : []);
    } else if (["zones", "wards"].includes(mode)) {
      const selectedZone = selected?.type === "zone" ? selected : null;
      const selectedState = currentPath.find((item) => item.type === "state");
      const path = [
        ...(selectedState ? [selectedState] : []),
        ...(selectedLocalBody ? [selectedLocalBody] : []),
        ...(mode === "wards" && selectedZone ? [selectedZone] : []),
      ];
      setBrowsePath(path);
    } else if (["all-parliamentary", "all-assembly", "all-districts"].includes(mode)) {
      setBrowsePath([]);
    }
    resetActiveSelection();
    setBrowseMode(mode);
    setSearch("");
  };

  const explorePoliticalLevel = (level) => {
    const state = selected?.type === "state"
      ? selected
      : browsePath.find((item) => item.type === "state");
    setPoliticalLevel(level);
    setPoliticalStateFilter(state?.id || "all");
    setBrowsePath(state ? [state] : []);
    resetActiveSelection();
    setBrowseMode(level === "parliamentary" ? "all-parliamentary" : "all-assembly");
    setSearch("");
  };

  const handleSearchChange = (value) => {
    setSearch(value);
    setBrowsePath([]);
    setBrowseMode("root");
  };

  const handleSave = async () => {
    if (!selected || selected.id === currentGeographyId) return;

    if (selectionOnly) {
      onSelectBoundary?.(selected);
      if (!embedded) onOpenChange?.(false);
      return;
    }

    try {
      await setGeography({ entityId: targetId, entityType, geographyId: selected.id });
      onSaved?.(selected);
      toast.success(currentGeographyId ? "Geography changed" : "Geography added");
      onOpenChange?.(false);
    } catch (error) {
      toast.error(error?.message || "Unable to save geography");
    }
  };

  useEffect(() => {
    if (!loadMoreRef.current || !hasNextPage || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) fetchNextPage();
      },
      { rootMargin: "240px" },
    );

    observer.observe(loadMoreRef.current);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  useEffect(() => {
    if (!open || !currentGeography) return;

    let cancelled = false;

    const loadCurrentGeometry = async () => {
      try {
        const nextGeometry = await fetchGeographyGeometry(currentGeography);
        if (!cancelled) {
          setGeometry(nextGeometry);
          const coordinates = nextGeometry?.type === "Feature" ? nextGeometry.geometry?.coordinates : nextGeometry?.coordinates;
          const points = [];
          const visit = (value) => {
            if (!Array.isArray(value)) return;
            if (typeof value[0] === "number" && typeof value[1] === "number") { points.push(value); return; }
            value.forEach(visit);
          };
          visit(coordinates);
          if (points.length) {
            const bounds = points.reduce((result, point) => ({
              minLng: Math.min(result.minLng, point[0]), maxLng: Math.max(result.maxLng, point[0]),
              minLat: Math.min(result.minLat, point[1]), maxLat: Math.max(result.maxLat, point[1]),
            }), { minLng: Infinity, maxLng: -Infinity, minLat: Infinity, maxLat: -Infinity });
            setSelected((current) => current?.id === currentGeography.id ? {
              ...current,
              center: current.center || { lat: (bounds.minLat + bounds.maxLat) / 2, lng: (bounds.minLng + bounds.maxLng) / 2 },
              bounds: [[bounds.minLng, bounds.minLat], [bounds.maxLng, bounds.maxLat]],
            } : current);
          }
        }
      } catch {
        if (!cancelled) setGeometry(null);
      }
    };

    loadCurrentGeometry();

    return () => {
      cancelled = true;
    };
  }, [open, currentGeography, mapRenderer]);

  const label = selected?.official_name || selected?.name || "Geography";
  const politicalParent = browsePath[browsePath.length - 1] || null;
  const politicalState = selected?.type === "state"
    ? selected
    : browsePath.find((item) => item.type === "state") || null;
  const localBodyContext = browsePath.find((item) => item.type === "local_government") || null;
  const activeLocalBody = selected?.type === "local_government" ? selected : localBodyContext;
  const localGovernmentState = politicalState;
  const { data: localGovernmentAvailability = null, isLoading: isLoadingLocalGovernmentAvailability } = useQuery({
    queryKey: ["geography-local-government-level-availability", localGovernmentState?.id],
    enabled: open && category === "local_government" && Boolean(localGovernmentState?.id),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const [metropolitanResult, localBodyResult] = await Promise.all([
        supabase.from("geographies").select("id").eq("parent_id", localGovernmentState.id)
          .eq("category", "local_government").eq("type", "metropolitan_area").eq("status", "active").limit(1),
        supabase.from("geographies").select("id").eq("parent_id", localGovernmentState.id)
          .eq("category", "local_government").eq("type", "local_government").eq("status", "active").limit(1),
      ]);
      if (metropolitanResult.error) throw metropolitanResult.error;
      if (localBodyResult.error) throw localBodyResult.error;
      return {
        hasMetropolitanAreas: Boolean(metropolitanResult.data?.length),
        hasLocalBodies: Boolean(localBodyResult.data?.length),
      };
    },
  });
  const { data: localBodyChildAvailability = null, isLoading: isLoadingLocalBodyChildren } = useQuery({
    queryKey: ["geography-local-body-child-availability", activeLocalBody?.id],
    enabled: open && category === "local_government" && Boolean(activeLocalBody?.id),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data: zones, error: zonesError } = await supabase.from("geographies")
        .select("id").eq("parent_id", activeLocalBody.id).eq("type", "zone").eq("status", "active");
      if (zonesError) throw zonesError;
      const zoneIds = (zones || []).map((zone) => zone.id);
      const parentIds = [activeLocalBody.id, ...zoneIds];
      const { data: wards, error: wardsError } = await supabase.from("geographies").select("id")
        .in("parent_id", parentIds).eq("type", "ward").eq("status", "active").limit(1);
      if (wardsError) throw wardsError;
      return { hasZones: Boolean(zones?.length), hasWards: Boolean(wards?.length) };
    },
  });
  // When a level button clears the active selection, retain its parent as
  // the camera focus so the child tiles remain framed by their containing area.
  const globalState = stateOptions.find((state) => state.id === politicalStateFilter) || null;
  const contextualMapFocus =
    category === "political" && politicalStateFilter !== "all"
      ? globalState
      : category === "administrative" && administrativeLevel === "districts" && politicalStateFilter !== "all"
        ? globalState
        : category === "local_government" && politicalStateFilter !== "all" && browseMode === "local-bodies"
          ? globalState
          : category === "local_government" && ["zones", "wards"].includes(browseMode)
            ? localBodyContext
            : null;
  // A specifically selected boundary always takes focus, including individual
  // parliamentary and assembly constituencies, wards, and zones.
  const mapFocus = selected || contextualMapFocus;
  const center = mapFocus?.center || { lat: 20.5937, lng: 78.9629 };
  // Keep the overlay scoped to the selected state's complete constituency
  // set. selectedId is passed separately and only controls highlight styling.
  const mapParentId = category === "political"
    ? (politicalStateFilter === "all" ? "__all__" : politicalStateFilter)
    : category === "administrative"
      ? administrativeLevel === "districts" ? (politicalStateFilter === "all" ? "__all__" : politicalStateFilter) : DEFAULT_GEOGRAPHY_FOCUS_ID
      : category === "local_government"
        ? (politicalStateFilter === "all" ? "__all__" : politicalStateFilter)
        : "__all__";
  const mapCategory = category === "metropolitan_area" || category === "local_government"
    ? "local_government"
    : category;
  const mapGeographyType = category === "political"
    ? politicalLevel === "parliamentary" ? "parliamentary_constituency" : "assembly_constituency"
    : category === "metropolitan_area" ? "metropolitan_area"
    : category === "administrative"
      ? administrativeLevel === "districts" ? "district" : "state"
      : browseMode === "zones" ? "zone" : browseMode === "wards" ? "ward" : "local_government";
  const mapBoundary =
    selected && geometry
      ? [
          {
            id: selected.id,
            source_type: selected.source_type,
            source_id: selected.source_id,
            name: label,
            center: selected.center,
            geojson: geometry,
          },
        ]
      : [];



  const mobileFilterDrawer = (
    <Dialog open={mobileFiltersOpen} onOpenChange={setMobileFiltersOpen}>
      <DialogContent className="fixed inset-x-0 bottom-0 top-auto flex max-h-[80dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col gap-3 overflow-y-auto rounded-t-2xl rounded-b-none p-4 sm:max-w-none">
        <DialogTitle>Filter boundaries</DialogTitle>
        <DialogDescription>Choose a boundary category and its level.</DialogDescription>
        <Tabs value={category} onValueChange={(value) => { handleCategoryChange(value); setMobileFiltersOpen(false); }} className="w-full">
          <TabsList className="grid h-auto w-full grid-cols-2">
            {[
              { value: "administrative", label: "Administrative" },
              { value: "political", label: "Political" },
              { value: "local_government", label: "Local Body" },
              { value: "metropolitan_area", label: "Metropolitan" },
            ].map((item) => <TabsTrigger key={item.value} value={item.value} className="min-h-9 px-2 text-xs">{item.label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        {category === "administrative" && <div className="flex items-center justify-between gap-3 rounded-lg border p-3"><span className="text-sm">States / UTs</span><Switch checked={administrativeLevel === "districts"} onCheckedChange={(checked) => { setAdministrativeLevel(checked ? "districts" : "states"); setSelected(null); setGeometry(null); setSearch(""); }} aria-label="Toggle between states and districts" /><span className="text-sm">Districts</span></div>}
        {category === "political" && <div className="flex items-center justify-between gap-3 rounded-lg border p-3"><span className="text-sm">Parliament</span><Switch checked={politicalLevel === "assembly"} onCheckedChange={(checked) => { setPoliticalLevel(checked ? "assembly" : "parliamentary"); setBrowseMode(checked ? "all-assembly" : "all-parliamentary"); resetActiveSelection(); setSearch(""); }} aria-label="Toggle between parliamentary and assembly constituencies" /><span className="text-sm">Assembly</span></div>}
        <Button type="button" onClick={() => setMobileFiltersOpen(false)}>Apply filters</Button>
      </DialogContent>
    </Dialog>
  );

  const browserContent = (
      <div className={embedded
        ? "grid h-full min-h-0 w-full grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:grid-rows-[minmax(0,1fr)_auto]"
        : "grid h-full min-h-0 w-full grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden md:grid-cols-[360px_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)_auto]"
      }>
        <div className="order-1 flex min-w-0 items-center gap-2 border-b bg-background p-2 md:hidden">
          {category !== "metropolitan_area" && <Select value={politicalStateFilter} onValueChange={(value) => { setPoliticalStateFilter(value); setBrowsePath([]); setBrowseMode(category === "local_government" ? "local-bodies" : "root"); setSelected(null); setGeometry(null); setSearch(""); geometryRequestRef.current += 1; }}>
            <SelectTrigger aria-label="State or union territory" className="h-9 min-w-0 w-[38%] shrink-0"><SelectValue placeholder="All India" /></SelectTrigger>
            <SelectContent><SelectItem value="all">All India</SelectItem>{stateOptions.map((state) => <SelectItem key={state.id} value={state.id}>{state.official_name || state.name}</SelectItem>)}</SelectContent>
          </Select>}
          <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => handleSearchChange(event.target.value)} placeholder="Search boundaries" aria-label="Search boundaries" className="h-9 pl-9" /></div>
          <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="Open boundary filters" onClick={() => setMobileFiltersOpen(true)}><SlidersHorizontal className="h-4 w-4" /></Button>
        </div>
        <aside className={`order-2 row-start-2 min-h-0 shrink-0 flex-col border-b md:order-none md:col-start-1 md:row-start-1 md:row-span-2 md:flex md:max-h-none md:border-b-0 md:border-r ${mobileView === "list" ? "flex" : "hidden"} md:flex`}>
          <div className="hidden space-y-2 border-b p-2.5 sm:p-3 md:block">
            <Tabs value={category} onValueChange={handleCategoryChange} className="w-full">
              <TabsList className="grid h-9 w-full grid-cols-4">
                {[
                  { value: "administrative", label: "Administrative" },
                  { value: "political", label: "Political" },
                  { value: "local_government", label: "Local Body" },
                  { value: "metropolitan_area", label: "Metropolitan" },
                ].map((item) => (
                  <TabsTrigger key={item.value} value={item.value} className="px-1.5 text-xs">
                    {item.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            <div className="flex min-w-0 items-center gap-2">
              {category !== "metropolitan_area" && (
                <Select
                  value={politicalStateFilter}
                  onValueChange={(value) => {
                    setPoliticalStateFilter(value);
                    setBrowsePath([]);
                    setBrowseMode(category === "local_government" ? "local-bodies" : "root");
                    setSelected(null);
                    setGeometry(null);
                    setSearch("");
                    geometryRequestRef.current += 1;
                  }}
                >
                  <SelectTrigger aria-label="State or union territory" className={
                    politicalStateFilter === "all" &&
                    (category === "political" || category === "local_government" || (category === "administrative" && administrativeLevel === "districts"))
                      ? "h-9 w-[42%] shrink-0 border-info bg-info/10 text-info ring-1 ring-info"
                      : "h-9 w-[42%] shrink-0"
                  }>
                    <SelectValue placeholder="All India" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All India</SelectItem>
                    {stateOptions.map((state) => <SelectItem key={state.id} value={state.id}>{state.official_name || state.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => handleSearchChange(event.target.value)}
                  placeholder="Search..."
                  aria-label="Search boundaries"
                  className="h-9 pl-9"
                />
              </div>
            </div>

            {category === "administrative" && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Browse</span>
                <div className="flex items-center gap-2">
                  <span className={administrativeLevel === "states" ? "text-xs font-medium" : "text-xs text-muted-foreground"}>States / UTs</span>
                  <Switch
                    checked={administrativeLevel === "districts"}
                    onCheckedChange={(checked) => { setAdministrativeLevel(checked ? "districts" : "states"); setSelected(null); setGeometry(null); setSearch(""); }}
                    aria-label="Toggle between states and districts"
                  />
                  <span className={administrativeLevel === "districts" ? "text-xs font-medium" : "text-xs text-muted-foreground"}>Districts</span>
                </div>
              </div>
            )}
            {category === "political" && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Constituencies</span>
                <div className="flex items-center gap-2">
                  <span className={politicalLevel === "parliamentary" ? "text-xs font-medium" : "text-xs text-muted-foreground"}>Parliament</span>
                  <Switch
                    checked={politicalLevel === "assembly"}
                    onCheckedChange={(checked) => { setPoliticalLevel(checked ? "assembly" : "parliamentary"); setBrowseMode(checked ? "all-assembly" : "all-parliamentary"); resetActiveSelection(); setSearch(""); }}
                    aria-label="Toggle between parliamentary and assembly constituencies"
                  />
                  <span className={politicalLevel === "assembly" ? "text-xs font-medium" : "text-xs text-muted-foreground"}>Assembly</span>
                </div>
              </div>
            )}
            {category === "local_government" && selected?.type === "local_government" && (
              <div className="flex flex-wrap gap-2">
                {localBodyChildAvailability?.hasZones && <Button type="button" size="sm" variant="outline" onClick={() => exploreAll("zones")}>Zones</Button>}
                {localBodyChildAvailability?.hasWards && <Button type="button" size="sm" variant="outline" onClick={() => exploreAll("wards")}>Wards</Button>}
              </div>
            )}
            {category === "local_government" && ["zones", "wards"].includes(browseMode) && (
              <Button type="button" size="sm" variant="ghost" onClick={goBack}><ChevronLeft className="mr-1 h-4 w-4" />Back</Button>
            )}
          </div>

          <ScrollArea className="min-h-0 flex-1">
            <div className="p-1.5 sm:p-2">
              {isLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading boundaries...
                </div>
              ) : items.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  No boundaries found.
                </div>
              ) : (
                <>
                  {items.map((item) => {
                    const isSelected = selected?.id === item.id;

                    return (
                      <div
                        key={item.id}
                        className={
                          "flex w-full items-center gap-3 border-b px-3 py-2.5 last:border-b-0 " +
                          (isSelected ? "bg-accent" : "hover:bg-muted")
                        }
                      >
                        <button
                          type="button"
                          onClick={() => selectGeography(item)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left sm:gap-3"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {item.official_name || item.name}
                            </span>

                          </span>
                        </button>


                      </div>
                    );
                  })}

                  <div ref={loadMoreRef} className="flex min-h-10 items-center justify-center">
                    {isFetchingNextPage ? (
                      <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Loading more boundaries...
                      </div>
                    ) : hasNextPage ? (
                      <span className="py-3 text-xs text-muted-foreground">
                        Scroll for more boundaries
                      </span>
                    ) : (
                      <span className="py-3 text-xs text-muted-foreground">
                        All boundaries loaded
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          </ScrollArea>
        </aside>

        <main className={`relative order-3 row-start-2 min-h-0 min-w-0 flex-1 overflow-hidden bg-muted/20 md:order-none md:col-start-2 md:row-start-1 md:min-h-0 md:flex-none ${mobileView === "list" ? "hidden md:block" : "block"}`}>
          {mapRenderer === "tiles" ? (
            <GeographyTilesMap
              key="geography-hierarchy-map"
              lat={Number(center?.lat) || 20.5937}
              lng={Number(center?.lng) || 78.9629}
              zoom={mapFocus ? getGeographyZoom(mapFocus.type) : 4}
              // Wait for selected geometry bounds before animating. This avoids
              // an initial center/zoom followed by a second bounds animation.
              focusEnabled={!mapFocus || Boolean(mapFocus.bounds) || !loadingGeometry}
              parentId={mapParentId}
              selectedId={selected?.id || null}
              category={mapCategory}
              geographyType={mapGeographyType}
              selectedBounds={mapFocus?.bounds || null}
              onFeatureClick={handleMapFeatureClick}
            />
          ) : (
            <LeafletMap
              key={selected?.id || "empty-boundary-map"}
              lat={Number(center?.lat) || 20.5937}
              lng={Number(center?.lng) || 78.9629}
              boundaries={mapBoundary}
              selectedBoundaryId={selected?.id || null}
              showMarker={false}
              zoom={12}
              onChange={() => {}}
              onBoundaryClick={() => {}}
            />
          )}

          {loadingGeometry && (
            <div className="absolute right-3 top-3 flex items-center gap-2 rounded-md border bg-background/90 px-3 py-2 text-xs text-muted-foreground shadow-sm">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading boundary...
            </div>
          )}

        </main>

        <div className="order-4 row-start-3 flex min-w-0 shrink-0 flex-row items-center justify-between gap-2 border-t bg-background px-3 py-2.5 sm:gap-4 sm:px-5 sm:py-3 md:order-none md:col-start-2 md:row-start-2">
          <div className="min-w-0 flex-1">
            {selected ? (
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <p className="truncate text-sm font-semibold">{label}</p>
                <p className="min-w-0 text-xs text-muted-foreground">
                  {descriptionOverride || (entityName ? `For ${entityName}` : getGeographyTypeLabel(selected.type))}
                </p>
              </div>
            ) : (
              <p className="text-sm font-medium">No boundary selected</p>
            )}
          </div>

          <div className="flex min-w-0 items-center justify-end gap-2">
            <div className="flex shrink-0 items-center rounded-md border p-0.5 md:hidden" role="group" aria-label="Boundary view"><Button type="button" size="sm" variant={mobileView === "map" ? "default" : "ghost"} className="h-8 gap-1.5 px-2.5" onClick={() => setMobileView("map")} aria-pressed={mobileView === "map"}><Map className="h-4 w-4" /><span>Map</span></Button><Button type="button" size="sm" variant={mobileView === "list" ? "default" : "ghost"} className="h-8 gap-1.5 px-2.5" onClick={() => setMobileView("list")} aria-pressed={mobileView === "list"}><ListIcon className="h-4 w-4" /><span>List</span></Button></div>
          {!embedded && <div className="flex shrink-0 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange?.(false)}
              disabled={!selectionOnly && isSetting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={(!selectionOnly && isSetting) || !selected || selected.id === currentGeographyId || loadingGeometry}
            >
              {selectionOnly ? "Apply focus" : isSetting ? "Saving..." : currentGeographyId ? "Change boundary" : "Add geography"}
            </Button>
          </div>}
          </div>
        </div>
      </div>
    );

  if (embedded) return <>{browserContent}{mobileFilterDrawer}</>;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[90vh] sm:w-[96vw] sm:rounded-lg">
        <DialogTitle className="sr-only">
          {selectionOnly ? "Choose geographic focus" : currentGeographyId ? "Change boundary" : "Add geography"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {descriptionOverride || (entityName ? `Boundary for ${entityName}` : "Select a geographic boundary.")}
        </DialogDescription>
        {browserContent}
        {mobileFilterDrawer}
      </DialogContent>
    </Dialog>
  );
}
