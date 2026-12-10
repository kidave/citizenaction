import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MoreVertical, Plus, Search, GraduationCap, BriefcaseBusiness, Pencil, Trash2, ArrowUpDown, ArrowUp, ArrowDown, SlidersHorizontal, Link2, Loader2 } from "lucide-react";
import Topbar from "@/components/layout/Topbar";
import ImageUpload from "@/components/ui/ImageUpload";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/lib/supabase/client";
import { useMyProfile } from "@/hooks/user/useMyProfile";
import GovernanceDirectoryPagination from "@/components/governance/GovernanceDirectoryPagination";
import { useImportReferenceImage } from "@/hooks/governance/useImportReferenceImage";
import { isValidGovernanceImageUrl, GOVERNANCE_IMAGE_URL_HELPER_TEXT } from "@/utils/governanceImageUrl";
import { completeGovernanceSave } from "@/utils/governanceSave";

const PAGE_SIZE = 25;
const SORT_FIELDS = {
  education: ["name", "source_id", "district", "established_year"],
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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterStateId, setFilterStateId] = useState("all");
  const [filterDistrictId, setFilterDistrictId] = useState("all");
  const [filterInstitutionType, setFilterInstitutionType] = useState("all");
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState(null);
  const [deleteRecord, setDeleteRecord] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState(cfg.defaults);
  const [saving, setSaving] = useState(false);
  const [stateId, setStateId] = useState("");
  const [imageSourceUrl, setImageSourceUrl] = useState("");
  const { importReferenceImage, isImportingReferenceImage } = useImportReferenceImage();
  const imageSourceIsValid = !imageSourceUrl.trim() || isValidGovernanceImageUrl(imageSourceUrl.trim());

  const { data: geoOptions = [] } = useQuery({ queryKey: ["education-geography-options"], enabled: kind === "education", queryFn: async () => { const { data, error } = await supabase.from("geographies").select("id,name,type,parent_id").in("type", ["state", "district"]).eq("status", "active").order("name"); if (error) throw error; return data || []; } });
  const states = geoOptions.filter((x) => x.type === "state"), districts = geoOptions.filter((x) => x.type === "district");

  const { data = { rows: [], count: 0 }, isLoading, error } = useQuery({
    queryKey: ["reference-directory", kind, search, page, sort, filterStateId, filterDistrictId, filterInstitutionType],
    queryFn: async () => {
      let q = supabase.from(cfg.table).select(kind === "education" ? "*, geographies(name)" : "*", { count: "exact" });
      q = kind === "education" ? q.eq("is_active", true) : q.neq("status", "discontinued");
      const term = search.trim().replace(/[%_,]/g, " ");
      if (term) q = q.or((kind === "education" ? "name,source_id,institution_type" : "name,abbreviation,service_type").split(",").map((field) => field + ".ilike.%" + term + "%").join(","));
      if (kind === "education" && filterInstitutionType !== "all") q = q.eq("institution_type", filterInstitutionType);
      if (kind === "education" && filterDistrictId !== "all") q = q.eq("geography_id", filterDistrictId);
      else if (kind === "education" && filterStateId !== "all") {
        const stateDistrictIds = districts.filter((item) => item.parent_id === filterStateId).map((item) => item.id);
        if (!stateDistrictIds.length) return { rows: [], count: 0 };
        q = q.in("geography_id", stateDistrictIds);
      }
      const sortField = SORT_FIELDS[kind].includes(sort.field) ? sort.field : "name";
      if (kind === "education" && sortField === "district") q = q.order("name", { foreignTable: "geographies", ascending: sort.direction === "asc", nullsFirst: false });
      else q = q.order(sortField, { ascending: sort.direction === "asc", nullsFirst: false });
      q = q.order("id", { ascending: true });
      q = q.range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      const { data, count, error } = await q;
      if (error) throw error;
      return { rows: data || [], count: count || 0 };
    },
    staleTime: 30000,
  });
  const geoIds = [...new Set(data.rows.map((x) => x.geography_id).filter(Boolean))];
  const { data: geos = [] } = useQuery({ queryKey: ["reference-geos", geoIds], enabled: kind === "education" && geoIds.length > 0, queryFn: async () => { const { data, error } = await supabase.from("geographies").select("id,name").in("id", geoIds); if (error) throw error; return data || []; } });
  const geoNames = new Map(geos.map((x) => [x.id, x.name]));
  const { data: parents = [] } = useQuery({ queryKey: ["service-parent-options"], enabled: kind === "service", queryFn: async () => { const { data, error } = await supabase.from("service").select("id,name").eq("status", "active").order("name"); if (error) throw error; return data || []; } });

  useEffect(() => setPage(0), [search, sort.field, sort.direction, filterStateId, filterDistrictId, filterInstitutionType]);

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
    setImageSourceUrl("");
    const selectedDistrict = districts.find((x) => x.id === row?.geography_id);
    setStateId(selectedDistrict?.parent_id || "");
    setForm(row ? { ...cfg.defaults, ...row, established_year: row.established_year ?? "", geography_id: row.geography_id || "", parent_service_id: row.parent_service_id || "" } : { ...cfg.defaults });
    setOpen(true);
  }
  async function save() {
    if (!form.name.trim()) return toast.error("Name is required.");
    if (imageSourceUrl.trim() && !isValidGovernanceImageUrl(imageSourceUrl.trim())) {
      return toast.error(GOVERNANCE_IMAGE_URL_HELPER_TEXT);
    }
    const payload = Object.fromEntries(cfg.fields.map((field) => {
      let value = form[field];
      if (value === "") value = null;
      if (field === "established_year" && value !== null) value = Number(value);
      return [field, value];
    }));
    try {
      if (kind === "education" && payload.geography_id) {
        const { data: selectedDistrict, error: geographyError } = await supabase
          .from("geographies")
          .select("id")
          .eq("id", payload.geography_id)
          .eq("type", "district")
          .eq("status", "active")
          .maybeSingle();
        if (geographyError) throw geographyError;
        if (!selectedDistrict) return toast.error("Select an active district.");
      }
      setSaving(true);
      const result = record
        ? await supabase.from(cfg.table).update({ ...payload, updated_at: new Date().toISOString() }).eq("id", record.id).select("*").single()
        : await supabase.from(cfg.table).insert(payload).select("*").single();
      if (result.error) throw result.error;
      let savedRecord = result.data;
      let imageError = null;
      if (imageSourceUrl.trim()) {
        try {
          const imported = await importReferenceImage({
            entityType: kind,
            entityId: savedRecord.id,
            sourceUrl: imageSourceUrl.trim(),
          });
          savedRecord = { ...savedRecord, image_url: imported.imageUrl };
          setImageSourceUrl("");
        } catch (error) {
          imageError = error;
        }
      }
      setRecord(savedRecord);
      setForm({ ...cfg.defaults, ...savedRecord });
      const wasCreate = !record;
      if (wasCreate) {
        setSearch(savedRecord.name || "");
        setPage(0);
        if (kind === "education") {
          setFilterStateId("all");
          setFilterDistrictId("all");
          setFilterInstitutionType("all");
        }
      }
      await completeGovernanceSave({
        onOpenChange: setOpen,
        successMessage: "Record saved.",
        refreshWarningMessage: "Record saved, but the directory could not be refreshed.",
        onSaved: () => qc.invalidateQueries({ queryKey: ["reference-directory", kind] }, { throwOnError: true }),
      });
      if (imageError) {
        toast.warning(`Record saved, but the logo could not be imported: ${imageError?.message || "Image import failed"}`);
      }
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
  async function importImage() {
    const sourceUrl = imageSourceUrl.trim();
    if (!sourceUrl) return toast.error("Image URL is required.");
    if (!isValidGovernanceImageUrl(sourceUrl)) return toast.error(GOVERNANCE_IMAGE_URL_HELPER_TEXT);
    if (!record?.id) return toast.info("Save the record first. The image URL will then be imported automatically.");
    try {
      const imported = await importReferenceImage({ entityType: kind, entityId: record.id, sourceUrl });
      setRecord((x) => ({ ...x, image_url: imported.imageUrl }));
      setForm((x) => ({ ...x, image_url: imported.imageUrl }));
      setImageSourceUrl("");
      toast.success("Logo imported.");
      await qc.invalidateQueries({ queryKey: ["reference-directory", kind] });
    } catch (error) {
      toast.error(error?.message || "Unable to import image.");
    }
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
    <main className="min-w-0 flex-1 overflow-x-hidden px-4 sm:px-6 lg:px-8"><div className="mx-auto w-full max-w-6xl">
      <div className="mb-4 min-w-0 space-y-2"><div className="flex min-w-0 flex-row items-center gap-2">
        <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="h-10 pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={kind === "education" ? "Search institution, code or type" : "Search service, abbreviation or type"} /></div>
        {kind === "education" && <Button type="button" variant="outline" className="h-10 shrink-0 gap-2 px-3" onClick={() => setFiltersOpen(true)} aria-label="Filters"><SlidersHorizontal className="h-4 w-4" /><span className="hidden sm:inline">Filters</span>{(filterStateId !== "all" || filterDistrictId !== "all" || filterInstitutionType !== "all") && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] text-primary-foreground">{Number(filterStateId !== "all") + Number(filterDistrictId !== "all") + Number(filterInstitutionType !== "all")}</span>}</Button>}{admin && <Button className="h-10 shrink-0 px-3" aria-label={kind === "education" ? "Add institution" : "Add service"} onClick={() => edit(null)}><Plus className="h-4 w-4 sm:mr-2" /><span className="hidden sm:inline">Add {kind === "education" ? "institution" : "service"}</span></Button>}</div></div>
      <div className="overflow-hidden rounded-lg border bg-card">{isLoading ? <div className="p-10 text-center">Loading…</div> : error ? <div className="p-10 text-center text-destructive">Unable to load: {error.message}</div> : !data.rows.length ? <div className="p-10 text-center"><Icon className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />No records found</div> : <div className="w-full overflow-x-auto"><Table className="min-w-[760px] table-fixed"><colgroup>{kind === "education" ? <><col className="w-[45%]" /><col className="w-[10%]" /><col className="w-[15%]" /><col className="w-[15%]" /><col className="w-[10%]" /></> : <><col className="w-[28%]" /><col className="w-[14%]" /><col className="w-[18%]" /><col className="w-[24%]" /><col className="w-[10%]" /></>}{admin && <col className={kind === "education" ? "w-[5%]" : "w-12"} />}</colgroup>
        <TableHeader className="[&_tr]:border-b"><TableRow className="bg-muted/70 hover:bg-muted/70">
          <TableHead className={kind === "education" ? "w-[45%]" : "w-[38%]"}><SortHeader field="name">Name</SortHeader></TableHead>
          {kind === "education" ? <><TableHead className="w-[10%]"><SortHeader field="source_id">Code</SortHeader></TableHead><TableHead className="w-[15%]">Type</TableHead><TableHead className="w-[15%]"><SortHeader field="district">District</SortHeader></TableHead><TableHead className="w-[10%]"><SortHeader field="established_year">Year</SortHeader></TableHead></> : <><TableHead><SortHeader field="abbreviation">Abbreviation</SortHeader></TableHead><TableHead><SortHeader field="service_type">Service type</SortHeader></TableHead><TableHead><SortHeader field="recruitment_authority">Recruitment authority</SortHeader></TableHead><TableHead><SortHeader field="status">Status</SortHeader></TableHead></>}
          {admin && <TableHead className={kind === "education" ? "w-[5%]" : "w-12"} />}
        </TableRow></TableHeader>
        <TableBody>{data.rows.map((row) => <TableRow key={row.id}>
          <TableCell className={kind === "education" ? "w-[45%] overflow-hidden" : "w-[38%] overflow-hidden"}><div className="flex min-w-0 items-center gap-3"><Avatar className="h-10 w-10 shrink-0 rounded-md"><AvatarImage src={row.image_url || undefined} /><AvatarFallback className="rounded-md"><Icon className="h-4 w-4" /></AvatarFallback></Avatar><div className="min-w-0"><div className="truncate font-medium" title={row.name}>{row.name}</div>{row.website && <a href={row.website.startsWith("http") ? row.website : "https://" + row.website} target="_blank" rel="noreferrer" className="block truncate text-xs text-muted-foreground hover:underline">{row.website}</a>}</div></div></TableCell>
          {kind === "education" ? <><TableCell>{row.source_id || "—"}</TableCell><TableCell>{row.institution_type || "—"}</TableCell><TableCell>{row.geographies?.name || geoNames.get(row.geography_id) || "—"}</TableCell><TableCell>{row.established_year || "—"}</TableCell></> : <><TableCell>{row.abbreviation || "—"}</TableCell><TableCell>{row.service_type || "—"}</TableCell><TableCell>{row.recruitment_authority || "—"}</TableCell><TableCell><Badge variant={row.status === "active" ? "secondary" : "outline"}>{row.status}</Badge></TableCell></>}
          {admin && <TableCell><TooltipProvider><Tooltip><DropdownMenu><TooltipTrigger asChild><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" aria-label={"Actions for " + row.name}><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger></TooltipTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => edit(row)}><Pencil className="h-4 w-4" />Edit</DropdownMenuItem><DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteRecord(row)}><Trash2 className="h-4 w-4" />Delete</DropdownMenuItem></DropdownMenuContent></DropdownMenu><TooltipContent>Actions</TooltipContent></Tooltip></TooltipProvider></TableCell>}
        </TableRow>)}</TableBody>
      </Table></div>}</div>
      <GovernanceDirectoryPagination page={page + 1} pageCount={Math.max(1, Math.ceil(data.count / PAGE_SIZE))} total={data.count} pageSize={PAGE_SIZE} onPageChange={(nextPage) => setPage(nextPage - 1)} />
    </div></main>
    <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}><SheetContent side="right" className="flex h-full w-[min(24rem,92vw)] flex-col gap-0 p-0 sm:max-w-sm"><SheetHeader className="border-b px-5 py-4 text-left"><SheetTitle>Education filters</SheetTitle><SheetDescription>Filter institutions by type, state and district.</SheetDescription></SheetHeader><div className="flex-1 space-y-5 overflow-y-auto p-5"><Field label="Institution type"><Select value={filterInstitutionType} onValueChange={setFilterInstitutionType}><SelectTrigger><SelectValue placeholder="All institution types" /></SelectTrigger><SelectContent><SelectItem value="all">All institution types</SelectItem><SelectItem value="University">University</SelectItem><SelectItem value="College">College</SelectItem><SelectItem value="School">School</SelectItem></SelectContent></Select></Field><Field label="State / UT"><Select value={filterStateId} onValueChange={(value) => { setFilterStateId(value); setFilterDistrictId("all"); }}><SelectTrigger><SelectValue placeholder="All states and UTs" /></SelectTrigger><SelectContent><SelectItem value="all">All states and UTs</SelectItem>{states.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select></Field><Field label="District"><Select value={filterDistrictId} onValueChange={setFilterDistrictId}><SelectTrigger><SelectValue placeholder="All districts" /></SelectTrigger><SelectContent><SelectItem value="all">All districts</SelectItem>{districts.filter((item) => filterStateId === "all" || item.parent_id === filterStateId).map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select></Field></div><SheetFooter className="flex-row justify-between border-t p-4"><Button type="button" variant="outline" className="w-auto" onClick={() => { setFilterInstitutionType("all"); setFilterStateId("all"); setFilterDistrictId("all"); }}>Clear filters</Button><Button type="button" className="w-auto" onClick={() => setFiltersOpen(false)}>Done</Button></SheetFooter></SheetContent></Sheet>
    <Sheet open={open} onOpenChange={setOpen}><SheetContent side="right" className="flex h-full w-[min(36rem,100vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"><SheetHeader className="border-b px-5 py-4 text-left"><SheetTitle>{record ? "Edit" : "Add"} {kind === "education" ? "institution" : "service"}</SheetTitle><SheetDescription>Manage the reference record details.</SheetDescription></SheetHeader><div className="min-h-0 flex-1 overflow-y-auto px-5 py-4"><div className="space-y-4">{record?.id ? <ImageUpload bucket={cfg.bucket} path={record.id + "/logo"} value={form.image_url || null} onChange={imageChanged} label="Logo" helperText="PNG, JPG, WebP or SVG (converted to PNG) · up to 5 MB" disabled={saving || isImportingReferenceImage} /> : <p className="text-xs text-muted-foreground">Save this record first to upload a logo file. A logo URL entered below will be imported automatically when you save.</p>}
      <div className="space-y-2">
        <Label htmlFor={kind + "-logo-url"}>Or import logo from URL</Label>
        <div className="flex min-w-0 gap-2">
          <Input id={kind + "-logo-url"} type="url" value={imageSourceUrl} onChange={(e) => setImageSourceUrl(e.target.value)} placeholder="Direct image URL (LinkedIn supported)" disabled={saving || isImportingReferenceImage} />
          <Button type="button" variant="outline" onClick={importImage} disabled={saving || isImportingReferenceImage || !record?.id || !imageSourceUrl.trim() || !imageSourceIsValid}>
            {isImportingReferenceImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
            <span className="hidden sm:inline">Import</span>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Use a direct public HTTPS image address, including LinkedIn media image URLs. Profile-page links are not image files.</p>
        {!imageSourceIsValid && <p className="text-xs text-destructive">{GOVERNANCE_IMAGE_URL_HELPER_TEXT}</p>}
      </div><Field label="Name"><Input value={form.name} onChange={(e) => setForm((x) => ({ ...x, name: e.target.value }))} /></Field>
      {kind === "education" ? <><div className="grid grid-cols-2 gap-3"><Field label="Code"><Input value={form.source_id || ""} onChange={(e) => setForm((x) => ({ ...x, source_id: e.target.value }))} /></Field><Field label="Institution type"><Select value={form.institution_type || "none"} onValueChange={(v) => setForm((x) => ({ ...x, institution_type: v === "none" ? "" : v }))}><SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger><SelectContent><SelectItem value="none">Not specified</SelectItem><SelectItem value="University">University</SelectItem><SelectItem value="College">College</SelectItem><SelectItem value="School">School</SelectItem></SelectContent></Select></Field></div><Field label="Website"><Input value={form.website || ""} onChange={(e) => setForm((x) => ({ ...x, website: e.target.value }))} /></Field><Field label="State / UT"><Select value={stateId || "all"} onValueChange={(v) => { setStateId(v === "all" ? "" : v); setForm((x) => ({ ...x, geography_id: "" })); }}><SelectTrigger><SelectValue placeholder="Select state / UT" /></SelectTrigger><SelectContent><SelectItem value="all">Not specified</SelectItem>{states.map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent></Select></Field><Field label="District"><Select value={form.geography_id || "none"} onValueChange={(v) => setForm((x) => ({ ...x, geography_id: v === "none" ? "" : v }))}><SelectTrigger><SelectValue placeholder="Select district" /></SelectTrigger><SelectContent><SelectItem value="none">Not specified</SelectItem>{districts.filter((x) => !stateId || x.parent_id === stateId).map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent></Select></Field><div className="grid grid-cols-2 gap-3"><Field label="Status"><Select value={form.is_active ? "active" : "inactive"} onValueChange={(v) => setForm((x) => ({ ...x, is_active: v === "active" }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent></Select></Field><Field label="Established year"><Input type="number" value={form.established_year || ""} onChange={(e) => setForm((x) => ({ ...x, established_year: e.target.value }))} /></Field></div></> : <><div className="grid gap-3 sm:grid-cols-2"><Field label="Abbreviation"><Input value={form.abbreviation || ""} onChange={(e) => setForm((x) => ({ ...x, abbreviation: e.target.value }))} /></Field><Field label="Service type"><Input value={form.service_type || ""} onChange={(e) => setForm((x) => ({ ...x, service_type: e.target.value }))} /></Field></div><Field label="Parent service"><Select value={form.parent_service_id || "none"} onValueChange={(v) => setForm((x) => ({ ...x, parent_service_id: v === "none" ? "" : v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No parent service</SelectItem>{parents.filter((p) => p.id !== record?.id).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent></Select></Field><Field label="Recruitment authority"><Input value={form.recruitment_authority || ""} onChange={(e) => setForm((x) => ({ ...x, recruitment_authority: e.target.value }))} /></Field><Field label="Recruitment examination"><Input value={form.recruitment_examination || ""} onChange={(e) => setForm((x) => ({ ...x, recruitment_examination: e.target.value }))} /></Field><Field label="Description"><Textarea rows={3} value={form.description || ""} onChange={(e) => setForm((x) => ({ ...x, description: e.target.value }))} /></Field><Field label="Status"><Select value={form.status || "active"} onValueChange={(v) => setForm((x) => ({ ...x, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem><SelectItem value="discontinued">Discontinued</SelectItem></SelectContent></Select></Field></>}
    </div></div><SheetFooter className="flex-row flex-nowrap items-center justify-between gap-3 border-t p-4"><Button type="button" className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" variant="outline" onClick={() => setOpen(false)}>Close</Button><Button type="button" className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" onClick={save} disabled={saving || isImportingReferenceImage}>{saving ? "Saving…" : "Save"}</Button></SheetFooter></SheetContent></Sheet>
    <AlertDialog open={!!deleteRecord} onOpenChange={(value) => { if (!value && !deleting) setDeleteRecord(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete {kind === "education" ? "institution" : "service"}?</AlertDialogTitle><AlertDialogDescription>This will permanently delete “{deleteRecord?.name}”. If this record is referenced by another record, the database may prevent deletion.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel><AlertDialogAction onClick={removeRecord} disabled={deleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">{deleting ? "Deleting…" : "Delete"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}
