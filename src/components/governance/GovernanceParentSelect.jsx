"use client";

import { useEffect, useState } from "react";
import SearchableCombobox from "@/components/ui/SearchableCombobox";
import { supabase } from "@/lib/supabase/client";
import { formatGovernanceType } from "@/utils/governance";

const NO_PARENT = "__no_parent__";

export default function GovernanceParentSelect({
  value = null,
  domain = null,
  excludeId = null,
  onValueChange,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!value) {
      setSelected(null);
      return () => { cancelled = true; };
    }

    const loadSelected = async () => {
      const { data, error } = await supabase
        .from("governance")
        .select("id,name,type,domain")
        .eq("id", value)
        .maybeSingle();
      if (cancelled) return;
      if (error) return;
      if (data && data.domain === domain) setSelected(data);
      else setSelected(null);
    };

    loadSelected();
    return () => { cancelled = true; };
  }, [value, domain]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const timeout = setTimeout(async () => {
      setLoading(true);
      let query = supabase
        .from("governance")
        .select("id,name,type,domain")
        .order("name")
        .limit(40);

      query = domain ? query.eq("domain", domain) : query.is("domain", null);
      if (excludeId) query = query.neq("id", excludeId);
      if (search.trim()) query = query.ilike("name", `%${search.trim()}%`);

      const { data, error } = await query;
      if (cancelled) return;
      setLoading(false);
      if (error) {
        setOptions([]);
        return;
      }
      setOptions(data || []);
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [open, search, domain, excludeId]);

  const comboboxOptions = [
    {
      value: NO_PARENT,
      label: "No parent organisation",
      searchValue: "no parent organisation root",
      type: null,
    },
    ...(selected && !options.some((item) => item.id === selected.id)
      ? [{
          value: selected.id,
          label: selected.name,
          inputLabel: `${selected.name} · ${formatGovernanceType(selected.type)}`,
          searchValue: `${selected.name} ${formatGovernanceType(selected.type)}`,
          type: selected.type,
        }]
      : []),
    ...options.map((item) => ({
      value: item.id,
      label: item.name,
      inputLabel: `${item.name} · ${formatGovernanceType(item.type)}`,
      searchValue: `${item.name} ${formatGovernanceType(item.type)}`,
      type: item.type,
    })),
  ];

  const renderOrganization = (item) => (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <span className="truncate">{item.label}</span>
      {item.type && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {formatGovernanceType(item.type)}
        </span>
      )}
    </div>
  );

  return (
    <SearchableCombobox
      value={value || NO_PARENT}
      clearable={value != null}
      onValueChange={(nextValue) => {
        const next = nextValue === NO_PARENT
          ? null
          : options.find((item) => item.id === nextValue) ||
            (selected?.id === nextValue ? selected : null);
        setSelected(next);
        onValueChange?.(nextValue === NO_PARENT || !nextValue ? null : nextValue);
      }}
      options={comboboxOptions}
      placeholder="No parent organisation"
      searchPlaceholder="Search parent organisations..."
      emptyText="No matching organisations found."
      disabled={disabled}
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setSearch("");
      }}
      onSearch={setSearch}
      searchDebounceMs={0}
      searchLoading={loading}
      loadingText="Searching organisations..."
      renderOption={renderOrganization}
    />
  );
}
