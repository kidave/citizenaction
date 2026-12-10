"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { cn } from "@/lib/utils";

/**
 * Shared searchable single-select.
 *
 * The input is the selector and search control. The selected label is shown
 * while closed; typing filters the options directly in the same input.
 */
export default function SearchableCombobox({
  id,
  value = "",
  onValueChange,
  options = [],
  placeholder = "Search...",
  emptyText = "No results found.",
  searchPlaceholder,
  disabled = false,
  invalid = false,
  ariaLabel,
  className,
  contentClassName,
  renderOption,
  onSearch,
  searchLoading = false,
  onLoadMore,
  loadingMore = false,
  searchDebounceMs = 300,
  loadingText = "Searching...",
  clearable = true,
  showClear = true,
  autoHighlight = true,
  open: controlledOpen,
  onOpenChange,
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [portalContainer, setPortalContainer] = useState(null);
  const rootRef = useRef(null);
  const loadMoreLock = useRef(false);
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

  // Keep the popup inside a Radix Dialog/Sheet when this control is used there.
  // This preserves the dialog's modal pointer-event and focus-layer behaviour.
  useEffect(() => {
    const dialog = rootRef.current?.closest('[role="dialog"]');
    if (dialog) setPortalContainer(dialog);
  }, []);

  useEffect(() => {
    if (!isOpen || !onSearch) return undefined;

    const timeout = setTimeout(
      () => onSearch(search.trim()),
      Math.max(0, searchDebounceMs),
    );

    return () => clearTimeout(timeout);
  }, [isOpen, search, onSearch, searchDebounceMs]);

  const handleListScroll = (event) => {
    if (!onLoadMore || loadingMore || searchLoading || loadMoreLock.current) return;
    const element = event.currentTarget;
    if (element.scrollHeight - element.scrollTop - element.clientHeight > 48) return;
    loadMoreLock.current = true;
    Promise.resolve(onLoadMore()).finally(() => {
      loadMoreLock.current = false;
    });
  };

  const handleOpenChange = (nextOpen) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    setSearch("");
    onOpenChange?.(nextOpen);
  };

  const handleValueChange = (option) => {
    onValueChange?.(option?.value ?? "");
    handleOpenChange(false);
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
      inputValue={isOpen ? search : selected?.inputLabel ?? selected?.label ?? ""}
      onInputValueChange={setSearch}
      itemToStringLabel={(option) => option?.inputLabel ?? option?.label ?? ""}
      itemToStringValue={(option) => String(option?.value ?? "")}
      isItemEqualToValue={(option, current) => option?.value === current?.value}
      filter={onSearch ? () => true : localFilter}
      autoHighlight={autoHighlight}
      disabled={disabled}
    >
      <div ref={rootRef} className="w-full">
        <ComboboxInput
          id={id}
          aria-label={ariaLabel || placeholder}
          placeholder={searchPlaceholder || placeholder}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          showTrigger={!(showClear && clearable && Boolean(selected))}
          showClear={showClear && clearable && Boolean(selected)}
          className={cn("w-full", className)}
        />
      </div>

      <ComboboxContent
        container={portalContainer}
        side="bottom"
        sideOffset={6}
        className={cn("w-[var(--anchor-width)]", contentClassName)}
      >
        {searchLoading ? (
          <div className="flex items-center justify-center gap-2 py-5 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {loadingText}
          </div>
        ) : (
          <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        )}

        <ComboboxList onScroll={handleListScroll}>
          {(option) => (
            <ComboboxItem key={String(option.value)} value={option}>
              {renderOption ? renderOption(option) : (
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
              )}
            </ComboboxItem>
          )}
        </ComboboxList>
        {loadingMore && (
          <div className="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Loading more...
          </div>
        )}
      </ComboboxContent>
    </Combobox>
  );
}
