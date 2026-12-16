import { useEffect, useState } from "react";
import { BriefcaseBusiness, CalendarDays, Heart, UserRound, MapPin, Phone, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { useRouter } from "next/router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { GovernanceActionDropdown } from "@/components/governance/GovernanceActionMenu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent } from "@/components/ui/card";
import GovernanceAppointmentDeleteButton from "@/components/governance/GovernanceAppointmentDeleteButton";
import GovernancePersonSheet from "@/components/governance/GovernancePersonSheet";
import GovernancePersonReferences from "@/components/governance/GovernancePersonReferences";
import LoadingState from "@/components/ui/loading-state";
import ErrorState from "@/components/ui/error-state";
import EmptyState from "@/components/ui/empty-state";
import GovernanceAppointmentDialog from "@/components/governance/GovernanceAppointmentDialog";
import GovernancePageHeader from "@/components/governance/GovernancePageHeader";
import GovernanceResourceDialogs from "@/components/governance/GovernanceResourceDialogs";
import { useMyProfile } from "@/hooks/user/useMyProfile";
import { useGovernanceCrud } from "@/hooks/governance/useGovernanceCrud";
import { supabase } from "@/lib/supabase/client";
import { formatGovernanceDate, getGovernanceInitials, getGovernanceHref } from "@/utils/governance";

function getValue(value) {
  if (Array.isArray(value)) return value[0] || null;
  return typeof value === "string" ? value : null;
}

