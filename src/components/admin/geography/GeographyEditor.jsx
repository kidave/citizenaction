"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import GeographyPicker from "@/components/geography/GeographyPicker";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase/client";
import { GEOGRAPHY_BOUNDARY_CATEGORIES, getGeographyTypeLabel } from "@/config/geography/boundaryCategories";

const blank = { id: null, name: "", official_name: "", other_names: [], status: "active", category: "administrative", type: "state", parent_id: "none", country_code: "IN", source_type: "", source_id: "", code: "", admin_level: "", source: "manual", source_url: "", metadata: "{}", geojson: "" };
const normalizeGeographyLabel = (value) => String(value || "")
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, " ")
  .trim()
  .replace(/\s+/g, " ");

const geographyLabels = (row) => [
  row.name,
  row.official_name,
  String(row.slug || "").replace(/-/g, " "),
  ...(Array.isArray(row.other_names) ? row.other_names : []),
].map(normalizeGeographyLabel).filter(Boolean);


export default function GeographyEditor({ open, onOpenChange, geography, onSaved }) {
  const [form, setForm] = useState(blank);
  const [parentPickerOpen, setParentPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data: selectedParent } = useQuery({ queryKey: ["geography-parent-label", form.parent_id], enabled: open && form.parent_id !== "none", queryFn: async () => { const { data, error } = await supabase.from("geography_boundary").select("id,name").eq("id", form.parent_id).maybeSingle(); if (error) throw error; return data; }, staleTime: 5 * 60 * 1000 });

  useEffect(() => {
    setForm(geography ? { ...blank, ...geography, other_names: Array.isArray(geography.other_names) ? geography.other_names : [], status: geography.status || "active", category: geography.category || "administrative", parent_id: geography.parent_id || "none", source_id: geography.source_id ? String(geography.source_id) : "", admin_level: geography.admin_level != null ? String(geography.admin_level) : "" } : blank);
  }, [geography, open]);

  const category = GEOGRAPHY_BOUNDARY_CATEGORIES.find((item) => item.value === form.category) || GEOGRAPHY_BOUNDARY_CATEGORIES[0];
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const changeCategory = (value) => {
    const next = GEOGRAPHY_BOUNDARY_CATEGORIES.find((item) => item.value === value) || GEOGRAPHY_BOUNDARY_CATEGORIES[0];
    setForm((current) => ({ ...current, category: value, type: next.types[0] }));
  };

  const importGeoJson = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const geometry = parsed.type === "FeatureCollection" ? parsed.features?.[0]?.geometry : parsed.type === "Feature" ? parsed.geometry : parsed;
      if (!geometry?.type) throw new Error("No geometry found in file");
      set("geojson", JSON.stringify(geometry));
      if (!form.source || form.source === "manual") set("source", "GeoJSON import");
      toast.success("Geometry imported");
    } catch (error) { toast.error(error?.message || "Unable to import GeoJSON"); }
  };

  const save = async () => {
    if (!form.name.trim()) return toast.error("Name is required");
    let metadata = {};
    try { metadata = form.metadata.trim() ? JSON.parse(form.metadata) : {}; } catch { return toast.error("Metadata must be valid JSON"); }
    let geojson = null;
    if (form.geojson.trim()) { try { geojson = JSON.parse(form.geojson); } catch { return toast.error("Boundary must be valid GeoJSON"); } }

    const otherNames = [...new Set(String(Array.isArray(form.other_names) ? form.other_names.join(", ") : form.other_names || "")
      .split(",").map((value) => value.trim()).filter(Boolean))];
    const normalizedName = normalizeGeographyLabel(form.name);
    const normalizedOfficialName = normalizeGeographyLabel(form.official_name);
    const normalizedAliases = otherNames.map(normalizeGeographyLabel).filter(Boolean);
    // The canonical name and official name may legitimately be identical.
    // Aliases must still be unique and distinct from the canonical labels.
    const proposedLabels = [
      normalizedName,
      ...(normalizedOfficialName && normalizedOfficialName !== normalizedName ? [normalizedOfficialName] : []),
      ...normalizedAliases,
    ].filter(Boolean);
    if (new Set(proposedLabels).size !== proposedLabels.length) {
      return toast.error("Other names must be unique and must not duplicate the name or official name.");
    }

    setSaving(true);
    const sameTypeGeographies = [];
    for (let offset = 0; ; offset += 1000) {
      const { data: batch, error: namesError } = await supabase
        .from("geography_boundary")
        .select("id,name,official_name,slug,other_names,type")
        .eq("type", form.type)
        .range(offset, offset + 999);
      if (namesError) {
        setSaving(false);
        return toast.error(`Unable to validate geography names: ${namesError.message}`);
      }
      sameTypeGeographies.push(...(batch || []));
      if (!batch || batch.length < 1000) break;
    }
    const conflicts = sameTypeGeographies.filter((row) => row.id !== form.id)
      .filter((row) => geographyLabels(row).some((label) => proposedLabels.includes(label)));
    if (conflicts.length) {
      setSaving(false);
      const labels = [...new Set(conflicts.map((row) => row.name))].join(", ");
      return toast.error(`Name or alias conflicts with another ${form.type.replace(/_/g, " ")}: ${labels}. Each name/alias must identify only one geography of this type.`);
    }
    const { data, error } = await supabase.rpc("upsert_geography", {
      p_id: form.id || null,
      p_name: form.name.trim(),
      p_official_name: form.official_name.trim() || null,
      p_slug: null,
      p_geography_type: form.type,
      p_country_code: form.country_code.trim() || "IN",
      p_parent_id: form.parent_id === "none" ? null : form.parent_id,
      p_source_type: form.source_type.trim() || null,
      p_source_id: form.source_id.trim() || null,
      p_admin_level: form.admin_level.trim() ? Number(form.admin_level) : null,
      p_source: form.source.trim() || "manual",
      p_source_url: form.source_url.trim() || null,
      p_metadata: metadata,
      p_geojson: geojson,
      p_center: null,
      p_boundary_category: form.category,
    });
    if (error) { setSaving(false); return toast.error(error.message || "Unable to save geography"); }
    const saved = Array.isArray(data) ? data[0] : data;
    if (!saved?.id) {
      setSaving(false);
      return toast.error("Geography was saved but its ID was not returned; verify the record before retrying.");
    }
    const { data: details, error: detailsError } = await supabase.rpc("update_geography_aliases", {
      p_id: saved.id,
      p_other_names: otherNames,
      p_status: form.status || "active",
    });
    if (detailsError) {
      setSaving(false);
      return toast.error(`Geography boundary saved, but aliases/status could not be saved: ${detailsError.message}`);
    }
    if (!details?.id) {
      setSaving(false);
      return toast.error("Geography boundary saved, but aliases/status were not confirmed. Reopen the geography and verify before retrying.");
    }
    const { error: codeError } = await supabase.rpc("set_geography_code", {
      p_geography_id: saved.id,
      p_code: form.code.trim() || null,
    });
    if (codeError) {
      setSaving(false);
      return toast.error(`Geography and aliases were saved, but the LGD code could not be saved: ${codeError.message}`);
    }
    setSaving(false);
    toast.success(form.id ? "Geography updated" : "Geography created");
    onSaved?.(saved);
    onOpenChange?.(false);
  };

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>{form.id ? "Edit geography" : "Add geography"}</DialogTitle></DialogHeader><div className="grid gap-4 py-2">
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Name</span><Input value={form.name} onChange={(e) => set("name", e.target.value)} /></label>
      <label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Boundary category</span><Select value={form.category} onValueChange={changeCategory}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{GEOGRAPHY_BOUNDARY_CATEGORIES.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></label>
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Boundary type</span><Select value={form.type} onValueChange={(v) => set("type", v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{category.types.map((value) => <SelectItem key={value} value={value}>{getGeographyTypeLabel(value)}</SelectItem>)}</SelectContent></Select></label>
      <div className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Parent geography</span><div className="flex gap-2"><Button type="button" variant="outline" className="min-w-0 flex-1 justify-start font-normal" onClick={() => setParentPickerOpen(true)}>{form.parent_id === "none" ? "No parent geography" : (selectedParent?.name || "Loading parent geography…")}</Button>{form.parent_id !== "none" && <Button type="button" variant="ghost" onClick={() => set("parent_id", "none")}>Clear</Button>}</div></div>
    </div>
    <div className="grid gap-4 sm:grid-cols-2"><label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Official name</span><Input value={form.official_name} onChange={(e) => set("official_name", e.target.value)} /></label><label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Country code</span><Input value={form.country_code} onChange={(e) => set("country_code", e.target.value)} /></label></div>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Other names</span><Input value={Array.isArray(form.other_names) ? form.other_names.join(", ") : String(form.other_names || "")} onChange={(e) => set("other_names", e.target.value)} placeholder="Comma-separated aliases, e.g. Belgaum" /><span className="text-xs text-muted-foreground">Names for the same geography only; do not enter successor constituency names.</span></label>
      <label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Status</span><Select value={form.status || "active"} onValueChange={(value) => set("status", value)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="former">Former</SelectItem><SelectItem value="defunct">Defunct</SelectItem></SelectContent></Select></label>
    </div>
    <div className="grid gap-4 sm:grid-cols-3"><label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Source type</span><Input value={form.source_type} onChange={(e) => set("source_type", e.target.value)} placeholder="e.g. relation, way" /></label><label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Source ID</span><Input value={form.source_id} onChange={(e) => set("source_id", e.target.value)} /></label><label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Admin level</span><Input value={form.admin_level} onChange={(e) => set("admin_level", e.target.value)} /></label></div>
    <div className="grid gap-4 sm:grid-cols-2"><label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">LGD code</span><Input value={form.code || ""} onChange={(e) => set("code", e.target.value)} placeholder="Official LGD code" /></label><label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Source URL</span><Input value={form.source_url} onChange={(e) => set("source_url", e.target.value)} /></label></div>
    <label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Source</span><Input value={form.source} onChange={(e) => set("source", e.target.value)} /></label>
    <div className="space-y-2"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-medium">Boundary geometry</p><p className="text-xs text-muted-foreground">Upload or paste GeoJSON for this reusable boundary.</p></div><label className="cursor-pointer"><input type="file" accept=".geojson,.json,application/geo+json,application/json" className="hidden" onChange={importGeoJson} /><span className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted"><Upload className="mr-2 h-4 w-4" />Import</span></label></div><Textarea value={form.geojson} onChange={(e) => set("geojson", e.target.value)} rows={9} className="font-mono text-xs" placeholder='{"type":"MultiPolygon","coordinates":[...]}' /></div>
    <label className="space-y-1.5"><span className="text-xs font-medium text-muted-foreground">Metadata JSON</span><Textarea value={form.metadata} onChange={(e) => set("metadata", e.target.value)} rows={4} className="font-mono text-xs" /></label>
  </div><GeographyPicker open={parentPickerOpen} onOpenChange={setParentPickerOpen} value={form.parent_id === "none" ? null : form.parent_id} excludeId={form.id} title="Select parent geography" onValueChange={(item) => set("parent_id", item?.id || "none")} /><DialogFooter><Button variant="outline" onClick={() => onOpenChange?.(false)} disabled={saving}>Cancel</Button><Button onClick={save} disabled={saving}>{saving ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Saving…</> : "Save geography"}</Button></DialogFooter></DialogContent></Dialog>;
}
