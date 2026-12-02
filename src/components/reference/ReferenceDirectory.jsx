import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MoreVertical, Plus, Search, GraduationCap, BriefcaseBusiness, Pencil, Trash2, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import Topbar from "@/components/layout/Topbar";
import ImageUpload from "@/components/ui/ImageUpload";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/lib/supabase/client";
import { useMyProfile } from "@/hooks/user/useMyProfile";

const PAGE_SIZE = 25;
const SORT_FIELDS = {
  education: ["name", "source_id", "source", "institution_type", "established_year"],
  service: ["name", "abbreviation", "service_type", "recruitment_authority", "status"],
};
const CONFIG = {
  education: { title: "Education", table: "education", bucket: "education", icon: GraduationCap, description: "AISHE institutions and higher education providers.", fields: ["name", "source_id", "institution_type", "website", "established_year", "geography_id", "is_active"], defaults: { name: "", source_id: "", institution_type: "", website: "", established_year: "", geography_id: "", is_active: true } },
  service: { title: "Service", table: "service", bucket: "service", icon: BriefcaseBusiness, description: "Civil and public service cadres and formal service affiliations.", fields: ["name", "abbreviation", "service_type", "parent_service_id", "recruitment_authority", "recruitment_examination", "description", "status"], defaults: { name: "", abbreviation: "", service_type: "All India Service", parent_service_id: "", recruitment_authority: "", recruitment_examination: "", description: "", status: "active" } },
};
function Field({ label, children }) { return <div className="space-y-1.5"><Label>{label}</Label>{children}</div>; }

