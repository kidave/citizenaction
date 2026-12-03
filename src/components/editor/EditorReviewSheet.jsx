"use client";

import { useMemo } from "react";
import { ArrowLeft, CalendarDays, Eye, MapPin, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";
import { formatActionDate } from "@/components/calendar/ActionDatePicker";
import { getGovernanceLabel } from "@/utils/governance";

function formatContext(context) {
  if (!context) return null;
  const items = [
    ...(context.governance || []).map((item) => item.short_name || item.name),
    ...(context.people || []).map((item) => item.name),
    ...(context.categories || []).map((item) => item.name),
    context.district?.name,
  ].filter(Boolean);
  return [...new Set(items)].join(", ") || null;
}

function Value({ children, empty = "Not set" }) {
  return <p className={children ? "text-sm font-medium" : "text-sm text-muted-foreground"}>{children || empty}</p>;
}

export default function EditorReviewSheet({ open, onOpenChange, editor, onSubmit, submitting = false, onPreview, submitLabel = "Submit" }) {
  const spaces = Array.isArray(editor?.spaces) ? editor.spaces : [];
  const governance = Array.isArray(editor?.governance) ? editor.governance : [];
  const date = useMemo(
    () => editor?.start_at ? formatActionDate(editor.start_at, editor.datePrecision || "date") : null,
    [editor?.start_at, editor?.datePrecision],
  );
  const location = editor?.address || (editor?.lat != null && editor?.lng != null
    ? `${Number(editor.lat).toFixed(5)}, ${Number(editor.lng).toFixed(5)}`
    : null);
  const selectedGovernance = governance.map((item) => item?.name || item?.short_name || getGovernanceLabel(item)).filter(Boolean);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="flex max-h-[90dvh] flex-col rounded-t-2xl px-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <SheetHeader className="shrink-0 px-5 pb-4 text-left">
          <div className="flex items-center justify-between pr-8">
            <SheetTitle>Review post</SheetTitle>
            {onPreview ? <Button type="button" variant="ghost" size="sm" onClick={onPreview}><Eye className="mr-2 h-4 w-4" />Preview</Button> : null}
          </div>
          <SheetDescription>Review the information that will be stored with your post.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5">
          <section className="space-y-1"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Context</h3><Value>{formatContext(editor?.context)}</Value></section>
          <Separator />
          <section className="space-y-2"><div className="flex items-center gap-2 text-muted-foreground"><CalendarDays className="h-4 w-4" /><h3 className="text-xs font-semibold uppercase tracking-wide">Action date</h3></div><Value>{date}</Value></section>
          <Separator />
          <section className="space-y-2"><div className="flex items-center gap-2 text-muted-foreground"><MapPin className="h-4 w-4" /><h3 className="text-xs font-semibold uppercase tracking-wide">Address</h3></div><Value>{location}</Value></section>
          <Separator />
          <section className="space-y-1"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Space</h3><Value>{spaces.length ? spaces.map((space) => space?.name).filter(Boolean).join(", ") : "Public"}</Value></section>
          <Separator />
          <section className="space-y-1"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Governance</h3><Value>{selectedGovernance.length ? selectedGovernance.join(", ") : null}</Value></section>
        </div>
        <SheetFooter className="mt-4 shrink-0 flex-row justify-between border-t px-5 pt-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}><ArrowLeft className="mr-2 h-4 w-4" />Back to editor</Button>
          <Button type="button" onClick={onSubmit} disabled={submitting}><Send className="mr-2 h-4 w-4" />{submitting ? "Submitting…" : submitLabel}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
