import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, X, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import SearchableCombobox from "@/components/ui/SearchableCombobox";
import { supabase } from "@/lib/supabase/client";

function MultiReferenceEditor({ title, values, options, onChange, emptyText, disabled }) {
  const selected = values.filter(Boolean);
  const available = options.filter((item) => !selected.includes(item.value));
  return <div className="space-y-2">
    <div className="flex items-center justify-between"><Label>{title}</Label><Button type="button" size="sm" variant="ghost" onClick={() => onChange([...values, ""])} disabled={disabled || !available.length}><Plus className="mr-1 h-3.5 w-3.5" />Add</Button></div>
    {values.map((value, index) => {
      const rowOptions = [...available, ...(value ? options.filter((item) => item.value === value) : [])];
      return <div key={index} className="flex gap-2"><div className="min-w-0 flex-1"><SearchableCombobox value={value} onValueChange={(next) => onChange(values.map((item, i) => i === index ? next : item))} options={rowOptions} placeholder={`Select ${title.toLowerCase()}`} searchPlaceholder={`Search ${title.toLowerCase()}...`} emptyText={emptyText} disabled={disabled || !rowOptions.length} /></div><Button type="button" size="icon" variant="ghost" onClick={() => onChange(values.filter((_, i) => i !== index))} disabled={disabled} aria-label={`Remove ${title.toLowerCase()}`}><X className="h-4 w-4" /></Button></div>;
    })}
    {!options.length && <p className="text-xs text-muted-foreground">{emptyText}</p>}
  </div>;
}

