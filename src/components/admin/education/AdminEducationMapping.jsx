"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, GraduationCap, Loader2, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMyProfile } from "@/hooks/user/useMyProfile";
import { supabase } from "@/lib/supabase/client";
import { queryKeys } from "@/lib/queryKeys";

function normalize(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function metadataValue(metadata, keys) {
  for (const key of keys) {
    const value = metadata?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function initialDraft(row, states, districts) {
  const metadata = row.metadata || {};
  const stateName = metadataValue(metadata, ["aishe_state", "state", "state_name"]);
  const districtName = metadataValue(metadata, ["aishe_district", "district", "district_name"]);
  const matchingStates = states.filter((state) => normalize(state.name) === normalize(stateName));
  const stateId = matchingStates.length === 1 ? matchingStates[0].id : "";
  const matchingDistricts = stateId
    ? districts.filter((district) => {
        if (district.parent_id !== stateId) return false;
        return [district.name, ...(district.other_names || [])].some((label) => normalize(label) === normalize(districtName));
      })
    : [];
  return {
    stateId,
    districtId: matchingDistricts.length === 1 ? matchingDistricts[0].id : "",
  };
}

export default function AdminEducationMapping() {
  const queryClient = useQueryClient();
  const { data: profile, isLoading: profileLoading } = useMyProfile();
  const isAdmin = profile?.role === "admin" || profile?.role === "super_admin";
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [drafts, setDrafts] = useState({});
  const [savingId, setSavingId] = useState(null);

  const {
    data: institutions = [],
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.admin.educationMapping,
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("education")
        .select("id,name,source_id,institution_type,website,metadata,geography_id")
        .is("geography_id", null)
        .order("name", { ascending: true })
        .limit(1000);
      if (error) throw error;
      return data || [];
    },
    staleTime: 15000,
  });

  const { data: geographyRows = [], isLoading: geographyLoading } = useQuery({
    queryKey: queryKeys.admin.educationMappingGeographies,
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("geographies")
        .select("id,name,type,parent_id,other_names,status")
        .in("type", ["state", "district"])
        .eq("status", "active")
        .order("name", { ascending: true })
        .limit(1200);
      if (error) throw error;
      return data || [];
    },
    staleTime: 5 * 60 * 1000,
  });

  const states = useMemo(() => geographyRows.filter((row) => row.type === "state"), [geographyRows]);
  const districts = useMemo(() => geographyRows.filter((row) => row.type === "district"), [geographyRows]);

  useEffect(() => {
    if (!institutions.length || !states.length) return;
    setDrafts((current) => {
      const next = { ...current };
      for (const row of institutions) {
        if (!next[row.id]) next[row.id] = initialDraft(row, states, districts);
      }
      return next;
    });
  }, [institutions, states, districts]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return institutions.filter((row) => {
      const metadata = row.metadata || {};
      const sourceState = metadataValue(metadata, ["aishe_state", "state", "state_name"]);
      const sourceDistrict = metadataValue(metadata, ["aishe_district", "district", "district_name"]);
      const draft = drafts[row.id] || {};
      const selectedState = states.find((state) => state.id === draft.stateId);
      const matchesState = stateFilter === "all" || normalize(sourceState) === normalize(stateFilter);
      const matchesSearch = !needle || [
        row.name,
        row.source_id,
        row.institution_type,
        sourceState,
        sourceDistrict,
        selectedState?.name,
      ].some((value) => String(value || "").toLowerCase().includes(needle));
      return matchesState && matchesSearch;
    });
  }, [institutions, search, stateFilter, drafts, states]);

  const sourceStates = useMemo(() => [...new Set(
    institutions.map((row) => metadataValue(row.metadata, ["aishe_state", "state", "state_name"])).filter(Boolean),
  )].sort((a, b) => a.localeCompare(b)), [institutions]);

  const updateDraft = (id, changes) => {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], ...changes } }));
  };

  const saveMapping = async (row) => {
    const draft = drafts[row.id] || {};
    const district = districts.find((item) => item.id === draft.districtId);
    const state = states.find((item) => item.id === draft.stateId);
    if (!state) return toast.error("Select the institution's state.");
    if (!district || district.parent_id !== state.id || district.type !== "district" || district.status !== "active") {
      return toast.error("Select an active district belonging to the selected state.");
    }

    setSavingId(row.id);
    try {
      const { data, error } = await supabase
        .from("education")
        .update({ geography_id: district.id, updated_at: new Date().toISOString() })
        .eq("id", row.id)
        .is("geography_id", null)
        .select("id,geography_id")
        .maybeSingle();
      if (error) throw error;
      if (!data?.geography_id) throw new Error("The institution was not updated. Refresh the list and try again.");
      toast.success(`Mapped ${row.name} to ${district.name}, ${state.name}`);
      setDrafts((current) => {
        const next = { ...current };
        delete next[row.id];
        return next;
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.educationMapping }),
        queryClient.invalidateQueries({ queryKey: ["reference-directory", "education"] }),
      ]);
    } catch (saveError) {
      toast.error(saveError?.message || "Unable to save district mapping.");
    } finally {
      setSavingId(null);
    }
  };

  if (profileLoading) return <div className="py-12 text-center text-sm text-muted-foreground">Checking administrator access…</div>;
  if (!isAdmin) return <div className="py-12 text-center text-sm text-muted-foreground">Administrator access required.</div>;

  return (
    <section className="w-full space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Education district mapping</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Review institutions without a geography link and assign each to an active district under the correct state.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2"><CardDescription>Unmapped institutions</CardDescription></CardHeader>
          <CardContent><div className="text-2xl font-semibold tabular-nums">{institutions.length}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Visible after filters</CardDescription></CardHeader>
          <CardContent><div className="text-2xl font-semibold tabular-nums">{rows.length}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Active districts available</CardDescription></CardHeader>
          <CardContent><div className="text-2xl font-semibold tabular-nums">{districts.length}</div></CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search institution, AISHE district, state or code" />
          </div>
          <Select value={stateFilter} onValueChange={setStateFilter}>
            <SelectTrigger className="sm:w-[220px]"><SelectValue placeholder="Filter source state" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All source states</SelectItem>
              {sourceStates.map((state) => <SelectItem key={state} value={state}>{state}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />Refresh
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base"><GraduationCap className="h-4 w-4" />Institutions requiring a district</CardTitle>
          <CardDescription>Choose the state first. The district selector only shows active districts belonging to that state.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading || geographyLoading ? (
            <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading unmapped institutions…</div>
          ) : error ? (
            <div className="p-8 text-center text-sm text-destructive">Unable to load unmapped education institutions: {error.message}</div>
          ) : rows.length === 0 ? (
            <div className="p-10 text-center">
              <Check className="mx-auto mb-3 h-8 w-8 text-emerald-600" />
              <p className="font-medium">{institutions.length === 0 ? "All education institutions are mapped" : "No institutions match these filters"}</p>
              <p className="mt-1 text-sm text-muted-foreground">{institutions.length === 0 ? "There are no education records with an empty district link." : "Change the search or state filter to see more records."}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[240px]">Institution</TableHead>
                    <TableHead className="min-w-[180px]">AISHE metadata</TableHead>
                    <TableHead className="min-w-[190px]">Canonical state</TableHead>
                    <TableHead className="min-w-[220px]">Canonical district</TableHead>
                    <TableHead className="w-[110px] text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => {
                    const metadata = row.metadata || {};
                    const sourceState = metadataValue(metadata, ["aishe_state", "state", "state_name"]);
                    const sourceDistrict = metadataValue(metadata, ["aishe_district", "district", "district_name"]);
                    const draft = drafts[row.id] || {};
                    const rowDistricts = districts.filter((district) => district.parent_id === draft.stateId);
                    const saving = savingId === row.id;
                    return (
                      <TableRow key={row.id} className="align-top">
                        <TableCell>
                          <div className="font-medium">{row.name}</div>
                          <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                            {row.source_id && <div>Code: {row.source_id}</div>}
                            {row.institution_type && <div>{row.institution_type}</div>}
                            {row.website && <a href={row.website} target="_blank" rel="noreferrer" className="block max-w-[220px] truncate underline underline-offset-2">{row.website}</a>}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1">
                            <div className="text-sm">{sourceDistrict || <span className="text-muted-foreground">District not supplied</span>}</div>
                            <div className="text-xs text-muted-foreground">{sourceState || "State not supplied"}</div>
                            {metadata.import_source && <Badge variant="outline" className="mt-1">{metadata.import_source}</Badge>}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Select value={draft.stateId || ""} onValueChange={(value) => updateDraft(row.id, { stateId: value, districtId: "" })}>
                            <SelectTrigger><SelectValue placeholder="Select state" /></SelectTrigger>
                            <SelectContent>{states.map((state) => <SelectItem key={state.id} value={state.id}>{state.name}</SelectItem>)}</SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>
                          <Select value={draft.districtId || ""} onValueChange={(value) => updateDraft(row.id, { districtId: value })} disabled={!draft.stateId}>
                            <SelectTrigger><SelectValue placeholder={draft.stateId ? "Select district" : "Select state first"} /></SelectTrigger>
                            <SelectContent>{rowDistricts.map((district) => <SelectItem key={district.id} value={district.id}>{district.name}</SelectItem>)}</SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" onClick={() => saveMapping(row)} disabled={saving || !draft.stateId || !draft.districtId}>
                            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">Only active records with geography type <span className="font-medium">district</span> can be saved. Former districts and other geography types are excluded.</p>
    </section>
  );
}
