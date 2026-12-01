"use client";

import { useEffect, useId, useState } from "react";
import { Loader2, Link2, UserRound, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { isValidGovernanceImageUrl, GOVERNANCE_IMAGE_URL_HELPER_TEXT } from "@/utils/governanceImageUrl";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import ImageUpload from "@/components/ui/ImageUpload";
import { moveGovernanceFile } from "@/lib/supabase/storage";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/lib/supabase/client";
import { useImportGovernancePersonImage } from "@/hooks/governance/useImportGovernancePersonImage";
import { useGovernanceCrud } from "@/hooks/governance/useGovernanceCrud";

function emptyForm() {
  return {
    name: "",
    imageUrl: "",
    imageSourceUrl: "",
    birthDate: "",
    dateOfDeath: "",
    hometownStateId: "",
    hometownGeographyId: "",
    serviceIds: [""],
    educationIds: [""],
  };
}

function ReferenceListField({ label, values, options, onChange, disabled, emptyText }) {
  const selected = values.filter(Boolean);
  const availableOptions = (options || []).filter(
    (option) => !selected.includes(option.value),
  );

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2"
          onClick={() => onChange([...values, ""])}
          disabled={disabled || availableOptions.length === 0}
        >
          <Plus className="h-3.5 w-3.5" /> Add
        </Button>
      </div>
      {values.map((value, index) => {
        const rowOptions = [
          ...availableOptions,
          ...(value ? (options || []).filter((option) => option.value === value) : []),
        ];
        return (
          <div key={index} className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1">
              <SearchableSelect
                value={value}
                onValueChange={(nextValue) => onChange(values.map((item, itemIndex) => itemIndex === index ? nextValue : item))}
                options={rowOptions}
                placeholder={`Select ${label.toLowerCase()}`}
                searchPlaceholder={`Search ${label.toLowerCase()}...`}
                emptyText={emptyText}
                disabled={disabled || rowOptions.length === 0}
              />
            </div>
            {values.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9 shrink-0"
                aria-label={`Remove ${label.toLowerCase()} selection`}
                onClick={() => onChange(values.filter((_, itemIndex) => itemIndex !== index))}
                disabled={disabled}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        );
      })}
      {options.length === 0 && (
        <p className="text-xs text-muted-foreground">{emptyText}</p>
      )}
    </section>
  );
}

export default function GovernancePersonSheet({
  open,
  onOpenChange,
  record = null,
  onSaved,
}) {
  const [form, setForm] = useState(emptyForm);
  const [states, setStates] = useState([]);
  const [districts, setDistricts] = useState([]);
  const [services, setServices] = useState([]);
  const [educationOptions, setEducationOptions] = useState([]);
  const [educationDistricts, setEducationDistricts] = useState([]);
  const [educationStateId, setEducationStateId] = useState("");
  const [educationDistrictId, setEducationDistrictId] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [importingImage, setImportingImage] = useState(false);
  const draftId = useId().replace(/:/g, "");

  const isEditing = !!record?.id;
  const imagePath = isEditing ? `person/${record.id}` : `person/draft-${draftId}`;

  const { createPerson, updatePerson } = useGovernanceCrud();
  const { importPersonImage } = useImportGovernancePersonImage();
  const imageSourceIsValid =
    !form.imageSourceUrl || isValidGovernanceImageUrl(form.imageSourceUrl.trim());

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const load = async () => {
      setLoadingRecord(true);
      const [personResult, statesResult, servicesResult, educationPageOne, educationPageTwo, educationDistrictsResult, serviceLinksResult, educationLinksResult] = await Promise.all([
        isEditing
          ? supabase.from("person")
              .select("id,name,website,image_url,metadata,birth_date,date_of_death,hometown_geography_id")
              .eq("id", record.id).single()
          : Promise.resolve({ data: null, error: null }),
        supabase.from("geographies").select("id,name").eq("type", "state").eq("country_code", "IN").order("name"),
        supabase.from("service").select("id,name,abbreviation").eq("status", "active").order("name"),
        supabase.from("education").select("id,name,institution_type,geography_id").eq("is_active", true).order("name").range(0, 999),
        supabase.from("education").select("id,name,institution_type,geography_id").eq("is_active", true).order("name").range(1000, 1999),
        supabase.from("geographies").select("id,name,parent_id").eq("type", "district").order("name"),
        isEditing ? supabase.from("person_service").select("service_id").eq("person_id", record.id) : Promise.resolve({ data: [], error: null }),
        isEditing ? supabase.from("person_education").select("education_id").eq("person_id", record.id) : Promise.resolve({ data: [], error: null }),
      ]);

      if (cancelled) return;
      const results = [personResult, statesResult, servicesResult, educationPageOne, educationPageTwo, educationDistrictsResult, serviceLinksResult, educationLinksResult];
      const failed = results.find((result) => result.error);
      if (failed) {
        toast.error(failed.error.message || "Unable to load person details");
        setLoadingRecord(false);
        return;
      }

      const person = personResult.data;
      setStates(statesResult.data || []);
      setServices(servicesResult.data || []);
      setEducationOptions([...(educationPageOne.data || []), ...(educationPageTwo.data || [])]);
      setEducationDistricts(educationDistrictsResult.data || []);

      let hometownStateId = "";
      let districtsData = [];
      if (person?.hometown_geography_id) {
        const { data: hometown, error } = await supabase
          .from("geographies").select("id,name,parent_id")
          .eq("id", person.hometown_geography_id).maybeSingle();
        if (error) {
          toast.error(error.message);
          setLoadingRecord(false);
          return;
        }
        if (hometown?.parent_id) {
          hometownStateId = hometown.parent_id;
          const { data, error: districtsError } = await supabase
            .from("geographies").select("id,name")
            .eq("type", "district").eq("parent_id", hometownStateId).order("name");
          if (districtsError) {
            toast.error(districtsError.message);
            setLoadingRecord(false);
            return;
          }
          districtsData = data || [];
        }
      }
      setDistricts(districtsData);
      setEducationStateId("");
      setEducationDistrictId("");
      setForm(person ? {
        ...emptyForm(),
        name: person.name || "",
        imageUrl: person.image_url || "",
        birthDate: person.birth_date || "",
        dateOfDeath: person.date_of_death || "",
        hometownStateId,
        hometownGeographyId: person.hometown_geography_id || "",
        serviceIds: (serviceLinksResult.data || []).map((item) => item.service_id).length
          ? (serviceLinksResult.data || []).map((item) => item.service_id) : [""],
        educationIds: (educationLinksResult.data || []).map((item) => item.education_id).length
          ? (educationLinksResult.data || []).map((item) => item.education_id) : [""],
      } : emptyForm());
      setLoadingRecord(false);
    };

    load();
    return () => { cancelled = true; };
  }, [open, record?.id, isEditing]);

  useEffect(() => {
    if (!form.hometownStateId) {
      setDistricts([]);
      return;
    }
    let cancelled = false;
    supabase.from("geographies").select("id,name")
      .eq("type", "district").eq("parent_id", form.hometownStateId)
      .order("name")
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) toast.error(error.message);
        setDistricts(data || []);
      });
    return () => { cancelled = true; };
  }, [form.hometownStateId]);

  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const importImage = async () => {
    const sourceUrl = form.imageSourceUrl.trim();
    if (!sourceUrl) return toast.error("Image URL is required");
    if (!isValidGovernanceImageUrl(sourceUrl)) return toast.error(GOVERNANCE_IMAGE_URL_HELPER_TEXT);
    if (!isEditing) return toast.info("Save the person first, then the image will be imported automatically.");

    try {
      setImportingImage(true);
      const imported = await importPersonImage({ personId: record.id, sourceUrl });
      const updated = await updatePerson({
        p_person_id: record.id,
        p_name: form.name.trim(),
        p_image_url: imported.imageUrl,
        p_metadata: null,
      });
      setForm((current) => ({ ...current, imageUrl: imported.imageUrl, imageSourceUrl: "" }));
      await onSaved?.(updated);
      toast.success("Image imported");
    } catch (error) {
      toast.error(error?.message || "Unable to import image");
    } finally {
      setImportingImage(false);
    }
  };

  const savePersonDetails = async (personId) => {
    const { error } = await supabase.from("person").update({
      birth_date: form.birthDate || null,
      date_of_death: form.dateOfDeath || null,
      hometown_geography_id: form.hometownGeographyId || null,
    }).eq("id", personId);
    if (error) throw error;

    for (const [table, foreignKey, ids] of [
      ["person_service", "service_id", [...new Set(form.serviceIds.filter(Boolean))]],
      ["person_education", "education_id", [...new Set(form.educationIds.filter(Boolean))]],
    ]) {
      const { error: deleteError } = await supabase.from(table).delete().eq("person_id", personId);
      if (deleteError) throw deleteError;
      if (ids.length) {
        const { error: insertError } = await supabase.from(table).insert(
          ids.map((id) => ({ person_id: personId, [foreignKey]: id })),
        );
        if (insertError) throw insertError;
      }
    }
  };

  const save = async () => {
    if (!form.name.trim()) return toast.error("Person name is required");
    if (form.birthDate && form.dateOfDeath && form.dateOfDeath < form.birthDate) {
      return toast.error("Date of death cannot be before date of birth");
    }
    if (form.hometownStateId && !form.hometownGeographyId) {
      return toast.error("Select a hometown district");
    }

    try {
      setLoading(true);
      const baseParams = {
        p_name: form.name.trim(),
        p_image_url: form.imageUrl.trim() || null,
        p_metadata: {},
      };

      if (isEditing) {
        const updated = await updatePerson({
          ...baseParams,
          p_person_id: record.id,
          p_metadata: null,
        });
        await savePersonDetails(record.id);
        toast.success("Person updated");
        await onSaved?.(updated);
        onOpenChange?.(false);
        return;
      }

      const created = await createPerson(baseParams);
      if (!created?.id) throw new Error("Person was created but no person ID was returned.");

      let finalRecord = created;
      let imageError = null;
      try {
        if (form.imageUrl) {
          const marker = "/storage/v1/object/public/governance/";
          const imageUrl = form.imageUrl.split("?")[0];
          const markerIndex = imageUrl.indexOf(marker);
          const draftPath = markerIndex >= 0
            ? decodeURIComponent(imageUrl.slice(markerIndex + marker.length))
            : null;
          if (draftPath?.startsWith(`person/draft-${draftId}`)) {
            const extension = draftPath.split(".").pop() || "jpg";
            const finalPath = `person/${created.id}.${extension}`;
            const publicUrl = await moveGovernanceFile(draftPath, finalPath);
            finalRecord = await updatePerson({
              p_person_id: created.id,
              p_name: form.name.trim(),
              p_image_url: publicUrl,
              p_metadata: null,
            });
          }
        }
        if (form.imageSourceUrl.trim()) {
          if (!isValidGovernanceImageUrl(form.imageSourceUrl.trim())) throw new Error(GOVERNANCE_IMAGE_URL_HELPER_TEXT);
          setImportingImage(true);
          const imported = await importPersonImage({ personId: created.id, sourceUrl: form.imageSourceUrl.trim() });
          finalRecord = await updatePerson({
            p_person_id: created.id,
            p_name: form.name.trim(),
            p_image_url: imported.imageUrl,
            p_metadata: null,
          });
        }
      } catch (error) {
        imageError = error;
      }

      await savePersonDetails(created.id);
      await onSaved?.(finalRecord);
      toast.success("Person created");
      if (imageError) toast.warning(`Person created, but the image could not be saved: ${imageError?.message || "Image import failed"}`);
      onOpenChange?.(false);
    } catch (error) {
      toast.error(error?.message || "Unable to save person");
    } finally {
      setImportingImage(false);
      setLoading(false);
    }
  };

  const busy = loading || loadingRecord || importingImage;
  const stateOptions = states.map((item) => ({ value: item.id, label: item.name }));
  const districtOptions = districts.map((item) => ({ value: item.id, label: item.name }));
  const serviceOptions = services.map((item) => ({
    value: item.id,
    label: item.abbreviation ? `${item.name} (${item.abbreviation})` : item.name,
  }));
  const educationSelectOptions = educationOptions.map((item) => ({
    value: item.id,
    label: item.institution_type ? `${item.name} · ${item.institution_type}` : item.name,
    searchValue: item.name,
    geographyId: item.geography_id,
  }));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full max-w-none flex-col gap-0 overflow-x-hidden p-0 sm:max-w-xl">
        <SheetHeader className="border-b px-5 py-4 sm:px-6">
          <SheetTitle className="flex items-center gap-2">
            <UserRound className="h-4 w-4" />
            {isEditing ? "Edit person" : "Add person"}
          </SheetTitle>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-5 sm:px-6">
          {loadingRecord ? (
            <div className="space-y-3 py-4">
              <div className="h-9 animate-pulse rounded-md bg-muted" />
              <div className="h-20 animate-pulse rounded-md bg-muted" />
              <div className="h-9 animate-pulse rounded-md bg-muted" />
            </div>
          ) : (
            <Tabs defaultValue="details" className="space-y-4">
              <TabsList className="grid h-auto w-full grid-cols-3">
                <TabsTrigger value="details">Details</TabsTrigger>
                <TabsTrigger value="service">Service</TabsTrigger>
                <TabsTrigger value="education">Education</TabsTrigger>
              </TabsList>
              <TabsContent value="details" className="mt-0 space-y-5 py-2">
              <ImageUpload
                bucket="governance"
                path={imagePath}
                value={form.imageUrl || null}
                onChange={(value) => setField("imageUrl", value || "")}
                label="Person image"
                helperText="PNG, JPG or WebP · up to 5 MB"
                disabled={busy}
              />

              <div className="space-y-2">
                <Label htmlFor="governance-person-image-url">Or import from URL</Label>
                <div className="flex gap-2">
                  <Input
                    id="governance-person-image-url"
                    type="url"
                    value={form.imageSourceUrl}
                    onChange={(event) => setField("imageSourceUrl", event.target.value)}
                    placeholder="Paste direct image URL (HTTPS)"
                    disabled={busy}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") { event.preventDefault(); importImage(); }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={importImage}
                    disabled={busy || !form.imageSourceUrl.trim() || !imageSourceIsValid || !isEditing}
                  >
                    {importingImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
                    <span className="hidden sm:inline">{importingImage ? "Importing..." : "Import"}</span>
                  </Button>
                </div>
                {!isEditing && form.imageSourceUrl.trim() && (
                  <p className="text-xs text-muted-foreground">The person will be created first, then the image will be imported automatically.</p>
                )}
                {!imageSourceIsValid && <p className="text-xs text-destructive">{GOVERNANCE_IMAGE_URL_HELPER_TEXT}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="governance-person-name">Name</Label>
                <Input
                  id="governance-person-name"
                  value={form.name}
                  onChange={(event) => setField("name", event.target.value)}
                  placeholder="e.g. Jane Doe"
                  disabled={busy}
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="governance-person-birth-date">Date of birth</Label>
                  <Input
                    id="governance-person-birth-date"
                    type="date"
                    value={form.birthDate}
                    onChange={(event) => setField("birthDate", event.target.value)}
                    max={form.dateOfDeath || undefined}
                    disabled={busy}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="governance-person-date-of-death">Date of death</Label>
                  <Input
                    id="governance-person-date-of-death"
                    type="date"
                    value={form.dateOfDeath}
                    onChange={(event) => setField("dateOfDeath", event.target.value)}
                    min={form.birthDate || undefined}
                    disabled={busy}
                  />
                </div>
              </div>

              <section className="space-y-2">
                <Label>Hometown</Label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <SearchableSelect
                    value={form.hometownStateId}
                    onValueChange={(value) => setForm((current) => ({
                      ...current,
                      hometownStateId: value,
                      hometownGeographyId: "",
                    }))}
                    options={stateOptions}
                    placeholder="Select state / UT"
                    searchPlaceholder="Search states and UTs..."
                    emptyText="No states found."
                    disabled={busy}
                  />
                  <SearchableSelect
                    value={form.hometownGeographyId}
                    onValueChange={(value) => setField("hometownGeographyId", value)}
                    options={districtOptions}
                    placeholder={form.hometownStateId ? "Select district" : "Choose state first"}
                    searchPlaceholder="Search districts..."
                    emptyText="No districts found for this state."
                    disabled={busy || !form.hometownStateId}
                  />
                </div>
              </section>

              </TabsContent>

              <TabsContent value="service" className="mt-0 space-y-4 py-2">
                <div className="space-y-1">
                  <h3 className="text-sm font-medium">Service affiliations</h3>
                  <p className="text-xs text-muted-foreground">Add the civil or public service affiliations associated with this person.</p>
                </div>
                <ReferenceListField
                  label="Service"
                  values={form.serviceIds}
                  options={serviceOptions}
                  onChange={(value) => setField("serviceIds", value)}
                  disabled={busy}
                  emptyText="No services are currently available in the service catalogue."
                />
              </TabsContent>

              <TabsContent value="education" className="mt-0 space-y-4 py-2">
                <div className="space-y-1">
                  <h3 className="text-sm font-medium">Education</h3>
                  <p className="text-xs text-muted-foreground">Filter institutions by location, then search by institution name.</p>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>State / UT</Label>
                    <SearchableSelect
                      value={educationStateId}
                      onValueChange={(value) => {
                        setEducationStateId(value);
                        setEducationDistrictId("");
                      }}
                      options={stateOptions}
                      placeholder="All states / UTs"
                      searchPlaceholder="Search states and UTs..."
                      emptyText="No states found."
                      disabled={busy}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>District</Label>
                    <SearchableSelect
                      value={educationDistrictId}
                      onValueChange={setEducationDistrictId}
                      options={educationDistricts
                        .filter((item) => !educationStateId || item.parent_id === educationStateId)
                        .map((item) => ({ value: item.id, label: item.name }))}
                      placeholder={educationStateId ? "All districts" : "Select state first"}
                      searchPlaceholder="Search districts..."
                      emptyText="No districts found."
                      disabled={busy || !educationStateId}
                    />
                  </div>
                </div>
                <ReferenceListField
                  label="Institution"
                  values={form.educationIds}
                  options={educationSelectOptions.filter((item) => {
                    if (!educationStateId && !educationDistrictId) return true;
                    const selectedDistrict = educationDistricts.find((district) => district.id === educationDistrictId);
                    const districtIds = educationDistricts
                      .filter((district) => educationDistrictId
                        ? district.id === educationDistrictId
                        : district.parent_id === educationStateId)
                      .map((district) => district.id);
                    const selectedIds = new Set(form.educationIds.filter(Boolean));
                    return (item.geography_id && districtIds.includes(item.geography_id)) || selectedIds.has(item.value);
                  })}
                  onChange={(value) => setField("educationIds", value)}
                  disabled={busy}
                  emptyText="No education institutions match this location. Clear the filters to search the full catalogue."
                />
                <p className="text-xs text-muted-foreground">Institutions without a mapped district are included only when no location filter is applied.</p>
              </TabsContent>
            </Tabs>
            </div>
          )}
        </div>

        <SheetFooter className="flex-row items-center justify-between gap-3 border-t px-5 py-4 sm:px-6">
          <Button type="button" variant="outline" onClick={() => onOpenChange?.(false)} disabled={busy}>Cancel</Button>
          <Button type="button" onClick={save} disabled={busy || loadingRecord}>
            {loading ? importingImage ? "Importing image..." : "Saving..." : isEditing ? "Save changes" : "Create person"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
