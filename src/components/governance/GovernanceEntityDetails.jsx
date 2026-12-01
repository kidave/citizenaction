"use client";

import Link from "next/link";
import { MapPin } from "lucide-react";

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";


import {
  getGovernanceInitials,
  formatGovernanceDate,
  getGovernanceHref,
} from "@/utils/governance";

function RelationItem({ entity }) {
  if (!entity) return null;
  const href = getGovernanceHref(entity);
  const content = (
    <>
      <Avatar className="h-8 w-8 shrink-0 rounded-full">
        <AvatarImage src={entity.image_url || undefined} alt="" />
        <AvatarFallback className="text-[10px]">
          {getGovernanceInitials(entity.name)}
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 truncate text-sm font-medium">{entity.name}</span>
    </>
  );

  return href ? (
    <Link href={href} className="flex min-w-0 items-center gap-2 rounded-sm text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
      {content}
    </Link>
  ) : (
    <div className="flex min-w-0 items-center gap-2 text-left">{content}</div>
  );
}

function Leader({ leader, domain }) {
  if (!leader) return null;

  const name = leader.is_vacant
    ? "Vacant"
    : leader?.person?.name || leader?.person_name || null;
  if (!name) return null;

  const role = leader?.role?.name || leader?.position_name || "Role";
  const person = leader?.person || (leader?.person_id ? {
    id: leader.person_id,
    name,
    slug: leader.person_slug,
    image_url: leader.person_avatar_url,
  } : null);
  const href = !leader.is_vacant && person
    ? getGovernanceHref({ ...person, type: "person", tab: "people", domain })
    : null;
  const content = (
    <>
      <Avatar className="h-9 w-9 shrink-0 rounded-full">
        <AvatarImage src={person?.image_url || leader?.person_avatar_url || undefined} alt="" />
        <AvatarFallback className="text-[10px]">
          {getGovernanceInitials(name)}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 leading-tight">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="truncate text-xs text-muted-foreground">{role}</p>
      </div>
    </>
  );

  return href ? (
    <Link href={href} className="flex min-w-0 items-center gap-2 rounded-sm text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
      {content}
    </Link>
  ) : (
    <div className="flex min-w-0 items-center gap-2">{content}</div>
  );
}

function InfoLabel({ children }) {
  return (
    <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
      {children}
    </p>
  );
}

export default function GovernanceEntityDetails({
  entity,
  parent,
  leader,
  geography = null,
  isLoading = false,
  canEdit = false,
  onSelect,
}) {
  if (!entity) return null;

  if (isLoading) {
    return (
      <div className="space-y-4 py-4">
        <div className="h-12 animate-pulse rounded-lg bg-muted" />
        <div className="h-12 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }

  return (
    <div className="space-y-4 py-4">
      <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium" title={geography?.name}>
            {geography?.name || "India"}
          </span>
        </div>

        {entity.valid_from && (
          <p className="truncate text-sm sm:text-right">
            <span className="font-medium">Established</span>
            <span className="text-muted-foreground">
              {` · ${formatGovernanceDate(entity.valid_from)}`}
              {entity.valid_to && ` · until ${formatGovernanceDate(entity.valid_to)}`}
            </span>
          </p>
        )}

        {leader && (
          <div className="min-w-0">
            
            <div className="mt-1">
              <Leader leader={leader} domain={entity.domain} />
            </div>
          </div>
        )}

        {parent && (
          <div className="min-w-0">
            <InfoLabel>Parent organization</InfoLabel>
            <div className="mt-1">
              <RelationItem entity={parent} />
            </div>
          </div>
        )}
      </div>

      {entity.description && (
        <div>
          <h3 className="text-sm font-semibold">What they do</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
            {entity.description}
          </p>
        </div>
      )}

      {entity.email && (<div><h3 className="text-sm font-semibold">Email</h3><a className="mt-1 block truncate text-sm text-primary hover:underline" href={"mailto:" + entity.email}>{entity.email}</a></div>)}

      {entity.phone && (<div><h3 className="text-sm font-semibold">Phone</h3><a className="mt-1 block truncate text-sm text-primary hover:underline" href={"tel:" + entity.phone}>{entity.phone}</a></div>)}

      {entity.address && (<div><h3 className="text-sm font-semibold">Office address</h3><p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{entity.address}</p></div>)}

      {entity.website && (
        <div>
          <h3 className="text-sm font-semibold">Official website</h3>
          <a
            className="mt-1 block truncate text-sm text-primary hover:underline"
            href={entity.website}
            target="_blank"
            rel="noreferrer"
          >
            {entity.website}
          </a>
        </div>
      )}

    </div>
  );
}
