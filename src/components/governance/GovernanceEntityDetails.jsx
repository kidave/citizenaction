"use client";

import Link from "next/link";
import { Mail, MapPin, Phone, Globe } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getGovernanceInitials, formatGovernanceDate, getGovernanceHref } from "@/utils/governance";

function OfficeholderTable({ organization, positions }) {
  const rows = positions.flatMap((position) => {
    const appointments = position.appointments?.length ? position.appointments : [null];
    return appointments.map((appointment) => ({ position, appointment }));
  });

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[440px] text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2.5 font-medium">Person</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Position</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Since</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(({ position, appointment }, index) => {
            const person = appointment?.person;
            const name = appointment?.is_vacant ? "Vacant" : person?.name || "Vacant";
            const personHref = person?.slug
              ? getGovernanceHref({ ...person, type: "person", tab: "people" })
              : null;
            const positionHref = position.slug
              ? getGovernanceHref({
                  type: "position",
                  tab: "positions",
                  slug: position.slug,
                  parent_slug: organization.slug,
                  domain: organization.domain,
                })
              : null;

            return (
              <tr key={appointment?.id || `${position.id}-vacant-${index}`}>
                <td className="px-3 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <Avatar className="h-8 w-8 shrink-0">
                      <AvatarImage src={person?.image_url || undefined} alt="" />
                      <AvatarFallback className="text-[10px]">{getGovernanceInitials(name)}</AvatarFallback>
                    </Avatar>
                    {personHref ? (
                      <Link href={personHref} className="min-w-0 truncate font-medium hover:text-primary hover:underline">{name}</Link>
                    ) : (
                      <span className="min-w-0 truncate text-muted-foreground">{name}</span>
                    )}
                  </div>
                </td>
                <td className="px-3 py-3">
                  {positionHref ? (
                    <Link href={positionHref} className="font-medium hover:text-primary hover:underline">{position.name}</Link>
                  ) : position.name}
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">
                  {appointment?.started_at ? formatGovernanceDate(appointment.started_at) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ContactLink({ href, icon: Icon, children, external = false }) {
  return (
    <a
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      className="flex min-w-0 items-center gap-2 text-sm text-primary hover:underline"
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{children}</span>
    </a>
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
  const hasPhoneAndEmail = Boolean(entity.phone && entity.email);
  const secondaryContacts = [
    entity.phone && !hasPhoneAndEmail ? { key: "phone", href: `tel:${entity.phone}`, icon: Phone, label: entity.phone } : null,
    entity.email && !hasPhoneAndEmail ? { key: "email", href: `mailto:${entity.email}`, icon: Mail, label: entity.email } : null,
    websiteHref && !hasPhoneAndEmail ? { key: "website", href: websiteHref, icon: Globe, label: entity.website, external: true } : null,
  ].filter(Boolean);

  return (
    <div className="space-y-5 py-4">
      <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium" title={geography?.name}>{geography?.name || "India"}</span>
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
          <OfficeholderTable organization={entity} positions={primaryOfficeholders} />
        </section>
      )}

      {entity.description && (
        <section>
          <h3 className="text-sm font-semibold">What they do</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{entity.description}</p>
        </section>
      )}

      {(entity.phone || entity.email || websiteHref || entity.address) && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Contact information</h3>
          <div className="space-y-3">
            {hasPhoneAndEmail ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <ContactLink href={`tel:${entity.phone}`} icon={Phone}>{entity.phone}</ContactLink>
                  <ContactLink href={`mailto:${entity.email}`} icon={Mail}>{entity.email}</ContactLink>
                </div>
                {websiteHref && (
                  <ContactLink href={websiteHref} icon={Globe} external>{entity.website}</ContactLink>
                )}
              </>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {secondaryContacts.map((item) => (
                  <ContactLink key={item.key} href={item.href} icon={item.icon} external={item.external}>{item.label}</ContactLink>
                ))}
              </div>
            )}
            {entity.address && (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(entity.address)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open office address for ${entity.name || "organization"} in Maps`}
                className="flex min-w-0 items-start gap-2 text-sm text-primary hover:underline"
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
