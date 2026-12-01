"use client";

import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { GovernanceActionDropdown } from "@/components/governance/GovernanceActionMenu";
import { getGovernanceInitials, getGovernanceHref } from "@/utils/governance";

export default function GovernanceEntityHeader({
  entity, draft, editing, canEdit = false, childEntities = [],
  onView, onViewTree, onEdit, onPrimaryAction, primaryActionLabel = "Add", onManageRelations, onAddParent, onAddChild, onAddAddress, onRemoveAddress, onManageLinks,
  onAddGeography, onRemoveGeography, hasAddress = false, hasLinks = false,
  hasGeography = false, onDelete, onChange,
}) {
  if (!entity) return null;
  const name = editing ? draft?.name || "" : entity.name || "";
  const imageUrl = editing ? draft?.image_url : entity.image_url;

  return (
    <div className="flex items-start gap-3 pr-8">
      {editing ? (
        <>
          <Avatar className="h-12 w-12 shrink-0 rounded-xl">
            <AvatarImage src={imageUrl || undefined} alt="" />
            <AvatarFallback className="rounded-xl">{getGovernanceInitials(name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <Input autoFocus value={draft?.name || ""} onChange={(event) => onChange?.("name", event.target.value)} className="text-lg font-semibold" />
          </div>
        </>
      ) : (
        <Link
          href={getGovernanceHref(entity) || "#"}
          aria-label={`Open ${name} organization page`}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          onClick={(event) => { if (!getGovernanceHref(entity)) event.preventDefault(); }}
        >
          <Avatar className="h-12 w-12 shrink-0 rounded-xl">
            <AvatarImage src={imageUrl || undefined} alt="" />
            <AvatarFallback className="rounded-xl">{getGovernanceInitials(name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-xl font-semibold">{name}</h2>
            {entity.short_name && <p className="mt-0.5 truncate text-sm text-muted-foreground">{entity.short_name}</p>}
          </div>
        </Link>
      )}
      {canEdit && !editing && (
        <GovernanceActionDropdown
          onView={onView}
          onViewTree={onViewTree}
          onEdit={onEdit}
          onPrimaryAction={onPrimaryAction}
          primaryActionLabel={primaryActionLabel}
          onManageRelations={onManageRelations}
          onAddParent={onAddParent}
          onAddChild={onAddChild}
          onAddAddress={onAddAddress}
          onRemoveAddress={onRemoveAddress}
          onManageLinks={onManageLinks}
          onAddGeography={onAddGeography}
          onRemoveGeography={onRemoveGeography}
          hasAddress={hasAddress}
          hasLinks={hasLinks}
          hasGeography={hasGeography}
          onDelete={onDelete}
          className="h-8 w-8"
        />
      )}
    </div>
  );
}
