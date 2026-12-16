"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { toast } from "sonner";
import { completeGovernanceSave } from "@/utils/governanceSave";

import GovernanceContextSheetHeader from "@/components/governance/GovernanceContextSheetHeader";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import SearchableCombobox from "@/components/ui/SearchableCombobox";
import { supabase } from "@/lib/supabase/client";
import { getGovernanceInitials, getGovernanceRoute, GOVERNANCE_DOMAINS } from "@/utils/governance";

export default function GovernanceAppointmentDialog({
  open,
  onOpenChange,
  mode = "position",
  organizationId = null,
  positionId = null,
  personId = null,
  record = null,
  onSaved,
}) {
  const positionMode = mode === "position";
  const personMode = mode === "person";
  const draftId = useId().replace(/:/g, "");

  const [organizations, setOrganizations] = useState([]);
  const [positions, setPositions] = useState([]);
  const [people, setPeople] = useState([]);
  const [peopleSearchLoading, setPeopleSearchLoading] = useState(false);
  const [peopleLoadingMore, setPeopleLoadingMore] = useState(false);
  const peopleSearchRequest = useRef(0);
  const peoplePage = useRef(1);
  const peopleHasMore = useRef(true);
  const peopleSearchTerm = useRef("");
  const [selectedDomain, setSelectedDomain] = useState("");
  const [selectedOrganizationId, setSelectedOrganizationId] = useState(organizationId || "");
  const [selectedPositionId, setSelectedPositionId] = useState(positionId || "");
  const [selectedPersonId, setSelectedPersonId] = useState(personId || "");
  const [startedAt, setStartedAt] = useState("");
  const [endedAt, setEndedAt] = useState("");
  const [terms, setTerms] = useState([]);
  const [selectedTermId, setSelectedTermId] = useState("");
  const [appointmentType, setAppointmentType] = useState("date");
  const [termsLoading, setTermsLoading] = useState(false);
  const [officialPhone, setOfficialPhone] = useState("");
  const [officialEmail, setOfficialEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);


  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setLoading(true);
    setSelectedPositionId(record?.position_id || positionId || "");
    setSelectedOrganizationId(record?.organization_id || organizationId || "");
    setSelectedDomain("");
    setSelectedPersonId(record?.person_id || personId || "");
    setStartedAt(
      Boolean(record?.term_id)
        ? ""
        : record?.started_at ? String(record.started_at).slice(0, 10) : "",
    );
    setEndedAt(
      Boolean(record?.term_id)
        ? ""
        : record?.ended_at ? String(record.ended_at).slice(0, 10) : "",
    );
    setSelectedTermId(record?.term_id || "");
    setAppointmentType(record?.term_id ? "term" : "date");
    setOfficialPhone(record?.official_phone || "");
    setOfficialEmail(record?.official_email || "");

    const load = async () => {
      const [positionResult, peopleResult] = await Promise.all([
        supabase
          .from("position")
          .select("id,name,slug,department,appointing_organization_id")
          .order("name")
          .limit(1000),
        supabase
          .from("person")
          .select("id,name,slug,image_url,profile_user_id")
          .order("name")
          .limit(20),
      ]);

      const organizationRows = [];
      let organizationOffset = 0;
      let organizationError = null;
      while (true) {
        const organizationPage = await supabase
          .from("governance")
          .select("id,name,short_name,slug,type,status,image_url,domain,has_term,has_department,has_geography")
          .neq("status", "deleted")
          .order("name")
          .order("id")
          .range(organizationOffset, organizationOffset + 499);
        if (organizationPage.error) {
          organizationError = organizationPage.error;
          break;
        }
        organizationRows.push(...(organizationPage.data || []));
        if (!organizationPage.data || organizationPage.data.length < 500) break;
        organizationOffset += 500;
      }

      const selectedPersonLookupId = record?.person_id || personId;
      const selectedPersonResult = selectedPersonLookupId
        ? await supabase.from("person").select("id,name,slug,image_url,profile_user_id").eq("id", selectedPersonLookupId).maybeSingle()
        : { data: null, error: null };

      const appointmentId = record?.appointment_id || record?.id;
      const contactResult = appointmentId
        ? await supabase.from("position_appointment").select("official_phone,official_email").eq("id", appointmentId).maybeSingle()
        : { data: null, error: null };

      if (cancelled) return;
      setLoading(false);

      if (contactResult.error) toast.error(contactResult.error.message);
      if (contactResult.data) {
        setOfficialPhone(contactResult.data.official_phone || "");
        setOfficialEmail(contactResult.data.official_email || "");
      }

      if (organizationError)
        return toast.error(organizationError.message);
      if (positionResult.error)
        return toast.error(positionResult.error.message);
      if (peopleResult.error) return toast.error(peopleResult.error.message);
      if (selectedPersonResult.error) return toast.error(selectedPersonResult.error.message);

      setOrganizations(organizationRows);
      setPositions(positionResult.data || []);
      setPeople([...(selectedPersonResult.data ? [selectedPersonResult.data] : []), ...(peopleResult.data || []).filter((item) => item.id !== selectedPersonResult.data?.id)]);
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [open, organizationId, positionId, personId, record?.id]);

  const searchPeople = useCallback(async (searchTerm = "") => {
    const normalizedTerm = searchTerm.trim();
    const requestId = ++peopleSearchRequest.current;
    peopleSearchTerm.current = normalizedTerm;
    peoplePage.current = 1;
    peopleHasMore.current = true;
    setPeopleSearchLoading(true);
    setPeopleLoadingMore(false);
    try {
      let query = supabase.from("person").select("id,name,slug,image_url,profile_user_id").order("name").order("id").range(0, 19);
      if (normalizedTerm) query = query.ilike("name", "%" + normalizedTerm + "%");
      const { data, error } = await query;
      if (error) throw error;
      if (requestId !== peopleSearchRequest.current) return;
      const page = data || [];
      peopleHasMore.current = page.length === 20;
      setPeople((current) => {
        const selected = current.find((item) => item.id === selectedPersonId);
        return [...(selected ? [selected] : []), ...page.filter((item) => item.id !== selected?.id)];
      });
    } catch (error) {
      if (requestId === peopleSearchRequest.current) toast.error(error?.message || "Unable to search people");
    } finally {
      if (requestId === peopleSearchRequest.current) setPeopleSearchLoading(false);
    }
  }, [selectedPersonId]);

  const loadMorePeople = useCallback(async () => {
    if (!peopleHasMore.current || peopleSearchLoading || peopleLoadingMore) return;
    const requestId = peopleSearchRequest.current;
    const offset = peoplePage.current * 20;
    const searchTerm = peopleSearchTerm.current;
    setPeopleLoadingMore(true);
    try {
      let query = supabase.from("person").select("id,name,slug,image_url,profile_user_id").order("name").order("id").range(offset, offset + 19);
      if (searchTerm) query = query.ilike("name", "%" + searchTerm + "%");
      const { data, error } = await query;
      if (error) throw error;
      if (requestId !== peopleSearchRequest.current) return;
      const page = data || [];
      peoplePage.current += 1;
      peopleHasMore.current = page.length === 20;
      setPeople((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.filter((item) => !seen.has(item.id))];
      });
    } catch (error) {
      if (requestId === peopleSearchRequest.current) toast.error(error?.message || "Unable to load more people");
    } finally {
      if (requestId === peopleSearchRequest.current) setPeopleLoadingMore(false);
    }
  }, [peopleLoadingMore, peopleSearchLoading]);

  const domainOptions = useMemo(() => [...GOVERNANCE_DOMAINS].sort((a, b) => ["executive", "legislature", "politics", "judiciary"].indexOf(a.value) - ["executive", "legislature", "politics", "judiciary"].indexOf(b.value)).concat({ value: "other", label: "Other", description: "Organisations outside the four primary domains" }), []);
  const organizationOptions = useMemo(() => organizations.filter((item) => selectedDomain === "other" ? (!item.domain || item.domain === "other") : item.domain === selectedDomain).map((item) => ({ value: item.id, label: item.short_name ? `${item.name} (${item.short_name})` : item.name, organizationName: item.name, imageUrl: item.image_url || null })), [organizations, selectedDomain]);

  const positionOptions = useMemo(
    () => positions.map((item) => {
      const organization = organizations.find((org) => org.id === item.appointing_organization_id);
      return {
        value: item.id,
        label: item.name,
        searchValue: (item.name || "") + " " + (organization?.name || "") + " " + (organization?.short_name || ""),
        organizationId: item.appointing_organization_id,
        organizationName: organization?.name || "Organization",
        organizationImageUrl: organization?.image_url || null,
        departmentName: item.department || "",
      };
    }),
    [positions, organizations],
  );

  const peopleOptions = useMemo(
    () =>
      people.map((item) => ({
        value: item.id,
        label: item.name,
        searchValue: item.name,
        imageUrl: item.image_url || null,
      })),
    [people],
  );

  const selectedPosition = positions.find(
    (item) => item.id === selectedPositionId,
  );
  const selectedOrganization = personMode
    ? organizations.find((item) => item.id === selectedOrganizationId) || null
    : selectedPosition
      ? organizations.find((item) => item.id === selectedPosition.appointing_organization_id)
      : organizationId
        ? organizations.find((item) => item.id === organizationId)
        : null;
  const selectedPerson = people.find((item) => item.id === selectedPersonId);

  useEffect(() => {
    if (!open || !selectedOrganization?.id) {
      setTerms([]);
      setSelectedTermId("");
      setAppointmentType("date");
      setTermsLoading(false);
      return;
    }
    let cancelled = false;
    setTerms([]);
    setSelectedTermId("");
    setAppointmentType("date");
    setTermsLoading(true);
    supabase.from("governance_term")
      .select("id,name,started_at,ended_at")
      .eq("governance_id", selectedOrganization.id)
      .order("started_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        setTermsLoading(false);
        if (error) {
          setTerms([]);
          setSelectedTermId("");
          setAppointmentType("date");
          toast.error(error.message || "Unable to load governance terms");
          return;
        }
        const availableTerms = data || [];
        setTerms(availableTerms);
        setSelectedTermId((current) =>
          availableTerms.some((term) => term.id === current)
            ? current
            : record?.term_id && availableTerms.some((term) => term.id === record.term_id)
              ? record.term_id
              : ""
        );
        if (!availableTerms.length) setAppointmentType("date");
        else if (record?.term_id && availableTerms.some((term) => term.id === record.term_id)) {
          setAppointmentType("term");
        }
      });
    return () => { cancelled = true; };
  }, [open, selectedOrganization?.id, record?.term_id]);

  const isEditing = Boolean(record?.appointment_id || record?.id);

  const save = async () => {
    const usesTerm = appointmentType === "term";
    const usesManualDates = appointmentType === "date";
    if (usesTerm && (!terms.length || !selectedTermId)) return toast.error("Select a term");
    if (usesManualDates && startedAt && endedAt && endedAt < startedAt)
      return toast.error("End date cannot be earlier than start date");

    try {
      setSaving(true);
      if (isEditing) {
        const appointmentId = record?.appointment_id || record?.id;
        const { error } = await supabase.rpc("upsert_organization", {
          p_id: appointmentId,
          p_governance_id: record?.organization_id || selectedOrganization?.id,
          p_person_name: selectedPerson?.name || "",
          p_person_governance_id: record?.person_id,
          p_position_name: record?.position_name || "Position",
          p_position_governance_id: record?.position_id,
          p_started_at: !usesManualDates || !startedAt ? null : `${startedAt}T00:00:00Z`,
          p_ended_at: !usesManualDates || !endedAt ? null : `${endedAt}T00:00:00Z`,
          p_is_vacant: false,
          p_is_primary: false,
          p_reports_to_id: null,
          p_notes: record?.notes || null,
          p_term_id: usesTerm ? selectedTermId : null,
        });
        if (error) throw error;
        const { error: contactError } = await supabase
          .from("position_appointment")
          .update({
            official_phone: officialPhone.trim() || null,
            official_email: officialEmail.trim() || null,
          })
          .eq("id", appointmentId);
        await completeGovernanceSave({
          onOpenChange,
          onSaved,
          result: {
            ...record,
            term_id: usesTerm ? selectedTermId : null,
            started_at: usesManualDates ? startedAt || null : null,
            ended_at: usesManualDates ? endedAt || null : null,
            official_phone: contactError ? record?.official_phone : officialPhone.trim() || null,
            official_email: contactError ? record?.official_email : officialEmail.trim() || null,
          },
          successMessage: "Appointment updated",
          refreshWarningMessage: "Appointment updated, but the profile could not be refreshed.",
        });
        if (contactError) {
          toast.warning(`Appointment dates were updated, but contact details could not be saved: ${contactError.message}`);
        }
        return;
      }

      const finalOrganizationId = positionMode ? organizationId : selectedOrganizationId;
      const finalPositionId = positionMode ? positionId || selectedPositionId : selectedPositionId;
      if (!finalOrganizationId) return toast.error("Organization is required");
      if (!finalPositionId) return toast.error("Position is required");
      if (personMode && !personId) return toast.error("Person is required");
      if (positionMode && !selectedPersonId) return toast.error("Choose a person");

      const result = await supabase.rpc("upsert_organization", {
        p_id: null,
        p_governance_id: finalOrganizationId,
        p_person_name: selectedPerson?.name || "",
        p_person_governance_id: personMode ? personId : selectedPersonId,
        p_position_name: selectedPosition?.name || "Position",
        p_position_governance_id: finalPositionId,
        p_started_at: !usesManualDates || !startedAt ? null : `${startedAt}T00:00:00Z`,
        p_ended_at: !usesManualDates || !endedAt ? null : `${endedAt}T00:00:00Z`,
        p_is_vacant: false,
        p_reports_to_id: null,
        p_notes: null,
        p_term_id: usesTerm ? selectedTermId : null,
      });
      if (result.error) throw result.error;
      await completeGovernanceSave({
        onOpenChange,
        onSaved,
        result: result.data,
        successMessage: positionMode ? "Person added to position" : "Experience added",
        refreshWarningMessage: "Appointment saved, but the directory or profile could not be refreshed.",
      });
    } catch (error) {
      toast.error(error?.message || "Unable to save appointment");
    } finally {
      setSaving(false);
    }
  };

  const title = isEditing
    ? "Edit appointment"
    : positionMode
      ? "Add person to position"
      : "Add experience";

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full max-w-none flex-col gap-0 overflow-x-clip p-0 sm:max-w-xl"
      >
        <SheetHeader className="border-b px-5 py-3 sm:px-6">
          {isEditing ? (
            <div className="flex min-w-0 items-center gap-3 pr-8 text-left">
              <Avatar className="h-10 w-10 shrink-0 rounded-full border">
                <AvatarImage src={record?.person_avatar_url || undefined} alt="" />
                <AvatarFallback className="text-xs">{getGovernanceInitials(record?.person_name || "Person")}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <SheetTitle className="truncate text-base sm:text-lg">Edit appointment</SheetTitle>
                <div className="truncate text-sm text-muted-foreground">{record?.person_name || "Person"} · {record?.position_name || selectedPosition?.name || "Position"}</div>
                <div className="truncate text-xs text-muted-foreground">{record?.organization_name || selectedOrganization?.name || "Organisation"}</div>
              </div>
              <Avatar className="h-10 w-10 shrink-0 rounded-lg border">
                <AvatarImage src={selectedOrganization?.image_url || undefined} alt="" />
                <AvatarFallback className="rounded-lg text-xs">{getGovernanceInitials(selectedOrganization?.name || record?.organization_name || "Organisation")}</AvatarFallback>
              </Avatar>
            </div>
          ) : selectedPosition && selectedOrganization ? (
            <GovernanceContextSheetHeader
              title={positionMode ? "Appoint" : "Add experience:"}
              contextTitle={selectedPosition.name}
              contextHref={getGovernanceRoute({
                type: "position",
                slug: selectedPosition.slug,
                parent_slug: selectedOrganization.slug,
                domain: selectedOrganization.domain,
              })}
              organization={selectedOrganization}
            />
          ) : (
            <GovernanceContextSheetHeader title={title} organization={selectedOrganization} />
          )}
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-clip px-5 py-5 sm:px-6">
          {loading ? (
            <div className="space-y-3 py-4">
              <div className="h-9 animate-pulse rounded-md bg-muted" />
              <div className="h-9 animate-pulse rounded-md bg-muted" />
              <div className="h-20 animate-pulse rounded-md bg-muted" />
            </div>
          ) : (
            <div className="space-y-4 py-2">
              {!isEditing && !positionMode && (
                <div className="rounded-lg border bg-muted/30 p-3">
                  <div className="text-xs text-muted-foreground">Person</div>
                  <div className="mt-1 text-sm font-medium">{selectedPerson?.name || "Person"}</div>
                </div>
              )}

              {!isEditing && positionMode && !positionId && (
                <div className="space-y-2">
                  <Label>Position</Label>
                  <SearchableCombobox
                    value={selectedPositionId}
                    onValueChange={setSelectedPositionId}
                    options={positionOptions.filter((option) => option.organizationId === organizationId)}
                    placeholder="Choose a position"
                    searchPlaceholder="Search positions..."
                    emptyText="No positions found for this organization."
                    disabled={saving || loading}
                  />
                </div>
              )}
              {!isEditing && personMode && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Governance domain</Label>
                    <SearchableCombobox value={selectedDomain} onValueChange={(value) => { setSelectedDomain(value); setSelectedOrganizationId(""); setSelectedPositionId(""); setSelectedTermId(""); setAppointmentType("date"); }} options={domainOptions} placeholder="Select a domain" searchPlaceholder="Search domains..." disabled={saving} />
                  </div>
                  <div className="space-y-2">
                    <Label>Organisation</Label>
                    <SearchableCombobox
                      value={selectedOrganizationId}
                      onValueChange={(value) => { setSelectedOrganizationId(value); setSelectedPositionId(""); setSelectedTermId(""); setAppointmentType("date"); }}
                      options={organizationOptions}
                      placeholder={selectedDomain ? "Select an organisation" : "Select a domain first"}
                      searchPlaceholder="Search organisations..."
                      emptyText="No organisations found in this domain."
                      disabled={saving || !selectedDomain}
                      renderOption={(option) => (
                        <div className="flex min-w-0 items-center gap-2">
                          <Avatar className="h-7 w-7 shrink-0 rounded-md">
                            <AvatarImage src={option.imageUrl || undefined} alt="" />
                            <AvatarFallback className="rounded-md text-[9px]">{getGovernanceInitials(option.organizationName)}</AvatarFallback>
                          </Avatar>
                          <span className="min-w-0 truncate text-sm">{option.label}</span>
                        </div>
                      )}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Position</Label>
                    <SearchableCombobox
                      value={selectedPositionId}
                      onValueChange={setSelectedPositionId}
                      options={positionOptions.filter((option) => option.organizationId === selectedOrganizationId)}
                      placeholder={selectedOrganizationId ? "Choose a position" : "Select an organisation first"}
                      searchPlaceholder="Search positions..."
                      emptyText="No positions found for this organisation."
                      disabled={saving || !selectedOrganizationId}
                      renderOption={(option) => (
                        <div className="flex min-w-0 items-center gap-2">
                          <Avatar className="h-7 w-7 shrink-0 rounded-md"><AvatarImage src={option.organizationImageUrl || undefined} alt="" /><AvatarFallback className="rounded-md text-[9px]">{getGovernanceInitials(option.organizationName)}</AvatarFallback></Avatar>
                          <div className="min-w-0"><div className="truncate text-sm">{option.label}</div><div className="truncate text-[11px] text-muted-foreground">{option.departmentName || "Department not specified"}</div></div>
                        </div>
                      )}
                      renderValue={(option) => (
                        <div className="flex min-w-0 items-center gap-2">
                          <Avatar className="h-6 w-6 shrink-0 rounded-md"><AvatarImage src={option.organizationImageUrl || undefined} alt="" /><AvatarFallback className="rounded-md text-[8px]">{getGovernanceInitials(option.organizationName)}</AvatarFallback></Avatar>
                          <div className="min-w-0"><div className="truncate text-sm">{option.label}</div><div className="truncate text-[10px] text-muted-foreground">{option.departmentName || "Department not specified"}</div></div>
                        </div>
                      )}
                    />
                  </div>
                </div>
              )}
              {!isEditing && positionMode && (
                <div className="space-y-2">
                  <Label>Person</Label>
                  <SearchableCombobox
                    value={selectedPersonId}
                    onValueChange={setSelectedPersonId}
                    options={peopleOptions}
                    placeholder="Select a person"
                    searchPlaceholder="Search people..."
                    emptyText="No people found."
                    disabled={saving || loading}
                    onSearch={searchPeople}
                    searchLoading={peopleSearchLoading}
                    onLoadMore={loadMorePeople}
                    loadingMore={peopleLoadingMore}
                    renderOption={(option) => (
                      <div className="flex min-w-0 items-center gap-2">
                        <Avatar className="h-7 w-7 shrink-0 rounded-md"><AvatarImage src={option.imageUrl || undefined} alt="" /><AvatarFallback className="rounded-md text-[9px]">{getGovernanceInitials(option.label)}</AvatarFallback></Avatar>
                        <span className="min-w-0 truncate">{option.label}</span>
                      </div>
                    )}
                    renderValue={(option) => (
                      <div className="flex min-w-0 items-center gap-2">
                        <Avatar className="h-6 w-6 shrink-0 rounded-md"><AvatarImage src={option.imageUrl || undefined} alt="" /><AvatarFallback className="rounded-md text-[8px]">{getGovernanceInitials(option.label)}</AvatarFallback></Avatar>
                        <span className="min-w-0 truncate">{option.label}</span>
                      </div>
                    )}
                  />
                </div>
              )}

              {terms.length > 0 && (
                <div className="flex items-center justify-between rounded-lg border px-3 py-3">
                  <div className="space-y-0.5">
                    <Label htmlFor={`appointment-period-switch-${draftId}`}>Appointment period</Label>
                    <p className="text-xs text-muted-foreground">
                      {appointmentType === "term" ? "Use a governance term" : "Enter appointment dates"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={appointmentType === "date" ? "text-sm font-medium" : "text-sm text-muted-foreground"}>Date</span>
                    <Switch
                      id={`appointment-period-switch-${draftId}`}
                      checked={appointmentType === "term"}
                      onCheckedChange={(checked) => {
                        setAppointmentType(checked ? "term" : "date");
                        if (checked) {
                          setStartedAt("");
                          setEndedAt("");
                        } else {
                          setSelectedTermId("");
                        }
                      }}
                      disabled={saving || termsLoading}
                      aria-label="Use governance term instead of appointment dates"
                    />
                    <span className={appointmentType === "term" ? "text-sm font-medium" : "text-sm text-muted-foreground"}>Term</span>
                  </div>
                </div>
              )}

              {terms.length > 0 && appointmentType === "term" && (
                <div className="space-y-2">
                  <Label>Governance term</Label>
                  <SearchableCombobox
                    value={selectedTermId}
                    onValueChange={setSelectedTermId}
                    options={terms.map((term) => ({ value: term.id, label: term.name, searchValue: term.name }))}
                    placeholder="Select a term"
                    searchPlaceholder="Search terms..."
                    emptyText="No terms are recorded for this organisation."
                    disabled={saving || loading || termsLoading}
                  />
                  <p className="text-xs text-muted-foreground">
                    Appointment dates follow the selected governance term.
                  </p>
                </div>
              )}

              {appointmentType === "date" && (
                <div className={isEditing ? "grid gap-3" : "grid gap-3 sm:grid-cols-2"}>
                  <div className="space-y-2">
                    <Label>{isEditing ? "Joining date (optional)" : "Start date (optional)"}</Label>
                    <Input type="date" value={startedAt} onChange={(event) => setStartedAt(event.target.value)} disabled={saving} />
                  </div>
                  <div className="space-y-2">
                    <Label>End date (optional)</Label>
                    <Input type="date" value={endedAt} onChange={(event) => setEndedAt(event.target.value)} disabled={saving} />
                    <p className="text-xs text-muted-foreground">Leave dates blank when the individual appointment dates are unknown.</p>
                  </div>
                </div>
              )}
                {isEditing && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Official phone</Label>
                      <Input type="tel" value={officialPhone} onChange={(event) => setOfficialPhone(event.target.value)} disabled={saving} placeholder="Phone number" />
                    </div>
                    <div className="space-y-2">
                      <Label>Official email</Label>
                      <Input type="email" value={officialEmail} onChange={(event) => setOfficialEmail(event.target.value)} disabled={saving} placeholder="Email address" />
                    </div>
                  </div>
                )}
            </div>
          )}
        </div>

        <SheetFooter className="flex-row items-center justify-between gap-3 border-t px-5 py-4 sm:px-6">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange?.(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={saving || loading}>
            {saving
              ? "Saving..."
              : isEditing
                ? "Save changes"
                : positionMode
                  ? "Add person"
                  : "Add experience"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
