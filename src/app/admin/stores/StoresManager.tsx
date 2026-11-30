"use client";

import { useState, useTransition, type FormEvent } from "react";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import type { PartnerApplicationStatus } from "@/lib/db/collections";
import type { PartnerApplicationDto } from "@/lib/inquiries/service";
import type { ResolvedPlace } from "@/lib/location/places";
import type {
  GroupedStoreRequestDto,
  PartnerStoreAdminDto,
} from "@/lib/stores/service";
import {
  activateStoreAction,
  approveBankChangeAction,
  inviteStoreAction,
  rejectBankChangeAction,
  resolveStoreRequestAction,
  setStoreDisabledAction,
  updateStoreAddressAction,
  updateStoreConfigAction,
  updatePartnerApplicationStatusAction,
  type StoreActionResult,
} from "./actions";
import styles from "./stores.module.css";

interface StoresManagerProps {
  initialStores: PartnerStoreAdminDto[];
  initialRequests: GroupedStoreRequestDto[];
  initialApplications?: PartnerApplicationDto[];
  defaultSlotCap: number;
  discoveryRadiusKm: number;
}

type StoreTab = "stores" | "applications" | "requests";
type StoreStatusFilter = "all" | "needs_action" | "active" | "invited" | "disabled";

const STATUS_LABEL: Record<PartnerStoreAdminDto["status"], string> = {
  invited: "Invited",
  pending_activation: "Waiting for activation",
  active: "Active",
  disabled: "Disabled",
};

function needsAction(store: PartnerStoreAdminDto): boolean {
  return store.status === "pending_activation" || Boolean(store.pendingBankChange) || store.setupStalled;
}