export default function GovernancePersonPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const personSlug = getValue(router.query.personSlug);
  const { data: profile } = useMyProfile();
  const canManage = profile?.role === "admin";
  const { deletePerson } = useGovernanceCrud();
  const [appointmentOpen, setAppointmentOpen] = useState(false);
  const [educationOpen, setEducationOpen] = useState(false);
  const [serviceOpen, setServiceOpen] = useState(false);
  const [appointmentRecord, setAppointmentRecord] = useState(null);
  const [editOpen, setEditOpen] = useState(false);
  const [addressOpen, setAddressOpen] = useState(false);

  const query = useQuery({
    queryKey: ["governance", "person", personSlug],
    enabled: router.isReady && !!personSlug,
    queryFn: async () => {
      const personResult = await supabase.rpc("get_person_by_slug", { p_slug: personSlug });
      if (personResult.error) throw personResult.error;

      const person = personResult.data?.[0] || null;
      if (!person) return null;

      const careerResult = await supabase.rpc("get_person_career", { p_person_id: person.id });
      if (careerResult.error) throw careerResult.error;

      const career = careerResult.data || [];
      const appointmentIds = [...new Set(career.map((item) => item.appointment_id).filter(Boolean))];
      const appointmentTermsResult = appointmentIds.length
        ? await supabase.from("position_appointment").select("id,term_id").in("id", appointmentIds)
        : { data: [], error: null };
      if (appointmentTermsResult.error) throw appointmentTermsResult.error;
      const appointmentTermIds = [...new Set((appointmentTermsResult.data || []).map((item) => item.term_id).filter(Boolean))];
      const termsResult = appointmentTermIds.length
        ? await supabase.from("governance_term").select("id,name").in("id", appointmentTermIds)
        : { data: [], error: null };
      if (termsResult.error) throw termsResult.error;
      const termIdsByAppointmentId = new Map((appointmentTermsResult.data || []).map((item) => [item.id, item.term_id]));
      const termsById = new Map((termsResult.data || []).map((item) => [item.id, item]));
      const organizationIds = [...new Set(career.map((item) => item.organization_id).filter(Boolean))];
      const positionIds = [...new Set(career.map((item) => item.position_id).filter(Boolean))];
      const [organizationResult, positionResult] = await Promise.all([
        organizationIds.length
          ? supabase.from("governance").select("id,image_url,slug,domain").in("id", organizationIds)
          : Promise.resolve({ data: [], error: null }),
        positionIds.length
          ? supabase.from("position").select("id,slug,department,appointing_organization_id").in("id", positionIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (organizationResult.error) throw organizationResult.error;
      if (positionResult.error) throw positionResult.error;
      const organizationsById = new Map((organizationResult.data || []).map((organization) => [organization.id, organization]));
      const positionsById = new Map((positionResult.data || []).map((position) => [position.id, position]));
      const enrichedCareer = career.map((item) => {
          const organization = organizationsById.get(item.organization_id);
          const position = positionsById.get(item.position_id);
          return {
            ...item,
            term_id: termIdsByAppointmentId.get(item.appointment_id) || null,
            term_name: termsById.get(termIdsByAppointmentId.get(item.appointment_id))?.name || null,
            organization_image_url: organization?.image_url || null,
            organization_slug: organization?.slug || null,
            position_slug: position?.slug || null,
            position_department: position?.department || null,
            position_organization_slug: organizationsById.get(position?.appointing_organization_id)?.slug || organization?.slug || null,
            organization_domain: organization?.domain || null,
            position_organization_domain: organizationsById.get(position?.appointing_organization_id)?.domain || organization?.domain || null,
          };
        });
      const today = new Date().toISOString().slice(0, 10);
      const preferred = [...enrichedCareer].sort((a, b) => {
        const aCurrent = (Boolean(a.started_at) && String(a.started_at).slice(0, 10) <= today)
          && (!a.ended_at || String(a.ended_at).slice(0, 10) >= today);
        const bCurrent = (Boolean(b.started_at) && String(b.started_at).slice(0, 10) <= today)
          && (!b.ended_at || String(b.ended_at).slice(0, 10) >= today);
        return Number(bCurrent) - Number(aCurrent)
          || String(b.started_at || "").localeCompare(String(a.started_at || ""))
          || String(b.appointment_id || "").localeCompare(String(a.appointment_id || ""));
      })[0];
      return { person, career: enrichedCareer, domain: preferred?.organization_domain || preferred?.position_organization_domain || null };
    },
  });

  const directoryHref = "/person";
  useEffect(() => {
    if (!router.isReady || !personSlug || !query.data) return;
    const target = `/person/${personSlug}`;
    if (router.asPath.split("?")[0] !== target) router.replace(target);
  }, [router, personSlug, query.data]);

  if (query.isLoading) {
    return <div className="flex min-h-dvh w-full flex-col"><GovernancePageHeader items={[{ label: "Governance", href: directoryHref }, { label: "Loading..." }]} backHref={directoryHref} /><main className="flex flex-1"><LoadingState className="w-full" label="Loading person" /></main></div>;
  }

  if (query.error || !query.data) {
    return <div className="flex min-h-dvh w-full flex-col"><GovernancePageHeader items={[{ label: "Governance", href: directoryHref }, { label: "Not found" }]} backHref={directoryHref} /><main className="flex flex-1"><ErrorState className="w-full" title="Person not found" /></main></div>;
  }

  const { person, career } = query.data;
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["governance", "person", personSlug] }, { throwOnError: true }),
      queryClient.invalidateQueries({ queryKey: ["governance-directory"] }, { throwOnError: true }),
    ]);
  };

  return (
    <div className="flex min-h-dvh w-full flex-col">
      <GovernancePageHeader
        items={[{ label: "Governance", href: directoryHref }, { label: "People", href: directoryHref }, { label: person.name }]}
        backHref={directoryHref}
        actions={
          canManage ? (
            <GovernanceActionDropdown
              onEdit={() => setEditOpen(true)}
              editLabel="Edit Person"
              entityLabel="person"
              onDelete={async () => {
                try {
                  await deletePerson(person.id);
                  toast.success("Person deleted");
                  await router.push(directoryHref);
                } catch (error) {
                  const message = error?.message || "Unable to delete person";
                  toast.error(
                    message.includes("appointment history")
                      ? "This person has appointment history. Remove their appointments first, then delete the person."
                      : message,
                  );
                }
              }}
              onPrimaryAction={() => { setAppointmentRecord(null); setAppointmentOpen(true); }}
              primaryActionLabel="Add Experience"
              additionalActions={[{ label: "Add Education", onSelect: () => setEducationOpen(true) }, { label: "Add Service", onSelect: () => setServiceOpen(true) }]}
              onAddAddress={() => setAddressOpen(true)}
              onRemoveAddress={person.address ? async () => { const { error } = await supabase.from("person").update({ address: null }).eq("id", person.id); if (error) { const { toast } = await import("sonner"); toast.error(error.message); return; } await refresh(); } : undefined}
              hasAddress={Boolean(person.address)}
              className="h-8 w-8"
            />
          ) : null
        }
      />
      <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl space-y-6">
          <div className="flex items-start gap-4">
            <Avatar className="h-24 w-24 shrink-0 rounded-xl sm:h-28 sm:w-28">
              <AvatarImage src={person.image_url || undefined} alt={person.name} />
              <AvatarFallback className="rounded-xl text-2xl">{getGovernanceInitials(person.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1 pt-1">
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{person.name}</h1>
            </div>
          </div>

          {(person.birth_date || person.gender || person.marital_status || person.social_category || person.hometown || person.phone || person.email || person.address) && (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 rounded-lg border p-4 sm:grid-cols-2">
              {person.birth_date && <div className="min-w-0"><dt className="flex items-center gap-2 text-xs text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" />Date of birth</dt><dd className="mt-1 text-sm">{formatGovernanceDate(person.birth_date)}</dd></div>}
              {person.gender && <div className="min-w-0"><dt className="flex items-center gap-2 text-xs text-muted-foreground"><UserRound className="h-3.5 w-3.5" />Gender</dt><dd className="mt-1 text-sm capitalize">{person.gender.replaceAll("_", " ")}</dd></div>}
              {person.marital_status && <div className="min-w-0"><dt className="flex items-center gap-2 text-xs text-muted-foreground"><Heart className="h-3.5 w-3.5" />Marital status</dt><dd className="mt-1 text-sm capitalize">{person.marital_status.replaceAll("_", " ")}</dd></div>}
              {person.social_category && <div className="min-w-0"><dt className="text-xs text-muted-foreground">Social category</dt><dd className="mt-1 text-sm uppercase">{person.social_category}</dd></div>}
              {person.hometown && <div className="min-w-0"><dt className="flex items-center gap-2 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5" />Hometown</dt><dd className="mt-1 text-sm">{person.hometown}</dd></div>}
              {person.phone && <div className="min-w-0"><dt className="flex items-center gap-2 text-xs text-muted-foreground"><Phone className="h-3.5 w-3.5" />Phone</dt><dd className="mt-1 break-all text-sm"><a className="hover:underline" href={`tel:${person.phone}`}>{person.phone}</a></dd></div>}
              {person.email && <div className="min-w-0"><dt className="flex items-center gap-2 text-xs text-muted-foreground"><Mail className="h-3.5 w-3.5" />Email</dt><dd className="mt-1 break-all text-sm"><a className="hover:underline" href={`mailto:${person.email}`}>{person.email}</a></dd></div>}
              {person.address && <div className="min-w-0 sm:col-span-2"><dt className="text-xs text-muted-foreground">Address</dt><dd className="mt-1 whitespace-pre-wrap text-sm">{person.address}</dd></div>}
            </dl>
          )}

          <GovernancePersonReferences personId={person.id} canManage={canManage} onSaved={refresh} educationOpen={educationOpen} onEducationOpenChange={setEducationOpen} serviceOpen={serviceOpen} onServiceOpenChange={setServiceOpen} />

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">Career</h2>
                <p className="mt-1 text-xs text-muted-foreground">Positions and organizations associated with this person.</p>
              </div>
              {canManage && <Button type="button" size="sm" variant="outline" onClick={() => { setAppointmentRecord(null); setAppointmentOpen(true); }} aria-label="Add Experience"><BriefcaseBusiness className="mr-1 h-3.5 w-3.5 sm:mr-1.5" /><span className="hidden sm:inline">Add Experience</span></Button>}
            </div>

            {career.length ? career.map((item) => (
              <Card key={item.appointment_id}>
                <CardContent className="p-4">
                  <div className="flex items-stretch gap-4 sm:gap-5">
                    <div className="flex w-16 shrink-0 items-center sm:w-20">
                      {item.organization_image_url ? (
                        <Link href={getGovernanceHref({ slug: item.organization_slug, domain: item.organization_domain, organization_domain: item.organization_domain }) || "/governance"} aria-label={item.organization_name || "Organization"} className="flex min-h-20 w-full items-center justify-center rounded-md">
                          <Avatar className="h-20 w-16 rounded-md sm:h-24 sm:w-20">
                            <AvatarImage src={item.organization_image_url} alt={item.organization_name || ""} className="object-contain" />
                            <AvatarFallback className="rounded-md text-xs">{getGovernanceInitials(item.organization_name)}</AvatarFallback>
                          </Avatar>
                        </Link>
                      ) : (
                        <div className="flex min-h-20 w-full items-center justify-center rounded-md bg-muted text-sm font-semibold text-muted-foreground">{getGovernanceInitials(item.organization_name)}</div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 py-0.5">
                      <div className="text-sm font-semibold">{item.position_slug && item.position_organization_slug ? <Link href={getGovernanceHref({ type: "position", slug: item.position_slug, parent_slug: item.position_organization_slug, domain: item.position_organization_domain, organization_domain: item.position_organization_domain })} className="hover:underline">{item.position_name}</Link> : item.position_name}{item.position_department ? <span> · {item.position_department}</span> : null}</div>
                      <div className="mt-1 text-sm text-muted-foreground">
                        {item.organization_slug ? <Link href={getGovernanceHref({ slug: item.organization_slug, domain: item.organization_domain, organization_domain: item.organization_domain }) || "/governance"} className="hover:underline">{item.organization_name}</Link> : item.organization_name}
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">{item.term_id ? item.term_name || "Term" : item.started_at || item.ended_at ? `${formatGovernanceDate(item.started_at) || "Start unknown"}${item.ended_at ? ` – ${formatGovernanceDate(item.ended_at)}` : " – Present"}` : "Dates not recorded"}</div>
                    </div>
                    {canManage && (
                      <GovernanceAppointmentDeleteButton
                        appointmentId={item.appointment_id}
                        personName={person.name}
                        positionName={item.position_name}
                        onEdit={() => { setAppointmentRecord({ ...item, person_name: person.name, person_avatar_url: person.image_url }); setAppointmentOpen(true); }}
                        onDeleted={refresh}
                      />
                    )}
                  </div>
                </CardContent>
              </Card>
            )) : <EmptyState className="min-h-0 py-8" title="No appointments recorded" />}
          </section>
        </div>
      </main>

      {canManage && (
        <GovernancePersonSheet
          open={editOpen}
          onOpenChange={setEditOpen}
          record={person}
          onSaved={refresh}
        />
      )}

      {canManage && (
        <GovernanceAppointmentDialog
          open={appointmentOpen}
          onOpenChange={setAppointmentOpen}
          mode="person"
          personId={person.id}
          record={appointmentRecord}
          onSaved={refresh}
        />
      )}
    </div>
  );
}