export default function ReferenceDirectory({ kind }) {
  const cfg = CONFIG[kind], Icon = cfg.icon, qc = useQueryClient(), { data: profile } = useMyProfile();
  const admin = profile?.role === "admin" || profile?.role === "super_admin";
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState({ field: "name", direction: "asc" });
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState(null);
  const [deleteRecord, setDeleteRecord] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState(cfg.defaults);
  const [saving, setSaving] = useState(false);
  const [stateId, setStateId] = useState("");

  const { data = { rows: [], count: 0 }, isLoading, error } = useQuery({
    queryKey: ["reference-directory", kind, search, page, sort],
    queryFn: async () => {
      let q = supabase.from(cfg.table).select("*", { count: "exact" });
      q = kind === "education" ? q.eq("is_active", true) : q.neq("status", "discontinued");
      const term = search.trim().replace(/[%_,]/g, " ");
      if (term) q = q.or((kind === "education" ? "name,source_id,institution_type" : "name,abbreviation,service_type").split(",").map((field) => field + ".ilike.%" + term + "%").join(","));
      const sortField = SORT_FIELDS[kind].includes(sort.field) ? sort.field : "name";
      q = q.order(sortField, { ascending: sort.direction === "asc", nullsFirst: false }).order("id", { ascending: true });
      q = q.range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      const { data, count, error } = await q;
      if (error) throw error;
      return { rows: data || [], count: count || 0 };
    },
    staleTime: 30000,
  });
  const geoIds = [...new Set(data.rows.map((x) => x.geography_id).filter(Boolean))];
  const { data: geoOptions = [] } = useQuery({ queryKey: ["education-geography-options"], enabled: kind === "education", queryFn: async () => { const { data, error } = await supabase.from("geographies").select("id,name,type,parent_id").in("type", ["state", "district"]).order("name"); if (error) throw error; return data || []; } });
  const states = geoOptions.filter((x) => x.type === "state"), districts = geoOptions.filter((x) => x.type === "district");
  const { data: geos = [] } = useQuery({ queryKey: ["reference-geos", geoIds], enabled: kind === "education" && geoIds.length > 0, queryFn: async () => { const { data, error } = await supabase.from("geographies").select("id,name").in("id", geoIds); if (error) throw error; return data || []; } });
  const geoNames = new Map(geos.map((x) => [x.id, x.name]));
  const { data: parents = [] } = useQuery({ queryKey: ["service-parent-options"], enabled: kind === "service", queryFn: async () => { const { data, error } = await supabase.from("service").select("id,name").eq("status", "active").order("name"); if (error) throw error; return data || []; } });

  useEffect(() => setPage(0), [search, sort.field, sort.direction]);

  function changeSort(field) {
    if (!SORT_FIELDS[kind].includes(field)) return;
    setSort((current) => ({ field, direction: current.field === field && current.direction === "asc" ? "desc" : "asc" }));
  }
  function SortHeader({ field, children }) {
    const active = sort.field === field;
    const SortIcon = active ? (sort.direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
    return <Button type="button" variant="ghost" size="sm" className="-ml-3 h-8 gap-1.5 px-3 font-semibold text-foreground hover:bg-muted" onClick={() => changeSort(field)} aria-label={"Sort by " + children}>
      {children}<SortIcon className={"h-3.5 w-3.5 " + (active ? "opacity-100" : "opacity-40")} />
    </Button>;
  }
  function edit(row) {
    setRecord(row || null);
    const selectedDistrict = districts.find((x) => x.id === row?.geography_id);
    setStateId(selectedDistrict?.parent_id || "");
    setForm(row ? { ...cfg.defaults, ...row, established_year: row.established_year ?? "", geography_id: row.geography_id || "", parent_service_id: row.parent_service_id || "" } : { ...cfg.defaults });
    setOpen(true);
  }
  async function save() {
    if (!form.name.trim()) return toast.error("Name is required.");
    const payload = Object.fromEntries(cfg.fields.map((field) => {
      let value = form[field];
      if (value === "") value = null;
      if (field === "established_year" && value !== null) value = Number(value);
      return [field, value];
    }));
    try {
      setSaving(true);
      const result = record
        ? await supabase.from(cfg.table).update({ ...payload, updated_at: new Date().toISOString() }).eq("id", record.id).select("*").single()
        : await supabase.from(cfg.table).insert(payload).select("*").single();
      if (result.error) throw result.error;
      setRecord(result.data);
      setForm({ ...cfg.defaults, ...result.data });
      toast.success("Record saved.");
      await qc.invalidateQueries({ queryKey: ["reference-directory", kind] });
    } catch (e) {
      toast.error(e.message || "Unable to save record.");
    } finally {
      setSaving(false);
    }
  }
  async function imageChanged(url) {
    const { error } = await supabase.from(cfg.table).update({ image_url: url, updated_at: new Date().toISOString() }).eq("id", record.id);
    if (error) throw error;
    setRecord((x) => ({ ...x, image_url: url }));
    setForm((x) => ({ ...x, image_url: url }));
    await qc.invalidateQueries({ queryKey: ["reference-directory", kind] });
  }
  async function removeRecord() {
    if (!deleteRecord) return;
    try {
      setDeleting(true);
      const { error } = await supabase.from(cfg.table).delete().eq("id", deleteRecord.id);
      if (error) throw error;
      toast.success("Record deleted.");
      setDeleteRecord(null);
      await qc.invalidateQueries({ queryKey: ["reference-directory", kind] });
      await qc.invalidateQueries({ queryKey: ["service-parent-options"] });
    } catch (e) {
      toast.error(e.message || "Unable to delete record. It may still be referenced elsewhere.");
    } finally {
      setDeleting(false);
    }
  }

  return <div className="flex min-h-dvh w-full flex-col">
    <Topbar items={[{ label: "Home", href: "/" }, { label: cfg.title, href: "/" + kind }]} title={cfg.title} backHref="/" containerClassName="max-w-none" />
    <main className="mx-auto w-full max-w-7xl flex-1 space-y-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-md"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={kind === "education" ? "Search institution, code or type" : "Search service, abbreviation or type"} /></div>
        {admin && <Button onClick={() => edit(null)}><Plus className="mr-2 h-4 w-4" />Add {kind === "education" ? "institution" : "service"}</Button>}
      </div>
      <Card><CardContent className="p-0">{isLoading ? <div className="p-10 text-center">Loading…</div> : error ? <div className="p-10 text-center text-destructive">Unable to load: {error.message}</div> : !data.rows.length ? <div className="p-10 text-center"><Icon className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />No records found</div> : <div className="overflow-x-auto"><Table>
        <TableHeader className="[&_tr]:border-b"><TableRow className="bg-muted/70 hover:bg-muted/70">
          <TableHead><SortHeader field="name">Name</SortHeader></TableHead>
          {kind === "education" ? <><TableHead><SortHeader field="source_id">Code</SortHeader></TableHead><TableHead><SortHeader field="source">Source</SortHeader></TableHead><TableHead><SortHeader field="institution_type">Type</SortHeader></TableHead><TableHead>District</TableHead><TableHead><SortHeader field="established_year">Year</SortHeader></TableHead></> : <><TableHead><SortHeader field="abbreviation">Abbreviation</SortHeader></TableHead><TableHead><SortHeader field="service_type">Service type</SortHeader></TableHead><TableHead><SortHeader field="recruitment_authority">Recruitment authority</SortHeader></TableHead><TableHead><SortHeader field="status">Status</SortHeader></TableHead></>}
          {admin && <TableHead className="w-12" />}
        </TableRow></TableHeader>
        <TableBody>{data.rows.map((row) => <TableRow key={row.id}>
          <TableCell className="min-w-[260px]"><div className="flex items-center gap-3"><Avatar className="h-10 w-10 shrink-0 rounded-md"><AvatarImage src={row.image_url || undefined} /><AvatarFallback className="rounded-md"><Icon className="h-4 w-4" /></AvatarFallback></Avatar><div className="min-w-0"><div className="font-medium">{row.name}</div>{row.website && <a href={row.website.startsWith("http") ? row.website : "https://" + row.website} target="_blank" rel="noreferrer" className="text-xs text-muted-foreground hover:underline">{row.website}</a>}</div></div></TableCell>
          {kind === "education" ? <><TableCell>{row.source_id || "—"}</TableCell><TableCell>{row.source || "—"}</TableCell><TableCell>{row.institution_type || "—"}</TableCell><TableCell>{geoNames.get(row.geography_id) || "—"}</TableCell><TableCell>{row.established_year || "—"}</TableCell></> : <><TableCell>{row.abbreviation || "—"}</TableCell><TableCell>{row.service_type || "—"}</TableCell><TableCell>{row.recruitment_authority || "—"}</TableCell><TableCell><Badge variant={row.status === "active" ? "secondary" : "outline"}>{row.status}</Badge></TableCell></>}
          {admin && <TableCell><DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" aria-label={"Actions for " + row.name}><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => edit(row)}><Pencil className="h-4 w-4" />Edit</DropdownMenuItem><DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteRecord(row)}><Trash2 className="h-4 w-4" />Delete</DropdownMenuItem></DropdownMenuContent></DropdownMenu></TableCell>}
        </TableRow>)}</TableBody>
      </Table></div>}</CardContent></Card>
      <div className="flex items-center justify-between text-sm text-muted-foreground"><span>{data.count ? (page * PAGE_SIZE + 1) + "–" + Math.min((page + 1) * PAGE_SIZE, data.count) + " of " + data.count : "0 results"}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={!page || isLoading} onClick={() => setPage((x) => x - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={(page + 1) * PAGE_SIZE >= data.count || isLoading} onClick={() => setPage((x) => x + 1)}>Next</Button></div></div>
    </main>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{record ? "Edit" : "Add"} {kind === "education" ? "institution" : "service"}</DialogTitle></DialogHeader><div className="space-y-4 py-2">{record?.id && <ImageUpload bucket={cfg.bucket} path={record.id + "/logo"} value={form.image_url || null} onChange={imageChanged} label="Logo" helperText="PNG, JPG or WebP · up to 5 MB" disabled={saving} />}<Field label="Name"><Input value={form.name} onChange={(e) => setForm((x) => ({ ...x, name: e.target.value }))} /></Field>
      {kind === "education" ? <><div className="grid gap-3 sm:grid-cols-2"><Field label="Code"><Input value={form.source_id || ""} onChange={(e) => setForm((x) => ({ ...x, source_id: e.target.value }))} /></Field><Field label="Institution type"><Input value={form.institution_type || ""} onChange={(e) => setForm((x) => ({ ...x, institution_type: e.target.value }))} /></Field></div><Field label="Website"><Input value={form.website || ""} onChange={(e) => setForm((x) => ({ ...x, website: e.target.value }))} /></Field><Field label="Established year"><Input type="number" value={form.established_year || ""} onChange={(e) => setForm((x) => ({ ...x, established_year: e.target.value }))} /></Field><Field label="State / UT"><Select value={stateId || "all"} onValueChange={(v) => { setStateId(v === "all" ? "" : v); setForm((x) => ({ ...x, geography_id: "" })); }}><SelectTrigger><SelectValue placeholder="Select state / UT" /></SelectTrigger><SelectContent><SelectItem value="all">Not specified</SelectItem>{states.map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent></Select></Field><Field label="District"><Select value={form.geography_id || "none"} onValueChange={(v) => setForm((x) => ({ ...x, geography_id: v === "none" ? "" : v }))}><SelectTrigger><SelectValue placeholder="Select district" /></SelectTrigger><SelectContent><SelectItem value="none">Not specified</SelectItem>{districts.filter((x) => !stateId || x.parent_id === stateId).map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent></Select></Field><Field label="Status"><Select value={form.is_active ? "active" : "inactive"} onValueChange={(v) => setForm((x) => ({ ...x, is_active: v === "active" }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent></Select></Field></> : <><div className="grid gap-3 sm:grid-cols-2"><Field label="Abbreviation"><Input value={form.abbreviation || ""} onChange={(e) => setForm((x) => ({ ...x, abbreviation: e.target.value }))} /></Field><Field label="Service type"><Input value={form.service_type || ""} onChange={(e) => setForm((x) => ({ ...x, service_type: e.target.value }))} /></Field></div><Field label="Parent service"><Select value={form.parent_service_id || "none"} onValueChange={(v) => setForm((x) => ({ ...x, parent_service_id: v === "none" ? "" : v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No parent service</SelectItem>{parents.filter((p) => p.id !== record?.id).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent></Select></Field><Field label="Recruitment authority"><Input value={form.recruitment_authority || ""} onChange={(e) => setForm((x) => ({ ...x, recruitment_authority: e.target.value }))} /></Field><Field label="Recruitment examination"><Input value={form.recruitment_examination || ""} onChange={(e) => setForm((x) => ({ ...x, recruitment_examination: e.target.value }))} /></Field><Field label="Description"><Textarea rows={3} value={form.description || ""} onChange={(e) => setForm((x) => ({ ...x, description: e.target.value }))} /></Field><Field label="Status"><Select value={form.status || "active"} onValueChange={(v) => setForm((x) => ({ ...x, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem><SelectItem value="discontinued">Discontinued</SelectItem></SelectContent></Select></Field></>}
    </div><DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Close</Button><Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button></DialogFooter></DialogContent></Dialog>
    <AlertDialog open={!!deleteRecord} onOpenChange={(value) => { if (!value && !deleting) setDeleteRecord(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete {kind === "education" ? "institution" : "service"}?</AlertDialogTitle><AlertDialogDescription>This will permanently delete “{deleteRecord?.name}”. If this record is referenced by another record, the database may prevent deletion.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel><AlertDialogAction onClick={removeRecord} disabled={deleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">{deleting ? "Deleting…" : "Delete"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}