export function StoresManager({
  initialStores,
  initialRequests,
  initialApplications = [],
  defaultSlotCap,
  discoveryRadiusKm,
}: StoresManagerProps) {
  const [activeTab, setActiveTab] = useState<StoreTab>("stores");
  const [statusFilter, setStatusFilter] = useState<StoreStatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [stores, setStores] = useState<PartnerStoreAdminDto[]>(initialStores);
  const [requests, setRequests] = useState<GroupedStoreRequestDto[]>(initialRequests);
  const [applications, setApplications] = useState<PartnerApplicationDto[]>(initialApplications);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [branchName, setBranchName] = useState("");
  const [staffEmailsText, setStaffEmailsText] = useState("");
  const [slotOverride, setSlotOverride] = useState("");
  const [offersDelivery, setOffersDelivery] = useState(true);
  const [deliveryRadiusOverride, setDeliveryRadiusOverride] = useState("");
  const [editPlace, setEditPlace] = useState<ResolvedPlace | null>(null);

  const [overrideNotes, setOverrideNotes] = useState<Record<string, string>>({});

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function run(task: () => Promise<StoreActionResult>, message: (r: Extract<StoreActionResult, { ok: true }>) => string) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await task();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setStores(result.stores);
      setRequests(result.requests);
      setSuccess(message(result));
    });
  }

  function openInvite(prefill?: { name?: string; email?: string }) {
    setEditingId(null);
    setInviteName(prefill?.name ?? "");
    setInviteEmail(prefill?.email ?? "");
    setInviteOpen(true);
    setError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openAdd(prefill?: GroupedStoreRequestDto) {
    openInvite({ name: prefill?.storeName });
  }

  function openAddFromApplication(app: PartnerApplicationDto) {
    openInvite({ name: app.storeName, email: app.email });
  }

  function handleUpdateApplication(app: PartnerApplicationDto, status: PartnerApplicationStatus) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await updatePartnerApplicationStatusAction(app.id, status);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setApplications(result.applications);
      setSuccess(`Marked "${app.storeName}" application as ${status}.`);
    });
  }

  function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(
      () => inviteStoreAction({ name: inviteName, email: inviteEmail }),
      () => {
        setInviteOpen(false);
        return `Invited ${inviteName}. They will get an email to finish setup.`;
      },
    );
  }

  function openEdit(store: PartnerStoreAdminDto) {
    setInviteOpen(false);
    setEditingId(store.id);
    setBranchName(store.branchName);
    setStaffEmailsText(store.staffEmails.filter((e) => e !== store.managerEmail).join(", "));
    setSlotOverride(store.maxProductSlotsOverride ? String(store.maxProductSlotsOverride) : "");
    setOffersDelivery(store.offersDelivery);
    setDeliveryRadiusOverride(store.maxDeliveryRadiusKm ? String(store.maxDeliveryRadiusKm) : "");
    setEditPlace(null);
    setError(null);
  }

  function handleSaveConfig(event: FormEvent<HTMLFormElement>, store: PartnerStoreAdminDto) {
    event.preventDefault();
    const staffEmails = staffEmailsText
      .split(/[,\s]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    run(
      () =>
        updateStoreConfigAction({
          id: store.id,
          branchName,
          staffEmails,
          maxProductSlotsOverride: slotOverride.trim() ? Number(slotOverride) : null,
          offersDelivery,
          maxDeliveryRadiusKm: deliveryRadiusOverride.trim() ? Number(deliveryRadiusOverride) : null,
        }),
      () => {
        setEditingId(null);
        return `Saved ${store.displayName}.`;
      },
    );
  }

  function handleSaveAddress(store: PartnerStoreAdminDto) {
    if (!editPlace) return;
    run(
      () =>
        updateStoreAddressAction(store.id, {
          placeId: editPlace.placeId,
          formattedAddress: editPlace.formattedAddress,
          area: editPlace.area,
          city: editPlace.city,
          countryCode: editPlace.countryCode,
          lat: editPlace.lat,
          lng: editPlace.lng,
        }),
      () => {
        setEditPlace(null);
        return `Updated the address for ${store.displayName}. This is in the audit log.`;
      },
    );
  }

  function handleActivate(store: PartnerStoreAdminDto) {
    const note = overrideNotes[store.id]?.trim() || undefined;
    run(
      () => activateStoreAction(store.id, note),
      (r) =>
        r.store?.status === "active"
          ? `${store.displayName} is active and can now be picked.`
          : r.store?.subaccountFailureReason ?? `${store.displayName} was not activated.`,
    );
  }

  function handleApproveBank(store: PartnerStoreAdminDto) {
    const note = overrideNotes[store.id]?.trim() || undefined;
    run(() => approveBankChangeAction(store.id, note), () => `Approved the bank change for ${store.displayName}.`);
  }

  function handleRejectBank(store: PartnerStoreAdminDto) {
    const note = overrideNotes[store.id]?.trim() || "Rejected by Root";
    run(() => rejectBankChangeAction(store.id, note), () => `Rejected the bank change for ${store.displayName}.`);
  }

  function handleToggle(store: PartnerStoreAdminDto) {
    const disabling = store.status !== "disabled";
    run(
      () => setStoreDisabledAction(store.id, disabling),
      () => (disabling ? `Disabled ${store.displayName}.` : `Re-enabled ${store.displayName}.`),
    );
  }

  function handleResolveRequest(req: GroupedStoreRequestDto, status: "onboarded" | "dismissed") {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await resolveStoreRequestAction(
        { placeId: req.placeId, storeNameNormalized: req.storeNameNormalized, areaNormalized: req.areaNormalized },
        status,
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setRequests(result.requests);
      setSuccess(
        status === "onboarded"
          ? `Marked "${req.storeName} (${req.area})" as onboarded.`
          : `Dismissed request for "${req.storeName}".`,
      );
    });
  }

  const activeStoreCount = stores.filter((s) => s.selectable).length;
  const actionCount = stores.filter(needsAction).length;
  const newApplicationsCount = applications.filter((a) => a.status === "new").length;
  const totalRequestDemand = requests.reduce((sum, r) => sum + r.count, 0);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredStores = stores.filter((store) => {
    if (statusFilter === "needs_action" && !needsAction(store)) return false;
    if (statusFilter === "active" && store.status !== "active") return false;
    if (statusFilter === "invited" && store.status !== "invited") return false;
    if (statusFilter === "disabled" && store.status !== "disabled") return false;
    if (!normalizedQuery) return true;
    return (
      store.displayName.toLowerCase().includes(normalizedQuery) ||
      store.city.toLowerCase().includes(normalizedQuery) ||
      store.area.toLowerCase().includes(normalizedQuery) ||
      store.managerEmail.toLowerCase().includes(normalizedQuery)
    );
  });

  return (
    <div className={styles.wrapper}>
      <section className={styles.kpiStrip} aria-label="Store network metrics">
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Live stores</span>
          <strong className={styles.kpiValue}>{activeStoreCount}</strong>
          <span className={styles.kpiMeta}>Active with a verified subaccount</span>
        </article>
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Need your action</span>
          <strong className={styles.kpiValue}>{actionCount}</strong>
          <span className={styles.kpiMeta}>Activation, bank change, or stalled setup</span>
        </article>
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Open store requests</span>
          <strong className={styles.kpiValue}>{requests.length}</strong>
          <span className={styles.kpiMeta}>
            {totalRequestDemand} customer {totalRequestDemand === 1 ? "nomination" : "nominations"} ·{" "}
            {discoveryRadiusKm} km · {defaultSlotCap} slots
          </span>
        </article>
      </section>

      <div className={styles.toolbar}>
        <div className={styles.tabBar} role="tablist" aria-label="Store views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "stores"}
            className={activeTab === "stores" ? styles.tabBtnActive : styles.tabBtn}
            onClick={() => setActiveTab("stores")}
          >
            Partner Stores ({stores.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "applications"}
            className={activeTab === "applications" ? styles.tabBtnActive : styles.tabBtn}
            onClick={() => setActiveTab("applications")}
          >
            Partner Applications ({applications.length}
            {newApplicationsCount > 0 ? ` · ${newApplicationsCount} new` : ""})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "requests"}
            className={activeTab === "requests" ? styles.tabBtnActive : styles.tabBtn}
            onClick={() => setActiveTab("requests")}
          >
            Store Requests ({requests.length})
          </button>
        </div>

        {!inviteOpen && (
          <button type="button" className={styles.primaryBtn} onClick={() => openInvite()}>
            + Invite a store
          </button>
        )}
      </div>

      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.bannerOk} role="status">
          {success}
        </p>
      )}

      {inviteOpen && (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <h2 className={styles.cardTitle}>Invite a store</h2>
            <button type="button" className={styles.secondaryBtn} onClick={() => setInviteOpen(false)}>
              Cancel
            </button>
          </div>
          <p className={styles.hint}>
            Enter only the store&apos;s registered business name and email. The store signs in
            and adds its own address and bank account. You never enter bank details.
          </p>
          <form className={styles.form} onSubmit={handleInvite}>
            <div className={styles.twoCol}>
              <label className={styles.field}>
                <span className={styles.label}>Registered business name</span>
                <input className={styles.input} value={inviteName} onChange={(e) => setInviteName(e.target.value)} required />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>Store email</span>
                <input
                  className={styles.input}
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  required
                />
              </label>
            </div>
            <div className={styles.actions}>
              <button type="submit" className={styles.primaryBtn} disabled={isPending}>
                {isPending ? "Sending…" : "Send invite"}
              </button>
            </div>
          </form>
        </section>
      )}

      {activeTab === "applications" ? (
        <section className={styles.card}>
          <div>
            <h2 className={styles.cardTitle}>
              Partner store applications ({applications.length})
            </h2>
            <p className={styles.hint}>
              Inbound applications submitted via /partner-with-us by pharmacies
              and supermarkets.
            </p>
          </div>

          {applications.length === 0 ? (
            <p className={styles.subtitle}>
              No inbound partner applications yet.
            </p>
          ) : (
            <>
              <div className={styles.mobileCards}>
                {applications.map((app) => (
                  <article key={app.id} className={styles.requestRow}>
                    <div className={styles.cardTop}>
                      <strong>
                        {app.storeName}
                        {app.branchName ? ` — ${app.branchName}` : ""}
                      </strong>
                      <span
                        className={
                          app.status === "onboarded"
                            ? styles.badgeOk
                            : app.status === "new"
                              ? styles.badgeWarn
                              : styles.badgeNeutral
                        }
                      >
                        {app.status}
                      </span>
                    </div>
                    <div className={styles.metaList}>
                      <span>
                        {app.storeType.replace("_", " ")} · {app.area},{" "}
                        {app.city}
                      </span>
                      <span>
                        {app.contactName} · {app.email}
                      </span>
                      <span>
                        Phone: {app.phone} · WhatsApp: {app.whatsappPhone}
                      </span>
                      {app.notes && <span>Notes: {app.notes}</span>}
                    </div>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        onClick={() => openAddFromApplication(app)}
                      >
                        Onboard
                      </button>
                      {app.status !== "onboarded" && (
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={isPending}
                          onClick={() =>
                            handleUpdateApplication(app, "onboarded")
                          }
                        >
                          Mark onboarded
                        </button>
                      )}
                      {app.status === "new" && (
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={isPending}
                          onClick={() =>
                            handleUpdateApplication(app, "reviewed")
                          }
                        >
                          Mark reviewed
                        </button>
                      )}
                      {app.status !== "dismissed" && (
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={isPending}
                          onClick={() =>
                            handleUpdateApplication(app, "dismissed")
                          }
                        >
                          Dismiss
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Store &amp; location</th>
                      <th>Contact</th>
                      <th>Phone &amp; WhatsApp</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {applications.map((app) => (
                      <tr key={app.id}>
                        <td>
                          <strong>
                            {app.storeName}
                            {app.branchName ? ` — ${app.branchName}` : ""}
                          </strong>
                          <span className={styles.subText}>
                            {app.storeType.replace("_", " ")} · {app.area},{" "}
                            {app.city}
                            {app.estimatedSkus ? ` · ${app.estimatedSkus}` : ""}
                          </span>
                          {app.notes && (
                            <span className={styles.subText}>{app.notes}</span>
                          )}
                        </td>
                        <td>
                          <strong>{app.contactName}</strong>
                          <span className={styles.subText}>{app.email}</span>
                        </td>
                        <td>
                          {app.phone}
                          <span className={styles.subText}>
                            WA: {app.whatsappPhone}
                          </span>
                        </td>
                        <td>
                          <span
                            className={
                              app.status === "onboarded"
                                ? styles.badgeOk
                                : app.status === "new"
                                  ? styles.badgeWarn
                                  : styles.badgeNeutral
                            }
                          >
                            {app.status}
                          </span>
                        </td>
                        <td>
                          <div className={styles.tableActions}>
                            <button
                              type="button"
                              className={styles.compactPrimaryBtn}
                              onClick={() => openAddFromApplication(app)}
                            >
                              Onboard
                            </button>
                            {app.status !== "onboarded" && (
                              <button
                                type="button"
                                className={styles.compactBtn}
                                disabled={isPending}
                                onClick={() =>
                                  handleUpdateApplication(app, "onboarded")
                                }
                              >
                                Mark onboarded
                              </button>
                            )}
                            {app.status === "new" && (
                              <button
                                type="button"
                                className={styles.compactBtn}
                                disabled={isPending}
                                onClick={() =>
                                  handleUpdateApplication(app, "reviewed")
                                }
                              >
                                Reviewed
                              </button>
                            )}
                            {app.status !== "dismissed" && (
                              <button
                                type="button"
                                className={styles.compactBtn}
                                disabled={isPending}
                                onClick={() =>
                                  handleUpdateApplication(app, "dismissed")
                                }
                              >
                                Dismiss
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : activeTab === "requests" ? (
        <section className={styles.card}>
          <div>
            <h2 className={styles.cardTitle}>
              Requested partner stores ({requests.length})
            </h2>
            <p className={styles.hint}>
              Submitted by women during onboarding and basket setup — collated by
              store &amp; area to guide your next partnerships.
            </p>
          </div>

          {requests.length === 0 ? (
            <p className={styles.subtitle}>
              No open store requests right now.
            </p>
          ) : (
            <>
              <div className={styles.mobileCards}>
                {requests.map((req) => (
                  <div
                    key={
                      req.placeId
                        ? `place:${req.placeId}`
                        : `${req.storeNameNormalized}::${req.areaNormalized}`
                    }
                    className={styles.requestRow}
                  >
                    <div>
                      <strong>{req.storeName}</strong> · {req.area}
                      {req.city ? `, ${req.city}` : ""}{" "}
                      <span className={styles.badgeNeutral}>
                        {req.count} {req.count === 1 ? "request" : "requests"}
                      </span>
                      {req.formattedAddress && (
                        <span className={styles.subText}>
                          {req.formattedAddress}
                        </span>
                      )}
                    </div>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        onClick={() => openAdd(req)}
                      >
                        Onboard
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={isPending}
                        onClick={() => handleResolveRequest(req, "onboarded")}
                      >
                        Mark done
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={isPending}
                        onClick={() => handleResolveRequest(req, "dismissed")}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Requested store</th>
                      <th>Area &amp; city</th>
                      <th className={styles.numCell}>Requests</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requests.map((req) => (
                      <tr
                        key={
                          req.placeId
                            ? `place:${req.placeId}`
                            : `${req.storeNameNormalized}::${req.areaNormalized}`
                        }
                      >
                        <td>
                          <strong>{req.storeName}</strong>
                          {req.formattedAddress && (
                            <span className={styles.subText}>
                              {req.formattedAddress}
                            </span>
                          )}
                        </td>
                        <td>
                          {req.area}
                          {req.city ? `, ${req.city}` : ""}
                        </td>
                        <td className={styles.numCell}>
                          <span className={styles.badgeNeutral}>
                            {req.count}
                          </span>
                        </td>
                        <td>
                          <div className={styles.tableActions}>
                            <button
                              type="button"
                              className={styles.compactPrimaryBtn}
                              onClick={() => openAdd(req)}
                            >
                              Onboard
                            </button>
                            <button
                              type="button"
                              className={styles.compactBtn}
                              disabled={isPending}
                              onClick={() =>
                                handleResolveRequest(req, "onboarded")
                              }
                            >
                              Mark done
                            </button>
                            <button
                              type="button"
                              className={styles.compactBtn}
                              disabled={isPending}
                              onClick={() =>
                                handleResolveRequest(req, "dismissed")
                              }
                            >
                              Dismiss
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : (
        <section className={styles.card}>
          <div className={styles.toolbar}>
            <div className={styles.filterRow} role="group" aria-label="Filter stores by status">
              {(
                [
                  ["all", `All (${stores.length})`],
                  ["needs_action", `Needs action (${actionCount})`],
                  ["active", "Active"],
                  ["invited", "Invited"],
                  ["disabled", "Disabled"],
                ] as const
              ).map(([status, label]) => (
                <button
                  key={status}
                  type="button"
                  className={statusFilter === status ? styles.filterBtnActive : styles.filterBtn}
                  onClick={() => setStatusFilter(status)}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Search store, city, area, or email…"
              aria-label="Search partner stores"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          {filteredStores.length === 0 ? (
            <p className={styles.subtitle}>No partner stores match this filter.</p>
          ) : (
            <div className={styles.grid}>
              {filteredStores.map((store) => {
                const editing = editingId === store.id;
                const mismatch = store.nameMatch === false;
                const bankMismatch = store.pendingBankChange ? !store.pendingBankChange.nameMatch : false;
                return (
                  <article key={store.id} className={styles.requestRow}>
                    <div className={styles.cardTop}>
                      <h3 className={styles.cardTitle}>{store.displayName}</h3>
                      <span className={store.selectable ? styles.badgeOk : store.status === "disabled" ? styles.badgeWarn : styles.badgeNeutral}>
                        {STATUS_LABEL[store.status]}
                      </span>
                    </div>

                    <div className={styles.metaList}>
                      <span>{store.managerEmail}</span>
                      {store.formattedAddress ? <span>{store.formattedAddress}</span> : <span>No address yet</span>}
                      {store.bankLast4 && (
                        <span>
                          Bank: {store.bankName} ••••{store.bankLast4} · Account name:{" "}
                          {store.resolvedAccountName ?? "not resolved"}
                          {mismatch && " (does not match business name)"}
                        </span>
                      )}
                      <span>
                        Subaccount: {store.subaccountStatus}
                        {store.subaccountFailureReason ? ` · ${store.subaccountFailureReason}` : ""}
                      </span>
                      {store.nameMatchOverrideNote && <span>Name override: {store.nameMatchOverrideNote}</span>}
                      {store.status === "invited" && (
                        <span>
                          Invited {store.invitedAt ? new Date(store.invitedAt).toLocaleDateString("en-NG") : ""}
                          {store.invitedByEmail ? ` by ${store.invitedByEmail}` : ""} · {store.remindersSent} reminder
                          {store.remindersSent === 1 ? "" : "s"} sent
                        </span>
                      )}
                      {store.status === "active" && (
                        <span>
                          Slots: {store.effectiveSlotLimit} ·{" "}
                          {store.offersDelivery ? `Delivery ≤${store.effectiveDeliveryRadiusKm} km` : "Walk-in only"}
                        </span>
                      )}
                    </div>

                    {store.setupStalled && (
                      <p className={styles.bannerWarn}>
                        Setup stalled: both reminders were sent and the store has not finished. Please follow up with them directly.
                      </p>
                    )}

                    {store.pendingBankChange && (
                      <p className={styles.bannerWarn}>
                        Bank change requested: {store.pendingBankChange.bankName} ••••{store.pendingBankChange.bankLast4},
                        account name &ldquo;{store.pendingBankChange.resolvedAccountName}&rdquo;
                        {bankMismatch ? " (does not match the business name)" : ""}. The current account stays live until you approve.
                      </p>
                    )}

                    {(store.status === "pending_activation" || store.pendingBankChange) && (mismatch || bankMismatch) && (
                      <label className={styles.field}>
                        <span className={styles.label}>Override note (required to approve a name mismatch)</span>
                        <textarea
                          className={styles.textarea}
                          rows={2}
                          value={overrideNotes[store.id] ?? ""}
                          onChange={(e) => setOverrideNotes((prev) => ({ ...prev, [store.id]: e.target.value }))}
                        />
                      </label>
                    )}

                    <div className={styles.actions}>
                      {store.status === "pending_activation" && (
                        <button type="button" className={styles.primaryBtn} disabled={isPending} onClick={() => handleActivate(store)}>
                          {mismatch && overrideNotes[store.id]?.trim() ? "Activate with override" : "Review and activate"}
                        </button>
                      )}
                      {store.pendingBankChange && (
                        <>
                          <button type="button" className={styles.primaryBtn} disabled={isPending} onClick={() => handleApproveBank(store)}>
                            Approve bank change
                          </button>
                          <button type="button" className={styles.secondaryBtn} disabled={isPending} onClick={() => handleRejectBank(store)}>
                            Reject
                          </button>
                        </>
                      )}
                      {store.status !== "invited" && (
                        <button type="button" className={styles.secondaryBtn} onClick={() => (editing ? setEditingId(null) : openEdit(store))}>
                          {editing ? "Close" : "Edit"}
                        </button>
                      )}
                      <button type="button" className={styles.secondaryBtn} disabled={isPending} onClick={() => handleToggle(store)}>
                        {store.status === "disabled" ? "Re-enable" : "Disable"}
                      </button>
                    </div>

                    {editing && (
                      <form className={styles.form} onSubmit={(e) => handleSaveConfig(e, store)}>
                        <div className={styles.twoCol}>
                          <label className={styles.field}>
                            <span className={styles.label}>Branch name</span>
                            <input className={styles.input} value={branchName} onChange={(e) => setBranchName(e.target.value)} />
                          </label>
                          <label className={styles.field}>
                            <span className={styles.label}>Extra staff emails (comma separated)</span>
                            <input className={styles.input} value={staffEmailsText} onChange={(e) => setStaffEmailsText(e.target.value)} />
                          </label>
                          <label className={styles.field}>
                            <span className={styles.label}>Product slot override</span>
                            <input
                              className={styles.input}
                              type="number"
                              min="1"
                              max="200"
                              placeholder={String(defaultSlotCap)}
                              value={slotOverride}
                              onChange={(e) => setSlotOverride(e.target.value)}
                            />
                          </label>
                          <label className={styles.field}>
                            <span className={styles.label}>Delivery radius override (km)</span>
                            <input
                              className={styles.input}
                              type="number"
                              min="1"
                              max="50"
                              placeholder={String(discoveryRadiusKm)}
                              value={deliveryRadiusOverride}
                              onChange={(e) => setDeliveryRadiusOverride(e.target.value)}
                            />
                          </label>
                        </div>
                        <label className={styles.toggleRow}>
                          <input
                            type="checkbox"
                            className={styles.checkbox}
                            checked={offersDelivery}
                            onChange={(e) => setOffersDelivery(e.target.checked)}
                          />
                          <span>Offers Personal Shopper delivery</span>
                        </label>
                        <div className={styles.actions}>
                          <button type="submit" className={styles.primaryBtn} disabled={isPending}>
                            Save changes
                          </button>
                        </div>

                        <div className={styles.formSection}>
                          <h4 className={styles.formSectionTitle}>Change address for the store (support)</h4>
                          <LocationAutocomplete
                            label="New store address"
                            placeholder="Search the store's street or building"
                            mode="store"
                            value={editPlace}
                            onSelect={setEditPlace}
                          />
                          <div className={styles.actions}>
                            <button
                              type="button"
                              className={styles.secondaryBtn}
                              disabled={!editPlace || isPending}
                              onClick={() => handleSaveAddress(store)}
                            >
                              Save new address
                            </button>
                          </div>
                        </div>
                      </form>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
