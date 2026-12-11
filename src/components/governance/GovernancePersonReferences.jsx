"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GraduationCap, Landmark, MoreVertical, Pencil, Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { completeGovernanceSave } from "@/utils/governanceSave";

import { Button } from "@/components/ui/button";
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
  const [educationLocations, setEducationLocations] = useState({});
  const [educationStateId, setEducationStateId] = useState("");
  const [educationDistrictId, setEducationDistrictId] = useState("");
  const [serviceOptions, setServiceOptions] = useState([]);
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
        .from("geographies").select("id,name,type,parent_id,status").in("id", geographyIds);
      if (requestId !== loadRequest.current) return;
      if (locationError) toast.error(locationError.message);
      const parentIds = [...new Set((locations || []).map((item) => item.parent_id).filter(Boolean))];
      const { data: parents, error: parentError } = parentIds.length
        ? await supabase.from("geographies").select("id,name,type,parent_id,status").in("id", parentIds)
        : { data: [], error: null };
      if (requestId !== loadRequest.current) return;
      if (parentError) toast.error(parentError.message);
      const grandparentIds = [...new Set((parents || []).map((item) => item.parent_id).filter(Boolean))];
      const { data: grandparents, error: grandparentError } = grandparentIds.length
        ? await supabase.from("geographies").select("id,name,type,parent_id,status").in("id", grandparentIds)
        : { data: [], error: null };
      if (requestId !== loadRequest.current) return;
      if (grandparentError) toast.error(grandparentError.message);
      geographyById = new Map([...(locations || []), ...(parents || []), ...(grandparents || [])].map((item) => [item.id, item]));
    }
    const locationByInstitution = {};
    institutions.forEach((institution) => {
      const current = geographyById.get(institution.geography_id);
      let district = current?.type === "district" && current.status === "active" ? current : null;
      let state = current?.type === "state" && current.status === "active" ? current : null;
      if (!state && current?.parent_id) {
        const parent = geographyById.get(current.parent_id);
        if (parent?.type === "state" && parent.status === "active") state = parent;
        else if (parent?.type === "district" && parent.status === "active") {
          district = parent;
          const grandparent = geographyById.get(parent.parent_id);
          state = grandparent?.type === "state" && grandparent.status === "active" ? grandparent : null;
        }
      }
      if (!state && district?.parent_id) {
        const parent = geographyById.get(district.parent_id);
        state = parent?.type === "state" && parent.status === "active" ? parent : null;
      }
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
    setEducationOptions(institutions.filter((row) => row.is_active).map((row) => {
      const districtName = locationByInstitution[row.id]?.districtName || "";
      const label = [row.name, districtName].filter(Boolean).join(" · ");
      return {
        value: row.id,
        label,
        inputLabel: label,
        name: row.name,
        districtName,
        imageUrl: row.image_url,
        searchValue: districtName,
      };
    }));
    setEducationRows((educationLinks.data || []).map((row) => ({
      ...row,
      institution: institutions.find((item) => item.id === row.education_id) || null,
    })));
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
      setEducationRecord(null);
      await completeGovernanceSave({
        onOpenChange: onEducationOpenChange,
        successMessage: educationRecord ? "Education record updated" : "Education record added",
        refreshWarningMessage: "Education saved, but the profile could not be refreshed.",
        onSaved: async () => {
          await load(personId);
          await onSaved?.();
        },
      });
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
      setServiceRecord(null);
      await completeGovernanceSave({
        onOpenChange: onServiceOpenChange,
        successMessage: serviceRecord ? "Service affiliation updated" : "Service affiliation added",
        refreshWarningMessage: "Service affiliation saved, but the profile could not be refreshed.",
        onSaved: async () => {
          await load();
          await onSaved?.();
        },
      });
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
              <SearchableCombobox
                value={institutionId}
                onValueChange={setInstitutionId}
                options={filteredEducationOptions}
                placeholder="Select an institution"
                searchPlaceholder="Search institutions..."
                emptyText="No institutions found."
                disabled={saving}
                renderOption={(option) => (
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Avatar className="h-9 w-9 shrink-0 rounded-md border">
                      <AvatarImage src={option.imageUrl || undefined} alt="" className="object-contain p-1" />
                      <AvatarFallback className="rounded-md"><GraduationCap className="h-4 w-4 text-muted-foreground" /></AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{option.name}</div>
                      {option.districtName && <div className="truncate text-xs text-muted-foreground">{option.districtName}</div>}
                    </div>
                  </div>
                )}
              /></div>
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
            <div className="flex-1 overflow-y-auto px-5 py-5"><div className="space-y-2"><Label>Service</Label><SearchableCombobox value={serviceId} onValueChange={setServiceId} options={serviceOptions} placeholder="Select a service" searchPlaceholder="Search services..." emptyText="No services found." disabled={saving} /></div></div>
            <SheetFooter className="flex-row flex-nowrap items-center justify-between gap-3 border-t px-5 py-4 sm:px-6"><Button className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" type="button" variant="outline" onClick={() => onServiceOpenChange?.(false)} disabled={saving}>Cancel</Button><Button className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{serviceRecord ? "Save changes" : "Add service"}</Button></SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
