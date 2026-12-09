"use client";

import { useMemo } from "react";
import SearchableCombobox from "@/components/ui/SearchableCombobox";
import { useGovernanceOrganizations } from "@/hooks/governance/useGovernanceOrganizations";

export default function GovernanceOrganizationSelector({
  value = null,
  onValueChange,
  className,
}) {
  const organizationsQuery = useGovernanceOrganizations();

  const options = useMemo(
    () => [
      { value: "all", label: "All organizations", searchValue: "all organizations" },
      ...(organizationsQuery.data || [])
        .filter((item) => item?.id && item?.name)
        .map((item) => ({
          value: item.id,
          label: item.name,
          searchValue: item.short_name || "",
        })),
    ],
    [organizationsQuery.data],
  );

  return (
    <SearchableCombobox
      value={value ?? "all"}
      clearable={value != null}
      onValueChange={(nextValue) => {
        onValueChange?.(nextValue === "all" || !nextValue ? null : nextValue);
      }}
      options={options}
      placeholder="All organizations"
      searchPlaceholder="Search organizations..."
      emptyText="No organizations found."
      searchLoading={organizationsQuery.isLoading}
      className={className}
      ariaLabel="Select organization"
    />
  );
}
