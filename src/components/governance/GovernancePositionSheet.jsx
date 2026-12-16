"use client";

import { useEffect, useState } from "react";
import GovernanceContextSheetHeader from "@/components/governance/GovernanceContextSheetHeader";
import { toast } from "sonner";
import { completeGovernanceSave } from "@/utils/governanceSave";


import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetFooter, SheetHeader } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import SearchableCombobox from "@/components/ui/SearchableCombobox";
import { supabase } from "@/lib/supabase/client";
import { useGovernanceCrud } from "@/hooks/governance/useGovernanceCrud";

function emptyForm() {
  return {
    name: "",
    department: "",
    description: "",
    officialPhone: "",
    officialEmail: "",
    organizationId: "",
    reportsToPositionId: "",
    isPrimary: false,
    isVacant: false,
  };
}

export default function GovernancePositionSheet({
  open,
  onOpenChange,
  record = null,
  defaultOrganizationId = null,
  onSaved,
}) {
  const [form, setForm] = useState(emptyForm);
  const [organization, setOrganization] = useState(null);
  const [reportingPositions, setReportingPositions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingRecord, setLoadingRecord] = useState(false);

  const isEditing = !!record?.id;
  const { createPosition, updatePosition } = useGovernanceCrud();

  useEffect(() => {
    if (!open) return;

    let cancelled = false;

    const load = async () => {
      setLoadingRecord(isEditing);
      setOrganization(null);
      setReportingPositions([]);

      const positionResult = isEditing
        ? await supabase
            .from("position")
            .select("id,name,department,description,appointing_organization_id,reports_to_position_id,metadata,official_phone,official_email,lat,lng,address,is_primary,is_vacant")
            .eq("id", record.id)
            .single()
        : { data: null, error: null };

      if (cancelled) return;
      if (positionResult.error) {
        toast.error(positionResult.error.message);
        setLoadingRecord(false);
        return;
      }

      const organizationId =
        positionResult.data?.appointing_organization_id ||
        defaultOrganizationId ||
        "";

      if (!organizationId) {
        setForm(emptyForm());
        setLoadingRecord(false);
        return;
      }

      const [organizationResult, positionsResult] = await Promise.all([
        supabase
          .from("governance")
          .select("id,name,short_name,slug,type,status,image_url,domain")
          .eq("id", organizationId)
          .maybeSingle(),
        supabase
          .from("position")
          .select("id,name,department,slug,appointing_organization_id,image_url")
          .eq("appointing_organization_id", organizationId)
          .neq("id", record?.id || "00000000-0000-0000-0000-000000000000")
          .order("name"),
      ]);

      if (cancelled) return;
      if (organizationResult.error) {
        toast.error(organizationResult.error.message);
        setLoadingRecord(false);
        return;
      }
      if (positionsResult.error) {
        toast.error(positionsResult.error.message);
        setLoadingRecord(false);
        return;
      }

      const position = positionResult.data;
      setOrganization(organizationResult.data || null);
      setReportingPositions(positionsResult.data || []);
      setForm(
        position
          ? {
              name: position.name || "",
              department: position.department || "",
              description: [position.description, position.metadata?.responsibilities, position.metadata?.qualifications].filter(Boolean).join("\n\n"),
              officialPhone: position.official_phone || position.metadata?.official_phone || "",
              officialEmail: position.official_email || position.metadata?.official_email || "",
              organizationId: position.appointing_organization_id || "",
              reportsToPositionId: position.reports_to_position_id || "",
              isPrimary: Boolean(position.is_primary),
              isVacant: Boolean(position.is_vacant),
            }
          : {
              ...emptyForm(),
              organizationId,
              isPrimary: false,
            },
      );
      setLoadingRecord(false);
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [open, record?.id, defaultOrganizationId, isEditing]);

  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const save = async () => {
    if (!form.name.trim()) {
      toast.error("Position name is required");
      return;
    }

    try {
      setLoading(true);
      const params = isEditing
        ? {
            p_position_id: record.id,
            p_name: form.name.trim(),
            p_description: form.description.trim() || null,
            p_image_url: null,
            p_reports_to_position_id: form.reportsToPositionId || null,
            p_metadata: null,
          }
        : {
            p_name: form.name.trim(),
            p_description: form.description.trim() || null,
            p_image_url: null,
            p_category_id: null,
            p_metadata: null,
            p_appointing_organization_id: form.organizationId,
            p_reports_to_position_id: form.reportsToPositionId || null,
          };

      const result = isEditing ? await updatePosition(params) : await createPosition(params);
      const savedPositionId = record?.id || result?.id || result?.data?.id;
      let supplementalSaveError = null;
      if (savedPositionId) {
        const { error } = await supabase
          .from("position")
          .update({
            official_phone: form.officialPhone.trim() || null,
            official_email: form.officialEmail.trim() || null,
            department: form.department.trim() || null,
            is_primary: Boolean(form.isPrimary),
            is_vacant: Boolean(form.isVacant),
          })
          .eq("id", savedPositionId);
        supplementalSaveError = error;
      }

      await completeGovernanceSave({
        onOpenChange,
        onSaved,
        result,
        successMessage: isEditing ? "Position updated" : "Position created",
        refreshWarningMessage: "Position saved, but the directory could not be refreshed.",
      });
      if (supplementalSaveError) {
        toast.warning(`Position saved, but contact and department details could not be saved: ${supplementalSaveError.message}`);
      }
    } catch (error) {
      toast.error(error?.message || "Unable to save position");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full max-w-none flex-col gap-0 overflow-x-clip p-0 sm:max-w-xl">
        <SheetHeader className="border-b px-5 py-3 sm:px-6">
          <GovernanceContextSheetHeader title={isEditing ? "Edit position" : "Add position"} organization={organization} />
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-clip px-5 py-5 sm:px-6">

        {loadingRecord ? (
          <div className="space-y-3 py-4">
            <div className="h-9 animate-pulse rounded-md bg-muted" />
            <div className="h-20 animate-pulse rounded-md bg-muted" />
            <div className="h-9 animate-pulse rounded-md bg-muted" />
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <div className="min-w-0 space-y-2">
                <Label htmlFor="governance-position-name">Name</Label>
                <Input
                  id="governance-position-name"
                  value={form.name}
                  onChange={(event) => setField("name", event.target.value)}
                  placeholder="e.g. Commissioner"
                  disabled={loading}
                  autoFocus={!isEditing}
                />
              </div>
              <div className="flex min-h-9 items-center gap-2 rounded-md border px-3 py-2 sm:mb-0">
                <Checkbox
                  id="governance-position-primary"
                  checked={form.isPrimary}
                  onCheckedChange={(checked) => setField("isPrimary", checked === true)}
                  disabled={loading}
                />
                <Label htmlFor="governance-position-primary" className="whitespace-nowrap">Primary position</Label>
              </div>
            </div>


            <div className="flex items-center justify-between gap-4 rounded-md border px-3 py-3">
              <div className="space-y-0.5">
                <Label htmlFor="governance-position-vacant">Position is vacant</Label>
                <p className="text-xs text-muted-foreground">A vacant position has no current officeholder.</p>
              </div>
              <Switch
                id="governance-position-vacant"
                checked={form.isVacant}
                onCheckedChange={(checked) => setField("isVacant", checked)}
                disabled={loading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="governance-position-department">Department</Label>
              <Input id="governance-position-department" value={form.department} onChange={(event) => setField("department", event.target.value)} placeholder="e.g. Roads, Fire, Finance" disabled={loading} />
            </div>

            <div className="space-y-2">
              <Label>Reports to</Label>
              <SearchableCombobox
                value={form.reportsToPositionId}
                onValueChange={(value) => setField("reportsToPositionId", value)}
                options={reportingPositions.map((item) => ({
                  value: item.id,
                  label: item.name,
                  searchValue: [item.name, item.department].filter(Boolean).join(" "),
                  department: item.department || "",
                }))}
                renderOption={(option) => (
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm">{option.label}</span>
                    {option.department && (
                      <span className="truncate text-xs text-muted-foreground">{option.department}</span>
                    )}
                  </div>
                )}
                placeholder="No reporting position"
                searchPlaceholder="Search positions..."
                emptyText="No other positions in this organization."
                disabled={loading}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <Label htmlFor="governance-position-official-phone">Official office phone</Label>
                <Input id="governance-position-official-phone" type="tel" value={form.officialPhone} onChange={(event) => setField("officialPhone", event.target.value)} placeholder="Office contact number" disabled={loading} />
              </div>
              <div className="min-w-0 space-y-2">
                <Label htmlFor="governance-position-official-email">Official office email</Label>
                <Input id="governance-position-official-email" type="email" value={form.officialEmail} onChange={(event) => setField("officialEmail", event.target.value)} placeholder="office@example.gov" disabled={loading} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="governance-position-description">Description</Label>
              <Textarea
                id="governance-position-description"
                value={form.description}
                onChange={(event) => setField("description", event.target.value)}
                placeholder="Describe the position, including its purpose, responsibilities, or qualifications."
                rows={4}
                disabled={loading}
              />
            </div>


          </div>
        )}

        </div>

        <SheetFooter className="flex-row items-center justify-between gap-3 border-t px-5 py-4 sm:px-6">
          <Button type="button" variant="outline" onClick={() => onOpenChange?.(false)} disabled={loading}>Cancel</Button>
          <Button type="button" onClick={save} disabled={loading || loadingRecord || !organization}>
            {loading ? "Saving..." : isEditing ? "Save changes" : "Create position"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
