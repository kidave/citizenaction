import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import Link from "next/link";
import { CalendarDays, ExternalLink, MapPin, Scan } from "lucide-react";
import EmptyState from "@/components/ui/empty-state";
import LoadingState from "@/components/ui/loading-state";
import ErrorState from "@/components/ui/error-state";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const LeafletMap = dynamic(() => import("@/components/geography/LeafletMap"), { ssr: false, loading: () => <div className="flex h-56 items-center justify-center text-sm text-muted-foreground">Loading map…</div> });
import GovernanceAppointmentDeleteButton from "@/components/governance/GovernanceAppointmentDeleteButton";
import { formatGovernanceDate, getGovernanceInitials, getGovernanceHref } from "@/utils/governance";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import GovernanceDirectoryPagination from "@/components/governance/GovernanceDirectoryPagination";
import { supabase } from "@/lib/supabase/client";

export default function GovernancePositionTimeline({ position, organization, terms = [], currentTermId = null, timeline = [], canManage = false, onEdit, onDeleted }) {
  const hasTerms = terms.length > 0;
  const [selectedTermId, setSelectedTermId] = useState(currentTermId || terms[0]?.id || "");
  useEffect(() => {
    if (!terms.length) return;
    setSelectedTermId((current) =>
      current && terms.some((term) => term.id === current)
        ? current
        : currentTermId || terms[0].id
    );
  }, [terms, currentTermId]);
  const selectedTerm = terms.find((term) => term.id === selectedTermId) || null;
  const visibleTimeline = hasTerms
    ? timeline.filter((item) => item.term_id === selectedTermId)
    : timeline;
  const [peoplePage, setPeoplePage] = useState(1);
  const peoplePageSize = 24;
  const peopleQuery = useQuery({
    queryKey: ["position-term-people", position?.id, selectedTermId, peoplePage],
    enabled: hasTerms && Boolean(position?.id) && Boolean(selectedTermId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_position_people_directory", {
        p_position_id: position.id,
        p_search: null,
        p_term_ids: [selectedTermId],
        p_status: "all",
        p_geography_id: null,
        p_gender: null,
        p_marital_status: null,
        p_min_age: null,
        p_max_age: null,
        p_hometown_id: null,
        p_address_search: null,
        p_page: peoplePage,
        p_page_size: peoplePageSize,
      });
      if (error) throw error;
      const rows = data || [];
      const appointmentIds = [...new Set(rows.flatMap((person) => (person.appointments || []).map((appointment) => appointment.appointment_id).filter(Boolean)))];
      if (appointmentIds.length) {
        const { data: appointmentRefs, error: appointmentError } = await supabase
          .from("position_appointment")
          .select("id,political_party_id")
          .in("id", appointmentIds);
        if (appointmentError) throw appointmentError;
        const partyIds = [...new Set((appointmentRefs || []).map((item) => item.political_party_id).filter(Boolean))];
        const partiesResult = partyIds.length
          ? await supabase.from("governance").select("id,name,slug,image_url,domain").in("id", partyIds)
          : { data: [], error: null };
        if (partiesResult.error) throw partiesResult.error;
        const partiesById = new Map((partiesResult.data || []).map((party) => [party.id, party]));
        const partyByAppointment = new Map((appointmentRefs || []).map((item) => [item.id, partiesById.get(item.political_party_id) || null]));
        for (const person of rows) {
          person.appointments = (person.appointments || []).map((appointment) => ({
            ...appointment,
            political_party: partyByAppointment.get(appointment.appointment_id) || null,
          }));
        }
      }
      return { rows, total: Number(rows[0]?.total_count || 0) };
    },
  });
  const visiblePeople = peopleQuery.data?.rows || [];
  const peopleTotal = peopleQuery.data?.total || 0;
  const peoplePageCount = Math.max(1, Math.ceil(peopleTotal / peoplePageSize));
  const organizationLabel = organization?.name || "";
  const organizationHref = getGovernanceHref(organization) || "/governance";
  const boundary = position?.geographies;
  const links = position?.links || [];
  const today = new Date().toISOString().slice(0, 10);
  const currentAppointment = hasTerms
    ? timeline.find((item) => item.term_id === selectedTermId) || null
    : [...timeline]
        .filter((item) => {
          const starts = Boolean(item.started_at) && String(item.started_at).slice(0, 10) <= today;
          const hasNotEnded = !item.ended_at || String(item.ended_at).slice(0, 10) >= today;
          return starts && hasNotEnded;
        })
        .sort((a, b) =>
          Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)) ||
          String(b.started_at || "").localeCompare(String(a.started_at || "")) ||
          String(b.appointment_id || "").localeCompare(String(a.appointment_id || ""))
        )[0] || null;

  const asCoordinate = (min, max, ...values) => {
    for (const value of values) {
      if (value === null || value === undefined || value === "") continue;
      const number = Number(value);
      if (Number.isFinite(number) && number >= min && number <= max) return number;
    }
    return null;
  };
  const positionAddress = position?.address && typeof position.address === "object" ? position.address : {};
  const positionLatitude = asCoordinate(-90, 90, position?.lat, position?.metadata?.office_lat, position?.metadata?.lat, positionAddress?.lat, positionAddress?.latitude);
  const positionLongitude = asCoordinate(-180, 180, position?.lng, position?.metadata?.office_lng, position?.metadata?.lng, positionAddress?.lng, positionAddress?.longitude);
  const organizationLatitude = asCoordinate(-90, 90, organization?.lat, organization?.metadata?.office_lat, organization?.metadata?.lat);
  const organizationLongitude = asCoordinate(-180, 180, organization?.lng, organization?.metadata?.office_lng, organization?.metadata?.lng);
  const hasPositionCoordinates = positionLatitude !== null && positionLongitude !== null;
  const hasOrganizationCoordinates = organizationLatitude !== null && organizationLongitude !== null;
  const latitude = hasPositionCoordinates ? positionLatitude : organizationLatitude;
  const longitude = hasPositionCoordinates ? positionLongitude : organizationLongitude;
  const hasCoordinates = hasPositionCoordinates || hasOrganizationCoordinates;
  const markerLabel = currentAppointment?.person_name && !currentAppointment?.is_vacant
    ? `${currentAppointment.person_name} — ${position?.name || "Current officeholder"}`
    : currentAppointment?.is_vacant
      ? `${position?.name || "Position"} — Vacant`
      : position?.name || "Position";
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <div className="flex items-center gap-3">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href={organizationHref} aria-label={organizationLabel || "Organization"} className="shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Avatar className="h-10 w-10 rounded-lg">
                    <AvatarImage src={organization?.image_url || undefined} alt={organizationLabel} />
                    <AvatarFallback className="rounded-lg text-xs">{getGovernanceInitials(organizationLabel)}</AvatarFallback>
                  </Avatar>
                </Link>
              </TooltipTrigger>
              <TooltipContent>{organizationLabel || "Organization"}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <div className="min-w-0"><h1 className="text-2xl font-semibold tracking-tight">{position?.name || "Position"}{position?.department ? ` · ${position.department}` : ""}</h1></div>
        </div>
        {(boundary?.geom || position?.address || hasCoordinates) && (
          <div className="mt-4 overflow-hidden rounded-xl border">
            <div className="h-56 w-full sm:h-64">
              <LeafletMap
                lat={latitude ?? 19.076}
                lng={longitude ?? 72.8777}
                showMarker={hasCoordinates}
                zoom={boundary?.geom ? 10 : 14}
                boundary={boundary?.geom || null}
                markers={[]}
                citizenMarker={{ image_url: currentAppointment && !currentAppointment.is_vacant ? currentAppointment.person_image_url || organization?.image_url || null : organization?.image_url || null, label: markerLabel }}
              />
            </div>
            {(boundary || position?.address) && (
              <div className="flex flex-wrap gap-x-4 gap-y-2 border-t px-3 py-2 text-xs text-muted-foreground">
                {boundary && <span className="inline-flex items-center gap-1.5"><Scan className="h-3.5 w-3.5 shrink-0" /><span>Boundary: {boundary.official_name || boundary.name}</span></span>}
                {position?.address && <span className="inline-flex items-center gap-1.5" title={position.address}><MapPin className="h-3.5 w-3.5 shrink-0" /><span className="line-clamp-2">{position.address}</span></span>}
              </div>
            )}
          </div>
        )}
        {links.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{links.map((link) => <a key={link.id} href={link.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-muted"><ExternalLink className="h-3.5 w-3.5" /><span className="max-w-[220px] truncate">{link.title || link.url}</span></a>)}</div>}

        {(position?.metadata?.qualifications || position?.metadata?.responsibilities || position?.description) && (
          <div className="mt-4 space-y-4 border-t pt-4">
            {position.description && <div><p className="text-xs font-medium text-muted-foreground">Description</p><p className="mt-1 text-sm leading-6">{position.description}</p></div>}
            {position.metadata?.qualifications && <div><p className="text-xs font-medium text-muted-foreground">Qualifications required</p><p className="mt-1 whitespace-pre-line text-sm leading-6">{position.metadata.qualifications}</p></div>}
            {position.metadata?.responsibilities && <div><p className="text-xs font-medium text-muted-foreground">Roles and responsibilities</p><p className="mt-1 whitespace-pre-line text-sm leading-6">{position.metadata.responsibilities}</p></div>}
          </div>
        )}
      </div>

      {hasTerms ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div><h2 className="text-sm font-semibold">Members</h2>{selectedTerm && (selectedTerm.started_at || selectedTerm.ended_at) && <p className="mt-1 text-xs text-muted-foreground">{selectedTerm.started_at ? formatGovernanceDate(selectedTerm.started_at) : "Start date unknown"}{selectedTerm.ended_at ? ` – ${formatGovernanceDate(selectedTerm.ended_at)}` : " – Ongoing"}</p>}</div>
            </div>
            <Select value={selectedTermId} onValueChange={(value) => { setSelectedTermId(value); setPeoplePage(1); }}>
              <SelectTrigger className="w-full max-w-xs">
                <SelectValue placeholder="Select term" />
              </SelectTrigger>
              <SelectContent>
                {terms.map((term) => <SelectItem key={term.id} value={term.id}>{term.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {peopleQuery.isLoading ? (
            <LoadingState label="Loading members" />
          ) : peopleQuery.error ? (
            <ErrorState title="Unable to load members" description={peopleQuery.error.message || "The members for this term could not be loaded."} />
          ) : visiblePeople.length ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {visiblePeople.map((person) => {
                  const termAppointments = (person.appointments || []).filter((appointment) => appointment.term_id === selectedTermId);
                  return (
                    <Card key={person.person_id} className="min-w-0">
                      <CardContent className="flex min-w-0 gap-3 p-4">
                        {person.person_slug ? (
                          <Link href={`/person/${person.person_slug}`} aria-label={person.person_name} className="shrink-0">
                            <Avatar className="h-12 w-12 rounded-lg">
                              <AvatarImage src={person.person_image_url || undefined} alt={person.person_name || ""} />
                              <AvatarFallback className="rounded-lg">{getGovernanceInitials(person.person_name || "Person")}</AvatarFallback>
                            </Avatar>
                          </Link>
                        ) : (
                          <Avatar className="h-12 w-12 shrink-0 rounded-lg">
                            <AvatarImage src={person.person_image_url || undefined} alt={person.person_name || ""} />
                            <AvatarFallback className="rounded-lg">{getGovernanceInitials(person.person_name || "Person")}</AvatarFallback>
                          </Avatar>
                        )}
                        <div className="min-w-0 flex-1">
                          {person.person_slug ? (
                            <Link href={`/person/${person.person_slug}`} className="block truncate text-sm font-semibold hover:underline">{person.person_name}</Link>
                          ) : (
                            <p className="truncate text-sm font-semibold">{person.person_name}</p>
                          )}
                          {termAppointments.map((appointment) => (
                            <div key={appointment.appointment_id} className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2">
                              {organization?.display_appointment_boundary && appointment.geography_name && <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3 w-3 shrink-0" /><span className="truncate">{appointment.geography_name}</span></span>}
                              {organization?.display_appointment_political_party && appointment.political_party && (
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Link href={getGovernanceHref(appointment.political_party) || "/governance"} aria-label={appointment.political_party.name} className="ml-auto shrink-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                        <Avatar className="h-7 w-7 rounded-md border">
                                          <AvatarImage src={appointment.political_party.image_url || undefined} alt={appointment.political_party.name} />
                                          <AvatarFallback className="rounded-md text-[9px]">{getGovernanceInitials(appointment.political_party.name)}</AvatarFallback>
                                        </Avatar>
                                      </Link>
                                    </TooltipTrigger>
                                    <TooltipContent>{appointment.political_party.name}</TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              )}
                              {canManage && <GovernanceAppointmentDeleteButton
                                appointmentId={appointment.appointment_id}
                                personName={person.person_name}
                                positionName={position?.name}
                                onEdit={() => onEdit?.({ ...appointment, appointment_id: appointment.appointment_id, person_id: person.person_id, person_name: person.person_name, position_id: position?.id })}
                                onDeleted={onDeleted}
                              />}
                            </div>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
              <GovernanceDirectoryPagination
                page={peoplePage}
                pageCount={peoplePageCount}
                total={peopleTotal}
                pageSize={peoplePageSize}
                onPageChange={setPeoplePage}
              />

            </>
          ) : (
            <EmptyState className="min-h-0 rounded-xl border border-dashed p-10" title="No members recorded for this term" />
          )}
        </section>
      ) : !visibleTimeline.length ? (
        <EmptyState className="min-h-0 rounded-xl border border-dashed p-10" title="No occupant history recorded" />
      ) : (
        <div className="relative space-y-4 before:absolute before:bottom-4 before:left-5 before:top-4 before:w-px before:bg-border sm:before:left-6">
          {visibleTimeline.map((item) => {
            const personName = item.is_vacant ? "Vacant" : item.person_name || "Unknown";
            return (
              <div key={item.appointment_id} className="relative pl-10 sm:pl-14">
                <div className="absolute left-0 top-3 flex h-10 w-10 items-center justify-center rounded-full border bg-background sm:h-12 sm:w-12">
                  {item.person_slug && !item.is_vacant ? (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Link href={`/person/${item.person_slug}`} aria-label={personName} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <Avatar className="h-8 w-8 rounded-full sm:h-9 sm:w-9">
                              <AvatarImage src={item.person_image_url || undefined} alt={personName} />
                              <AvatarFallback>{getGovernanceInitials(personName)}</AvatarFallback>
                            </Avatar>
                          </Link>
                        </TooltipTrigger>
                        <TooltipContent>{personName}</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  ) : (
                    <Avatar className="h-8 w-8 rounded-full sm:h-9 sm:w-9">
                      <AvatarImage src={item.person_image_url || undefined} alt={personName} />
                      <AvatarFallback>{getGovernanceInitials(personName)}</AvatarFallback>
                    </Avatar>
                  )}
                </div>
                <Card>
                  <CardContent className="p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2"><p className="min-w-0 text-sm font-semibold">{personName}</p></div>
                      <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                        <CalendarDays className="h-3.5 w-3.5" />
                        <span>{`${formatGovernanceDate(item.started_at)}${item.ended_at ? ` – ${formatGovernanceDate(item.ended_at)}` : " – Present"}`}</span>
                        {canManage && (
                          <GovernanceAppointmentDeleteButton
                            appointmentId={item.appointment_id}
                            personName={item.is_vacant ? null : personName}
                            positionName={position?.name}
                            onEdit={() => onEdit?.(item)}
                            onDeleted={onDeleted}
                          />
                        )}
                      </div>
                    </div>
                    {item.notes && <p className="mt-3 text-sm leading-6 text-muted-foreground">{item.notes}</p>}
                  </CardContent>
                </Card>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
