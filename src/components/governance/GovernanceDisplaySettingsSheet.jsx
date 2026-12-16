"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { supabase } from "@/lib/supabase/client";

const SETTING_GROUPS = [
  {
    title: "Organization",
    items: [
      ["displayTerm", "display_term", "Display term"],
      ["displayDepartment", "display_department", "Display department"],
      ["displayMap", "display_geography", "Display map"],
      ["displayBoundary", "display_boundary", "Display map boundary"],
    ],
  },
  {
    title: "Position",
    items: [
      ["displayPositionContact", "display_position_contact", "Display contact"],
      ["displayPositionAddress", "display_position_address", "Display address"],
      ["displayPositionBoundary", "display_position_boundary", "Display boundary"],
    ],
  },
  {
    title: "Appointment",
    items: [
      ["displayPosition", "display_position", "Display position"],
      ["displayAppointmentContact", "display_appointment_contact", "Display contact"],
      ["displayAppointmentAddress", "display_appointment_address", "Display address"],
      ["displayAppointmentBoundary", "display_appointment_boundary", "Display boundary"],
      ["displayAppointmentPoliticalParty", "display_appointment_political_party", "Display political party"],
    ],
  },
];

const DEFAULTS = {
  displayTerm: false,
  displayDepartment: false,
  displayMap: false,
  displayPosition: true,
  displayBoundary: false,
  displayPositionContact: false,
  displayPositionAddress: false,
  displayPositionBoundary: false,
  displayAppointmentContact: false,
  displayAppointmentAddress: false,
  displayAppointmentBoundary: false,
  displayAppointmentPoliticalParty: false,
};

function readSettings(record) {
  return {
    displayTerm: Boolean(record?.display_term),
    displayDepartment: Boolean(record?.display_department),
    displayMap: Boolean(record?.display_geography),
    displayPosition: Boolean(record?.display_position),
    displayBoundary: Boolean(record?.display_boundary),
    displayPositionContact: Boolean(record?.display_position_contact),
    displayPositionAddress: Boolean(record?.display_position_address),
    displayPositionBoundary: Boolean(record?.display_position_boundary),
    displayAppointmentContact: Boolean(record?.display_appointment_contact),
    displayAppointmentAddress: Boolean(record?.display_appointment_address),
    displayAppointmentBoundary: Boolean(record?.display_appointment_boundary),
    displayAppointmentPoliticalParty: Boolean(record?.display_appointment_political_party),
  };
}

export default function GovernanceDisplaySettingsSheet({
  open,
  onOpenChange,
  organization,
  onSaved,
}) {
  const [settings, setSettings] = useState(DEFAULTS);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setSettings(readSettings(organization));
  }, [open, organization]);

  const save = async () => {
    if (!organization?.id) return;
    try {
      setSaving(true);
      const { error } = await supabase.rpc("update_governance_display_settings", {
        p_governance_id: organization.id,
        p_display_term: settings.displayTerm,
        p_display_department: settings.displayDepartment,
        p_display_contact: Boolean(organization.display_contact),
        p_display_geography: settings.displayMap,
        p_display_address: Boolean(organization.display_address),
        p_display_position_contact: settings.displayPositionContact,
        p_display_position_address: settings.displayPositionAddress,
        p_display_position_boundary: settings.displayPositionBoundary,
        p_display_appointment_contact: settings.displayAppointmentContact,
        p_display_appointment_address: settings.displayAppointmentAddress,
        p_display_appointment_boundary: settings.displayAppointmentBoundary,
        p_display_position: settings.displayPosition,
        p_display_boundary: settings.displayBoundary,
        p_display_appointment_political_party: settings.displayAppointmentPoliticalParty,
      });
      if (error) throw error;
      toast.success("Display settings saved");
      await onSaved?.();
      onOpenChange?.(false);
    } catch (error) {
      toast.error(error?.message || "Unable to save display settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full max-w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-5 py-4 text-left">
          <SheetTitle>Display settings</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {SETTING_GROUPS.map((group) => (
            <section key={group.title} className="space-y-3">
              <h3 className="text-sm font-semibold">{group.title}</h3>
              <div className="space-y-3">
                {group.items.map(([field, , label]) => (
                  <div key={field} className="flex items-center justify-between gap-4">
                    <Label htmlFor={field} className="font-normal">{label}</Label>
                    <Switch
                      id={field}
                      checked={Boolean(settings[field])}
                      onCheckedChange={(value) => setSettings((current) => ({ ...current, [field]: value }))}
                      disabled={saving}
                    />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
        <SheetFooter className="flex-row items-center justify-between border-t px-5 py-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange?.(false)} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={save} disabled={saving}>{saving ? "Saving..." : "Save settings"}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