export default function GovernancePersonReferences({ personId, canManage = false, onSaved }) {
  const [serviceOptions, setServiceOptions] = useState([]);
  const [educationOptions, setEducationOptions] = useState([]);
  const [states, setStates] = useState([]);
  const [districts, setDistricts] = useState([]);
  const [serviceValues, setServiceValues] = useState([]);
  const [educationValues, setEducationValues] = useState([]);
  const [serviceItems, setServiceItems] = useState([]);
  const [educationItems, setEducationItems] = useState([]);
  const [stateId, setStateId] = useState("");
  const [districtId, setDistrictId] = useState("");
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const results = await Promise.all([
        supabase.from("person_service").select("service_id").eq("person_id", personId),
        supabase.from("person_education").select("education_id").eq("person_id", personId),
        supabase.from("service").select("id,name,abbreviation").eq("status", "active").order("name"),
        supabase.from("education").select("id,name,institution_type,geography_id").eq("is_active", true).order("name").range(0, 999),
        supabase.from("education").select("id,name,institution_type,geography_id").eq("is_active", true).order("name").range(1000, 1999),
        supabase.from("geographies").select("id,name").eq("type", "state").eq("country_code", "IN").order("name"),
        supabase.from("geographies").select("id,name,parent_id").eq("type", "district").order("name"),
      ]);
      if (cancelled) return;
      const failed = results.find((result) => result.error);
      if (failed) { toast.error(failed.error.message || "Unable to load person affiliations"); setLoading(false); return; }
      const [serviceLinks, educationLinks, services, eduA, eduB, stateRows, districtRows] = results;
      const serviceRows = services.data || [];
      const educationRows = [...(eduA.data || []), ...(eduB.data || [])];
      const serviceIds = (serviceLinks.data || []).map((item) => item.service_id);
      const educationIds = (educationLinks.data || []).map((item) => item.education_id);
      setServiceOptions(serviceRows.map((item) => ({ value: item.id, label: item.abbreviation ? `${item.name} (${item.abbreviation})` : item.name })));
      setEducationOptions(educationRows.map((item) => ({ value: item.id, label: item.institution_type ? `${item.name} · ${item.institution_type}` : item.name, geographyId: item.geography_id })));
      setServiceItems(serviceRows.filter((item) => serviceIds.includes(item.id)));
      setEducationItems(educationRows.filter((item) => educationIds.includes(item.id)));
      setServiceValues(serviceIds.length ? serviceIds : [""]);
      setEducationValues(educationIds.length ? educationIds : [""]);
      setStates(stateRows.data || []);
      setDistricts(districtRows.data || []);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [personId]);

  const filteredEducation = useMemo(() => {
    const ids = districts.filter((item) => districtId ? item.id === districtId : !stateId || item.parent_id === stateId).map((item) => item.id);
    return educationOptions.filter((item) => (!stateId && !districtId) || (item.geographyId && ids.includes(item.geographyId)) || educationValues.includes(item.value));
  }, [educationOptions, districts, stateId, districtId, educationValues]);

  const save = async () => {
    try {
      setSaving(true);
      for (const [table, key, values] of [["person_education", "education_id", educationValues], ["person_service", "service_id", serviceValues]]) {
        const { error: removeError } = await supabase.from(table).delete().eq("person_id", personId);
        if (removeError) throw removeError;
        const ids = [...new Set(values.filter(Boolean))];
        if (ids.length) {
          const { error } = await supabase.from(table).insert(ids.map((id) => ({ person_id: personId, [key]: id })));
          if (error) throw error;
        }
      }
      setEducationItems(educationOptions.filter((item) => educationValues.includes(item.value)).map((item) => ({ id: item.value, name: item.label })));
      setServiceItems(serviceOptions.filter((item) => serviceValues.includes(item.value)).map((item) => ({ id: item.value, name: item.label })));
      setEditing(false);
      toast.success("Education and service affiliations updated");
      await onSaved?.();
    } catch (error) { toast.error(error?.message || "Unable to update affiliations"); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="space-y-3"><div className="h-5 w-32 animate-pulse rounded bg-muted" /><div className="h-16 animate-pulse rounded bg-muted" /></div>;

  return <div className="space-y-4">
    <div className="flex items-center justify-between gap-3"><div><h2 className="text-sm font-semibold">Education & Service</h2><p className="mt-1 text-xs text-muted-foreground">Institutions attended and public service affiliations.</p></div>{canManage && <Button type="button" size="sm" variant="outline" onClick={() => setEditing((value) => !value)}><Pencil className="mr-1 h-3.5 w-3.5" />{editing ? "Cancel editing" : "Manage"}</Button>}</div>
    {editing && canManage ? <div className="grid gap-4 sm:grid-cols-2">
      <Card><CardContent className="space-y-3 p-4"><h3 className="text-sm font-medium">Education</h3>
        <div className="space-y-2"><Label>State / UT</Label><SearchableCombobox value={stateId} onValueChange={(value) => { setStateId(value); setDistrictId(""); }} options={states.map((item) => ({ value: item.id, label: item.name }))} placeholder="All states / UTs" searchPlaceholder="Search states and UTs..." /><Label>District</Label><SearchableCombobox value={districtId} onValueChange={setDistrictId} options={districts.filter((item) => !stateId || item.parent_id === stateId).map((item) => ({ value: item.id, label: item.name }))} placeholder={stateId ? "All districts" : "Select state first"} searchPlaceholder="Search districts..." disabled={!stateId} /></div>
        <MultiReferenceEditor title="Institution" values={educationValues} options={filteredEducation} onChange={setEducationValues} emptyText="No institutions match this location. Clear filters to search the full catalogue." disabled={saving} />
      </CardContent></Card>
      <Card><CardContent className="space-y-3 p-4"><h3 className="text-sm font-medium">Service</h3><MultiReferenceEditor title="Service" values={serviceValues} options={serviceOptions} onChange={setServiceValues} emptyText="No services are currently available in the service catalogue." disabled={saving} /></CardContent></Card>
      <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={saving}>Cancel</Button><Button type="button" onClick={save} disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}Save affiliations</Button></div>
    </div> : <div className="grid gap-4 sm:grid-cols-2">
      <Card><CardContent className="p-4"><h3 className="mb-2 text-sm font-medium">Education</h3>{educationItems.length ? <ul className="space-y-2 text-sm">{educationItems.map((item) => <li key={item.id}>{item.name}</li>)}</ul> : <p className="text-sm text-muted-foreground">No education records added.</p>}</CardContent></Card>
      <Card><CardContent className="p-4"><h3 className="mb-2 text-sm font-medium">Service</h3>{serviceItems.length ? <ul className="space-y-2 text-sm">{serviceItems.map((item) => <li key={item.id}>{item.name}</li>)}</ul> : <p className="text-sm text-muted-foreground">No service affiliations added.</p>}</CardContent></Card>
    </div>}
  </div>;
}
