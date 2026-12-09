"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/combobox";
import { cn } from "@/lib/utils";

/**
 * Shared searchable single-select built on the shadcn/Base UI Combobox primitive.
 */
export default function SearchableCombobox({
  id,
  value = "",
  onValueChange,
  options = [],
  placeholder = "Search...",
  emptyText = "No results found.",
  searchPlaceholder = "Search...",
  disabled = false,
  ariaLabel,
  className,
  contentClassName,
  renderOption,
  renderValue,
  onSearch,
  searchLoading = false,
  searchDebounceMs = 300,
  loadingText = "Searching...",
  clearable = true,
  open: controlledOpen,
  onOpenChange,
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [search, setSearch] = useState("");
  const isOpen = controlledOpen ?? internalOpen;

  const normalizedOptions = useMemo(
    () =>
      options
        .filter((option) => option && option.value !== undefined && option.value !== null)
        .map((option) => ({
          ...option,
          label: String(option.label ?? option.value),
        })),
    [options],
  );

  const selected = normalizedOptions.find((option) => option.value === value) ?? null;

  useEffect(() => {
    if (!isOpen || !onSearch) return undefined;
    const timeout = setTimeout(
      () => onSearch(search.trim()),
      Math.max(0, searchDebounceMs),
    );
    return () => clearTimeout(timeout);
  }, [isOpen, search, onSearch, searchDebounceMs]);

  const handleOpenChange = (nextOpen) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    if (!nextOpen) setSearch("");
    onOpenChange?.(nextOpen);
  };

  const handleValueChange = (option) => {
    onValueChange?.(option?.value ?? "");
    handleOpenChange(false);
  };

  const handleClear = (event) => {
    event.preventDefault();
    event.stopPropagation();
    onValueChange?.("");
    setSearch("");
  };

  const localFilter = (option, query) => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return true;
    return `${option.label} ${option.searchValue ?? ""}`
      .toLocaleLowerCase()
      .includes(normalizedQuery);
  };

  return (
    <Combobox
      items={normalizedOptions}
      value={selected}
      onValueChange={handleValueChange}
      open={isOpen}
      onOpenChange={handleOpenChange}
      inputValue={search}
      onInputValueChange={setSearch}
      itemToStringLabel={(option) => option?.inputLabel ?? option?.label ?? ""}
      itemToStringValue={(option) => String(option?.value ?? "")}
      isItemEqualToValue={(option, current) => option?.value === current?.value}
      filter={onSearch ? () => true : localFilter}
      autoHighlight
      disabled={disabled}
    >
      <div className="flex w-full items-center gap-1">
        <ComboboxTrigger
          id={id}
          aria-label={ariaLabel || placeholder}
          disabled={disabled}
          className={cn(
            "h-9 min-w-0 flex-1 justify-between rounded-md border border-input bg-background px-3 text-left text-sm font-normal shadow-xs hover:bg-accent hover:text-accent-foreground",
            className,
          )}
        >
          <ComboboxValue placeholder={placeholder}>
            {(option) =>
              option
                ? renderValue
                  ? renderValue(option)
                  : <span className="block min-w-0 truncate">{option.label}</span>
                : placeholder
            }
          </ComboboxValue>
        </ComboboxTrigger>
        {clearable && selected && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            aria-label="Clear selection"
            title="Clear selection"
            disabled={disabled}
            onClick={handleClear}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      <ComboboxContent
        side="bottom"
        sideOffset={6}
        className={cn("w-[var(--anchor-width)]", contentClassName)}
      >
        <ComboboxInput
          showTrigger={false}
          showClear={false}
          placeholder={searchPlaceholder}
          aria-label={ariaLabel ? `Search ${ariaLabel}` : searchPlaceholder}
          className="mx-1 mt-1"
        />
        {searchLoading ? (
          <div className="flex items-center justify-center gap-2 py-5 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {loadingText}
          </div>
        ) : (
          <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        )}
        <ComboboxList>
          {(option) => (
            <ComboboxItem key={String(option.value)} value={option}>
              {renderOption ? renderOption(option) : (
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
              )}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
