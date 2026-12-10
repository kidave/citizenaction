"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GraduationCap, Landmark, MoreVertical, Pencil, Trash2, Loader2, Link2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import ImageUpload from "@/components/ui/ImageUpload";
import { useImportReferenceImage } from "@/hooks/governance/useImportReferenceImage";
import { isValidGovernanceImageUrl, GOVERNANCE_IMAGE_URL_HELPER_TEXT } from "@/utils/governanceImageUrl";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import SearchableCombobox from "@/components/ui/SearchableCombobox";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { supabase } from "@/lib/supabase/client";


function getExternalWebsiteUrl(value) {
  const website = String(value || "").trim();
  if (!website) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function PersonReferenceActions({ label, onEdit, onDelete, disabled = false }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" aria-label={`${label} actions`}>
          <MoreVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onEdit}>
          <Pencil className="h-4 w-4" />
          Edit {label}
        </DropdownMenuItem>
        <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={disabled} onSelect={onDelete}>
          <Trash2 className="h-4 w-4" />
          Delete {label}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}


function ReferenceImageField({ entityType, record, disabled = false, onUpdated }) {
  const [imageUrl, setImageUrl] = useState(record?.image_url || "");
  const [sourceUrl, setSourceUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const { importReferenceImage } = useImportReferenceImage();
  const isEducation = entityType === "education";
  const bucket = isEducation ? "education" : "service";
  const label = isEducation ? "Institution logo" : "Service logo";
  const sourceIsValid = !sourceUrl.trim() || isValidGovernanceImageUrl(sourceUrl.trim());

  useEffect(() => {
    setImageUrl(record?.image_url || "");
    setSourceUrl("");
  }, [record?.id, record?.image_url]);

  const saveUploadedImage = async (nextUrl) => {
    const { error } = await supabase.from(entityType).update({ image_url: nextUrl }).eq("id", record.id);
    if (error) throw error;
    setImageUrl(nextUrl || "");
    onUpdated?.(nextUrl || null);
  };

  const importImage = async () => {
    const url = sourceUrl.trim();
    if (!url) return toast.error("Image URL is required");
    if (!isValidGovernanceImageUrl(url)) return toast.error(GOVERNANCE_IMAGE_URL_HELPER_TEXT);

    try {
      setImporting(true);
      const result = await importReferenceImage({ entityType, entityId: record.id, sourceUrl: url });
      setImageUrl(result.imageUrl);
      setSourceUrl("");
      onUpdated?.(result.imageUrl);
      toast.success(label + " imported");
    } catch (error) {
      toast.error(error?.message || "Unable to import image");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">This logo belongs to the shared catalogue record and appears on every person profile that uses it.</p>
      </div>
      <ImageUpload
        bucket={bucket}
        path={isEducation ? `institution/${record.id}` : `service/${record.id}`}
        value={imageUrl || null}
        onChange={saveUploadedImage}
        label={label}
        helperText="PNG, JPG, WebP or SVG (converted to PNG) · up to 5 MB"
        disabled={disabled || importing}
      />
      <div className="space-y-2">
        <Label>Or import from URL</Label>
        <div className="flex min-w-0 gap-2">
          <Input
            type="url"
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
            placeholder="Paste direct image URL (LinkedIn supported)"
            disabled={disabled || importing}
          />
          <Button type="button" variant="outline" onClick={importImage} disabled={disabled || importing || !sourceUrl.trim() || !sourceIsValid}>
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
            <span className="hidden sm:inline">{importing ? "Importing..." : "Import"}</span>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Use a direct public image address, including a LinkedIn media image URL. Profile-page URLs are not image files.</p>
        {!sourceIsValid && <p className="text-xs text-destructive">{GOVERNANCE_IMAGE_URL_HELPER_TEXT}</p>}
      </div>
    </div>
  );
}

export const PERSON_QUALIFICATION_LEVELS = [
  "School", "Higher Secondary", "Diploma", "Bachelor's Degree",
  "Master's Degree", "Postgraduate Diploma", "Doctorate / PhD",
  "Postdoctoral", "Other",
].map((value) => ({ value, label: value }));

export default function GovernancePersonReferences({
  personId, canManage = false, onSaved,
  educationOpen = false, onEducationOpenChange,
  serviceOpen = false, onServiceOpenChange,
}) {
  const [educationRows, setEducationRows] = useState([]);
  const [serviceRows, setServiceRows] = useState([]);
  const [educationOptions, setEducationOptions] = useState([]);
  const [educationRecords, setEducationRecords] = useState([]);
  const [educationLocations, setEducationLocations] = useState({});
  const [educationStateId, setEducationStateId] = useState("");
  const [educationDistrictId, setEducationDistrictId] = useState("");
  const [serviceOptions, setServiceOptions] = useState([]);
  const [serviceRecords, setServiceRecords] = useState([]);
  const [educationRecord, setEducationRecord] = useState(null);
  const [serviceRecord, setServiceRecord] = useState(null);
  const [institutionId, setInstitutionId] = useState("");
  const [qualificationLevel, setQualificationLevel] = useState("");
  const [course, setCourse] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const loadRequest = useRef(0);

  const load = async (requestedPersonId = personId) => {
    const requestId = ++loadRequest.current;
    setLoading(true);
    const [educationLinks, services, eduA, eduB] = await Promise.all([
      supabase.from("person_education").select("id,education_id,qualification_level,course,created_at").eq("person_id", requestedPersonId).order("created_at"),
      supabase.from("person_service").select("id,service_id").eq("person_id", requestedPersonId),
      supabase.from("education").select("id,name,institution_type,source_id,geography_id,website,image_url,is_active").order("name").range(0, 999),
      supabase.from("education").select("id,name,institution_type,source_id,geography_id,website,image_url,is_active").order("name").range(1000, 1999),
    ]);
    if (requestId !== loadRequest.current) return;
    const failed = [educationLinks, services, eduA, eduB].find((result) => result.error);
    if (failed) {
      toast.error(failed.error.message || "Unable to load person affiliations");
      setLoading(false);
      return;
    }
    const institutions = [...(eduA.data || []), ...(eduB.data || [])];
    const geographyIds = [...new Set(institutions.map((item) => item.geography_id).filter(Boolean))];
    let geographyById = new Map();
    if (geographyIds.length) {
      const { data: locations, error: locationError } = await supabase
        .from("geographies").select("id,name,type,parent_id").in("id", geographyIds);
      if (requestId !== loadRequest.current) return;
      if (locationError) toast.error(locationError.message);
      const parentIds = [...new Set((locations || []).map((item) => item.parent_id).filter(Boolean))];
      const { data: parents, error: parentError } = parentIds.length
        ? await supabase.from("geographies").select("id,name,type,parent_id").in("id", parentIds)
        : { data: [], error: null };
      if (requestId !== loadRequest.current) return;
      if (parentError) toast.error(parentError.message);
      const grandparentIds = [...new Set((parents || []).map((item) => item.parent_id).filter(Boolean))];
      const { data: grandparents, error: grandparentError } = grandparentIds.length
        ? await supabase.from("geographies").select("id,name,type,parent_id").in("id", grandparentIds)
        : { data: [], error: null };
      if (requestId !== loadRequest.current) return;
      if (grandparentError) toast.error(grandparentError.message);
      geographyById = new Map([...(locations || []), ...(parents || []), ...(grandparents || [])].map((item) => [item.id, item]));
    }
    const locationByInstitution = {};
    institutions.forEach((institution) => {
      const current = geographyById.get(institution.geography_id);
      let district = current?.type === "district" ? current : null;
      let state = current?.type === "state" ? current : null;
      if (!state && current?.parent_id) {
        const parent = geographyById.get(current.parent_id);
        if (parent?.type === "state") state = parent;
        else if (parent?.type === "district") {
          district = parent;
          state = geographyById.get(parent.parent_id) || null;
        }
      }
      if (!state && district?.parent_id) state = geographyById.get(district.parent_id) || null;
      locationByInstitution[institution.id] = {
        stateId: state?.id || "", stateName: state?.name || "",
        districtId: district?.id || "", districtName: district?.name || "",
      };
    });
    setEducationLocations(locationByInstitution);
    const serviceIds = (services.data || []).map((row) => row.service_id);
    const serviceResult = await supabase.from("service").select("id,name,abbreviation,image_url,status").order("name");
    if (requestId !== loadRequest.current) return;
    if (serviceResult.error) toast.error(serviceResult.error.message);
    setEducationRecords(institutions);
    setEducationOptions(institutions.filter((row) => row.is_active).map((row) => ({
      value: row.id,
      label: [row.name, row.institution_type, row.source_id ? "AISHE " + row.source_id : null].filter(Boolean).join(" · "),
    })));
    setEducationRows((educationLinks.data || []).map((row) => ({
      ...row,
      institution: institutions.find((item) => item.id === row.education_id) || null,
    })));
    setServiceRecords(serviceResult.data || []);
    setServiceOptions((serviceResult.data || []).filter((row) => row.status === "active").map((row) => ({
      value: row.id, label: row.abbreviation ? row.name + " (" + row.abbreviation + ")" : row.name,
    })));
    setServiceRows((services.data || []).map((row) => ({
      ...row,
      service: (serviceResult.data || []).find((item) => item.id === row.service_id) || null,
    })).filter((row) => row.service || serviceIds.includes(row.service_id)));
    setLoading(false);
  };

  useEffect(() => {
    load(personId);
    return () => { loadRequest.current += 1; };
  }, [personId]);

  useEffect(() => {
    if (!educationOpen) return;
    setInstitutionId(educationRecord?.education_id || "");
    setQualificationLevel(educationRecord?.qualification_level || "");
    setCourse(educationRecord?.course || "");
  }, [educationOpen, educationRecord]);

  useEffect(() => {
    if (!serviceOpen) return;
    setServiceId(serviceRecord?.service_id || "");
  }, [serviceOpen, serviceRecord]);

  const saveEducation = async (event) => {
    event.preventDefault();
    if (!institutionId) return toast.error("Select an institution");
    if (!qualificationLevel) return toast.error("Select a qualification level");
    try {
      setSaving(true);
      const payload = {
        person_id: personId, education_id: institutionId,
        qualification_level: qualificationLevel, course: course.trim() || null,
      };
      const query = educationRecord
        ? supabase.from("person_education").update(payload).eq("id", educationRecord.id)
        : supabase.from("person_education").insert(payload);
      const { error } = await query;
      if (error) throw error;
      toast.success(educationRecord ? "Education record updated" : "Education record added");
      onEducationOpenChange?.(false);
      setEducationRecord(null);
      await load(personId);
      await onSaved?.();
    } catch (error) {
      toast.error(error?.message || "Unable to save education record");
    } finally { setSaving(false); }
  };

  const saveService = async (event) => {
    event.preventDefault();
    if (!serviceId) return toast.error("Select a service");
    try {
      setSaving(true);
      const payload = { person_id: personId, service_id: serviceId };
      const query = serviceRecord
        ? supabase.from("person_service").update(payload).eq("id", serviceRecord.id)
        : supabase.from("person_service").insert(payload);
      const { error } = await query;
      if (error) throw error;
      toast.success(serviceRecord ? "Service affiliation updated" : "Service affiliation added");
      onServiceOpenChange?.(false);
      setServiceRecord(null);
      await load();
      await onSaved?.();
    } catch (error) {
      toast.error(error?.message || "Unable to save service affiliation");
    } finally { setSaving(false); }
  };

  const deleteRecord = async (table, row, label) => {
    setDeleteTarget({ table, row, label });
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const { table, row, label } = deleteTarget;
    setDeletingId(row.id);
    const { error } = await supabase.from(table).delete().eq("id", row.id).eq("person_id", personId);
    if (error) toast.error(error.message || "Unable to delete record");
    else {
      toast.success(label + " record deleted");
      await load();
      await onSaved?.();
    }
    setDeletingId(null);
    setDeleteTarget(null);
  };

  const openEducation = (row = null) => { setEducationRecord(row); onEducationOpenChange?.(true); };
  const openService = (row = null) => { setServiceRecord(row); onServiceOpenChange?.(true); };
  const educationStateOptions = useMemo(() => {
    const byId = new Map();
    Object.values(educationLocations).forEach((location) => {
      if (location.stateId) byId.set(location.stateId, location.stateName || "State");
    });
    return [...byId].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [educationLocations]);
  const educationDistrictOptions = useMemo(() => {
    const byId = new Map();
    Object.values(educationLocations).forEach((location) => {
      if (location.districtId && (!educationStateId || location.stateId === educationStateId)) {
        byId.set(location.districtId, location.districtName || "District");
      }
    });
    return [...byId].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [educationLocations, educationStateId]);
  const filteredEducationOptions = useMemo(() => educationOptions.filter((option) => {
    if (option.value === institutionId) return true;
    const location = educationLocations[option.value] || {};
    if (educationStateId && location.stateId !== educationStateId) return false;
    if (educationDistrictId && location.districtId !== educationDistrictId) return false;
    return true;
  }), [educationOptions, educationLocations, educationStateId, educationDistrictId, institutionId]);
  const selectedInstitution = educationRecords.find((row) => row.id === institutionId) || null;
  const selectedService = serviceRecords.find((row) => row.id === serviceId) || null;

  const updateEducationImage = (imageUrl) => {
    setEducationRecords((rows) => rows.map((row) => row.id === institutionId ? { ...row, image_url: imageUrl } : row));
    setEducationRows((rows) => rows.map((row) => row.education_id === institutionId
      ? { ...row, institution: row.institution ? { ...row.institution, image_url: imageUrl } : row.institution }
      : row));
  };

  const updateServiceImage = (imageUrl) => {
    setServiceRecords((rows) => rows.map((row) => row.id === serviceId ? { ...row, image_url: imageUrl } : row));
    setServiceRows((rows) => rows.map((row) => row.service_id === serviceId
      ? { ...row, service: row.service ? { ...row.service, image_url: imageUrl } : row.service }
      : row));
  };

  if (loading) return <div className="space-y-3"><div className="h-5 w-32 animate-pulse rounded bg-muted" /><div className="h-16 animate-pulse rounded bg-muted" /></div>;

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div><h2 className="text-sm font-semibold">Education</h2><p className="mt-1 text-xs text-muted-foreground">Qualifications and institutions attended.</p></div>
          {canManage && <Button size="sm" variant="outline" onClick={() => openEducation()} aria-label="Add Education"><GraduationCap className="mr-1 h-3.5 w-3.5 sm:mr-1.5" /><span className="hidden sm:inline">Add Education</span></Button>}
        </div>
        {educationRows.length ? educationRows.map((row) => (
          <Card key={row.id}><CardContent className="flex items-start justify-between gap-3 p-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <Avatar className="h-9 w-9 shrink-0 rounded-md border">
                <AvatarImage src={row.institution?.image_url || undefined} alt="" className="object-contain p-1" />
                <AvatarFallback className="rounded-md"><GraduationCap className="h-4 w-4 text-muted-foreground" /></AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">
                  {getExternalWebsiteUrl(row.institution?.website) ? (
                    <a href={getExternalWebsiteUrl(row.institution.website)} target="_blank" rel="noopener noreferrer" className="hover:underline">
                      {row.institution?.name || "Institution"}
                    </a>
                  ) : (row.institution?.name || "Institution")}
                </div>
                <div className="mt-0.5 truncate text-sm text-muted-foreground" title={[row.qualification_level, row.course].filter(Boolean).join(" · ")}>{row.qualification_level}{row.course ? " · " + row.course : ""}</div>
              </div>
            </div>
            {canManage && <PersonReferenceActions label="education" onEdit={() => openEducation(row)} onDelete={() => deleteRecord("person_education", row, "Education")} disabled={deletingId === row.id} />}
          </CardContent></Card>
        )) : <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No education records added.</p>}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div><h2 className="text-sm font-semibold">Service</h2><p className="mt-1 text-xs text-muted-foreground">Public service affiliations.</p></div>
          {canManage && <Button size="sm" variant="outline" onClick={() => openService()} aria-label="Add Service"><Landmark className="mr-1 h-3.5 w-3.5 sm:mr-1.5" /><span className="hidden sm:inline">Add Service</span></Button>}
        </div>
        {serviceRows.length ? serviceRows.map((row) => (
          <Card key={row.id}><CardContent className="flex items-center justify-between gap-3 p-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <Avatar className="h-9 w-9 shrink-0 rounded-md border">
                <AvatarImage src={row.service?.image_url || undefined} alt="" className="object-contain p-1" />
                <AvatarFallback className="rounded-md"><Landmark className="h-4 w-4 text-muted-foreground" /></AvatarFallback>
              </Avatar>
              <div className="min-w-0 truncate text-sm font-medium">{row.service?.name || "Service"}</div>
            </div>
            {canManage && <PersonReferenceActions label="service affiliation" onEdit={() => openService(row)} onDelete={() => deleteRecord("person_service", row, "Service")} disabled={deletingId === row.id} />}
          </CardContent></Card>
        )) : <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No service affiliations added.</p>}
      </section>

      <ConfirmDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }} title={"Delete this " + (deleteTarget?.label || "record") + " record?"} description="This action cannot be undone." confirmText={deletingId ? "Deleting..." : "Delete"} onConfirm={confirmDelete} />

      <Sheet open={educationOpen} onOpenChange={(open) => { onEducationOpenChange?.(open); if (!open) setEducationRecord(null); }}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="border-b px-5 py-4"><SheetTitle>{educationRecord ? "Edit education" : "Add education"}</SheetTitle></SheetHeader>
          <form onSubmit={saveEducation} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
              <div className="space-y-2"><Label>Institution</Label><div className="grid gap-3 sm:grid-cols-2">
                <SearchableCombobox value={educationStateId} onValueChange={(value) => { setEducationStateId(value); setEducationDistrictId(""); }} options={educationStateOptions} placeholder="Filter by state" searchPlaceholder="Search states..." emptyText="No states found." disabled={saving} />
                <SearchableCombobox value={educationDistrictId} onValueChange={setEducationDistrictId} options={educationDistrictOptions} placeholder="Filter by district" searchPlaceholder="Search districts..." emptyText="No districts found." disabled={saving} />
              </div>
              <SearchableCombobox value={institutionId} onValueChange={setInstitutionId} options={filteredEducationOptions} placeholder="Select an institution" searchPlaceholder="Search institutions..." emptyText="No institutions found." disabled={saving} />
              {canManage && selectedInstitution && (
                <ReferenceImageField entityType="education" record={selectedInstitution} disabled={saving} onUpdated={updateEducationImage} />
              )}</div>
              <div className="space-y-2"><Label>Qualification level</Label><SearchableCombobox value={qualificationLevel} onValueChange={setQualificationLevel} options={PERSON_QUALIFICATION_LEVELS} placeholder="Select qualification level" searchPlaceholder="Search qualification levels..." disabled={saving} /></div>
              <div className="space-y-2"><Label>Course / Subject</Label><Input value={course} onChange={(event) => setCourse(event.target.value)} placeholder="e.g. Political Science, Economics" maxLength={200} disabled={saving} /></div>
            </div>
            <SheetFooter className="flex-row flex-nowrap items-center justify-between gap-3 border-t px-5 py-4 sm:px-6"><Button className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" type="button" variant="outline" onClick={() => onEducationOpenChange?.(false)} disabled={saving}>Cancel</Button><Button className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{educationRecord ? "Save changes" : "Add education"}</Button></SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <Sheet open={serviceOpen} onOpenChange={(open) => { onServiceOpenChange?.(open); if (!open) setServiceRecord(null); }}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="border-b px-5 py-4"><SheetTitle>{serviceRecord ? "Edit service" : "Add service"}</SheetTitle></SheetHeader>
          <form onSubmit={saveService} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 overflow-y-auto px-5 py-5"><div className="space-y-2"><Label>Service</Label><SearchableCombobox value={serviceId} onValueChange={setServiceId} options={serviceOptions} placeholder="Select a service" searchPlaceholder="Search services..." emptyText="No services found." disabled={saving} />
              {canManage && selectedService && (
                <ReferenceImageField entityType="service" record={selectedService} disabled={saving} onUpdated={updateServiceImage} />
              )}</div></div>
            <SheetFooter className="flex-row flex-nowrap items-center justify-between gap-3 border-t px-5 py-4 sm:px-6"><Button className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" type="button" variant="outline" onClick={() => onServiceOpenChange?.(false)} disabled={saving}>Cancel</Button><Button className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{serviceRecord ? "Save changes" : "Add service"}</Button></SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
