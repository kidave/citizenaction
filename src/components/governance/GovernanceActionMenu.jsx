import { useState } from "react";
import {
  ExternalLink,
  Link as LinkIcon,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  MoreHorizontal,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import ConfirmDialog from "@/components/ui/ConfirmDialog";

export function GovernanceActionMenuItems({
  MenuItem,
  MenuSeparator,
  onView,
  onViewTree,
  onEdit,
  onPrimaryAction,
  primaryActionLabel = "Add",
  additionalActions = [],
  onManageRelations,
  onAddParent,
  onAddChild,
  hasParent = false,
  onAddAddress,
  onRemoveAddress,
  onManageLinks,
  onAddGeography,
  onRemoveGeography,
  onDelete,
  editLabel = "Edit Organization",
  entityLabel = "organization",
  hasAddress = false,
  hasLinks = false,
  hasGeography = false,
  stopPropagation = true,
  deferActions = false,
}) {
  const run = (callback, event) => {
    if (stopPropagation) event?.stopPropagation();
    if (deferActions && typeof window !== "undefined") {
      // Let Radix fully dismiss the context menu before opening another modal layer.
      window.setTimeout(() => callback?.(), 0);
      return;
    }
    callback?.();
  };

  return (
    <>
      {onView && (
        <MenuItem onSelect={(event) => run(onView, event)}>
          <ExternalLink className="mr-2 h-4 w-4" />
          {"View " + (entityLabel === "organization" ? "Organization" : entityLabel[0].toUpperCase() + entityLabel.slice(1))}
        </MenuItem>
      )}
      {onViewTree && (
        <MenuItem onSelect={(event) => run(onViewTree, event)}>
          <ExternalLink className="mr-2 h-4 w-4" />
          {"View " + (entityLabel === "organization" ? "Organization" : entityLabel[0].toUpperCase() + entityLabel.slice(1)) + " Tree"}
        </MenuItem>
      )}
      {onEdit && (
        <MenuItem onSelect={(event) => run(onEdit, event)}>
          <Pencil className="mr-2 h-4 w-4" />
          {editLabel}
        </MenuItem>
      )}
      {onPrimaryAction && (
        <MenuItem onSelect={(event) => run(onPrimaryAction, event)}>
          <Plus className="mr-2 h-4 w-4" />
          {primaryActionLabel}
        </MenuItem>
      )}
      {additionalActions.map((action) => (
        <MenuItem key={action.label} onSelect={(event) => run(action.onSelect, event)}>
          <Plus className="mr-2 h-4 w-4" />
          {action.label}
        </MenuItem>
      ))}
      {onManageRelations && (
        <>
          {(onView || onEdit) && <MenuSeparator />}
          <MenuItem onSelect={(event) => run(onManageRelations, event)}>
            <Plus className="mr-2 h-4 w-4" />
            Manage Relations
          </MenuItem>
          {onAddParent && (
            <MenuItem onSelect={(event) => run(onAddParent, event)}>
              <Plus className="mr-2 h-4 w-4" />
              {hasParent ? "Change Parent" : "Add Parent"}
            </MenuItem>
          )}
          {onAddChild && (
            <MenuItem onSelect={(event) => run(onAddChild, event)}>
              <Plus className="mr-2 h-4 w-4" />
              Add Child
            </MenuItem>
          )}
        </>
      )}

      {(onManageLinks || onAddAddress || onRemoveAddress || onAddGeography || onRemoveGeography) && (
        <MenuSeparator />
      )}

      {onManageLinks && (
        <MenuItem onSelect={(event) => run(onManageLinks, event)}>
          <LinkIcon className="mr-2 h-4 w-4" />
          Add/Edit Links
        </MenuItem>
      )}

      {onAddAddress && (
        <MenuItem onSelect={(event) => run(onAddAddress, event)}>
          <MapPin className="mr-2 h-4 w-4" />
          Add/Edit Address
        </MenuItem>
      )}

      {onRemoveAddress && hasAddress && (
        <MenuItem
          className="text-destructive focus:text-destructive"
          onSelect={(event) => run(onRemoveAddress, event)}
        >
          <Trash2 className="mr-2 h-4 w-4" />
          Remove Address
        </MenuItem>
      )}

      {onAddGeography && (
        <MenuItem onSelect={(event) => run(onAddGeography, event)}>
          <MapPin className="mr-2 h-4 w-4" />
          Add/Edit Geography
        </MenuItem>
      )}

      {onRemoveGeography && hasGeography && (
        <MenuItem
          className="text-destructive focus:text-destructive"
          onSelect={(event) => run(onRemoveGeography, event)}
        >
          <Trash2 className="mr-2 h-4 w-4" />
          Remove Geography
        </MenuItem>
      )}

      {onDelete && (
        <>
          <MenuSeparator />
          <MenuItem
            className="text-destructive focus:text-destructive"
            onSelect={(event) => run(onDelete, event)}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Delete
          </MenuItem>
        </>
      )}
    </>
  );
}

export function GovernanceActionDropdown({
  onView,
  onViewTree,
  onEdit,
  onPrimaryAction,
  primaryActionLabel = "Add",
  additionalActions = [],
  onManageRelations,
  onAddParent,
  onAddChild,
  hasParent = false,
  onAddAddress,
  onRemoveAddress,
  onManageLinks,
  onAddGeography,
  onRemoveGeography,
  onDelete,
  editLabel = "Edit Organization",
  hasAddress = false,
  hasLinks = false,
  hasGeography = false,
  className = "",
  entityLabel = "organization",
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  const requestDelete = () => {
    if (onDelete) setConfirmOpen(true);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={className}
            aria-label="More actions"
            onClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="bottom" sideOffset={6} collisionPadding={12} className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          <GovernanceActionMenuItems
            MenuItem={DropdownMenuItem}
            MenuSeparator={DropdownMenuSeparator}
            onView={onView}
            onViewTree={onViewTree}
            onEdit={onEdit}
            editLabel={editLabel}
            onPrimaryAction={onPrimaryAction}
            primaryActionLabel={primaryActionLabel}
            additionalActions={additionalActions}
            onManageRelations={onManageRelations}
            onAddParent={onAddParent}
            onAddChild={onAddChild}
            hasParent={hasParent}
            onAddAddress={onAddAddress}
            onRemoveAddress={onRemoveAddress}
            onManageLinks={onManageLinks}
            onAddGeography={onAddGeography}
            onRemoveGeography={onRemoveGeography}
            hasAddress={hasAddress}
            hasLinks={hasLinks}
            hasGeography={hasGeography}
            onDelete={onDelete ? requestDelete : undefined}
          />
        </DropdownMenuContent>
      </DropdownMenu>

      {onDelete && (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={"Delete this " + entityLabel + "?"}
          description="This action cannot be undone. Related governance history may need to be removed first."
          confirmText="Delete"
          onConfirm={async () => {
            await onDelete?.();
            setConfirmOpen(false);
          }}
        />
      )}
    </>
  );
}

export function GovernanceActionContextMenu({
  children,
  onView,
  onViewTree,
  onEdit,
  onPrimaryAction,
  primaryActionLabel = "Add",
  additionalActions = [],
  onManageRelations,
  onAddParent,
  onAddChild,
  hasParent = false,
  onAddAddress,
  onRemoveAddress,
  onManageLinks,
  onAddGeography,
  onRemoveGeography,
  onDelete,
  editLabel = "Edit Organization",
  hasAddress = false,
  hasLinks = false,
  hasGeography = false,
  entityLabel = "organization",
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={(event) => event.preventDefault()}>
          <GovernanceActionMenuItems
            MenuItem={ContextMenuItem}
            MenuSeparator={ContextMenuSeparator}
            deferActions
            onView={onView}
            onViewTree={onViewTree}
            onEdit={onEdit}
            editLabel={editLabel}
            entityLabel={entityLabel}
            onPrimaryAction={onPrimaryAction}
            primaryActionLabel={primaryActionLabel}
            additionalActions={additionalActions}
            onManageRelations={onManageRelations}
            onAddParent={onAddParent}
            onAddChild={onAddChild}
            hasParent={hasParent}
            onAddAddress={onAddAddress}
            onRemoveAddress={onRemoveAddress}
            onManageLinks={onManageLinks}
            onAddGeography={onAddGeography}
            onRemoveGeography={onRemoveGeography}
            hasAddress={hasAddress}
            hasLinks={hasLinks}
            hasGeography={hasGeography}
            onDelete={
              onDelete
                ? () => setConfirmOpen(true)
                : undefined
            }
          />
        </ContextMenuContent>
      </ContextMenu>

      {onDelete && (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={"Delete this " + entityLabel + "?"}
          description="This action cannot be undone. Related governance history may need to be removed first."
          confirmText="Delete"
          onConfirm={async () => {
            await onDelete?.();
            setConfirmOpen(false);
          }}
        />
      )}
    </>
  );
}
