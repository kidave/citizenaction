"use client";

import Link from "next/link";
import { Mail, MapPin, Phone, Globe } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getGovernanceInitials, formatGovernanceDate, getGovernanceHref } from "@/utils/governance";

function OfficeholderCard({ organization, position }) {
  const positionHref = position.slug
    ? getGovernanceHref({
        type: "position",
        tab: "positions",
        slug: position.slug,
        parent_slug: organization.slug,
        domain: organization.domain,
      })
    : null;
  const appointments = position.appointments || [];

  return (
    <div className="min-w-0 rounded-lg border bg-card p-3">
      {positionHref ? (
        <Link href={positionHref} className="text-sm font-semibold hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {position.name}
        </Link>
      ) : (
        <p className="text-sm font-semibold">{position.name}</p>
      )}
      <div className="mt-3 space-y-3">
        {appointments.length ? appointments.map((appointment) => {
          const person = appointment.person;
          const name = appointment.is_vacant ? "Vacant" : person?.name || "Incumbent not recorded";
          const personHref = person?.slug ? getGovernanceHref({ ...person, type: "person", tab: "people" }) : null;
          const personContent = (
            <>
              <Avatar className="h-8 w-8 shrink-0 rounded-full">
                <AvatarImage src={person?.image_url || undefined} alt="" />
                <AvatarFallback className="text-[10px]">{getGovernanceInitials(name)}</AvatarFallback>
              </Avatar>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{name}</span>
                {appointment.started_at && (
                  <span className="block text-xs text-muted-foreground">
                    Since {formatGovernanceDate(appointment.started_at)}
                  </span>
                )}
              </span>
            </>
          );
          return personHref ? (
            <Link key={appointment.id} href={personHref} className="flex min-w-0 items-center gap-2 rounded-sm hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {personContent}
            </Link>
          ) : (
            <div key={appointment.id} className="flex min-w-0 items-center gap-2">{personContent}</div>
          );
        }) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Avatar className="h-8 w-8 shrink-0 rounded-full">
              <AvatarFallback className="text-[10px]">—</AvatarFallback>
            </Avatar>
            Vacant
          </div>
        )}
      </div>
    </div>
  );
}

export default function GovernanceEntityDetails({
  entity,
  primaryOfficeholders = [],
  geography = null,
  isLoading = false,
}) {
  if (!entity) return null;

  if (isLoading) {
    return (
      <div className="space-y-4 py-4">
        <div className="h-12 animate-pulse rounded-lg bg-muted" />
        <div className="h-24 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }

  const websiteHref = entity.website
    ? (/^https?:\/\//i.test(entity.website) ? entity.website : `https://${entity.website}`)
    : null;

  return (
    <div className="space-y-5 py-4">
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
      </div>

      {primaryOfficeholders.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Principal officeholders</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {primaryOfficeholders.map((position) => (
              <OfficeholderCard key={position.id} organization={entity} position={position} />
            ))}
          </div>
        </section>
      )}

      {entity.description && (
        <section>
          <h3 className="text-sm font-semibold">What they do</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{entity.description}</p>
        </section>
      )}

      {(entity.website || entity.phone || entity.email || entity.address) && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Contact information</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {websiteHref && (
              <a href={websiteHref} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-2 text-sm text-primary hover:underline">
                <Globe className="h-4 w-4 shrink-0" /><span className="truncate">{entity.website}</span>
              </a>
            )}
            {entity.phone && (
              <a href={`tel:${entity.phone}`} className="flex min-w-0 items-center gap-2 text-sm text-primary hover:underline">
                <Phone className="h-4 w-4 shrink-0" /><span className="truncate">{entity.phone}</span>
              </a>
            )}
            {entity.email && (
              <a href={`mailto:${entity.email}`} className="flex min-w-0 items-center gap-2 text-sm text-primary hover:underline">
                <Mail className="h-4 w-4 shrink-0" /><span className="truncate">{entity.email}</span>
              </a>
            )}
            {entity.address && (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(entity.address)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open office address for ${entity.name || "organization"} in Maps`}
                className="flex min-w-0 items-start gap-2 text-sm text-primary hover:underline sm:col-span-2"
              >
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{entity.address}</span>
              </a>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
