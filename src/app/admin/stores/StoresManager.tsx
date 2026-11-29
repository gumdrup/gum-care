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
  resolveStoreRequestAction,
  savePartnerStoreAction,
  togglePartnerStoreAction,
  updatePartnerApplicationStatusAction,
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
type StoreStatusFilter = "all" | "active" | "disabled";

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
  const [requests, setRequests] =
    useState<GroupedStoreRequestDto[]>(initialRequests);
  const [applications, setApplications] =
    useState<PartnerApplicationDto[]>(initialApplications);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);

  const [name, setName] = useState("");
  const [branchName, setBranchName] = useState("");
  const [place, setPlace] = useState<ResolvedPlace | null>(null);
  const [phone, setPhone] = useState("");
  const [whatsappPhone, setWhatsappPhone] = useState("");
  const [managerEmail, setManagerEmail] = useState("");
  const [staffEmailsText, setStaffEmailsText] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [slotOverride, setSlotOverride] = useState("");
  const [offersDelivery, setOffersDelivery] = useState(true);
  const [deliveryRadiusOverride, setDeliveryRadiusOverride] = useState("");
  const [customDeliveryTiers, setCustomDeliveryTiers] = useState<
    Array<{ maxKm: string; allowanceNaira: string }>
  >([]);
  const [active, setActive] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function openAdd(prefill?: GroupedStoreRequestDto) {
    setEditingId(undefined);
    setName(prefill?.storeName ?? "");
    setBranchName(prefill?.area ?? "");
    setPlace(
      prefill?.placeId &&
        prefill.lat !== null &&
        prefill.lng !== null &&
        prefill.formattedAddress
        ? {
            placeId: prefill.placeId,
            name: prefill.storeName,
            formattedAddress: prefill.formattedAddress,
            area: prefill.area,
            city: prefill.city || prefill.area,
            citySlug: (prefill.city || prefill.area)
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-"),
            countryCode: "NG",
            lat: prefill.lat,
            lng: prefill.lng,
          }
        : null,
    );
    setPhone("");
    setWhatsappPhone("");
    setManagerEmail("");
    setStaffEmailsText("");
    setBankName("");
    setAccountNumber("");
    setAccountName("");
    setSlotOverride("");
    setOffersDelivery(true);
    setDeliveryRadiusOverride("");
    setCustomDeliveryTiers([]);
    setActive(true);
    setError(null);
    setSuccess(null);
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openAddFromApplication(app: PartnerApplicationDto) {
    setEditingId(undefined);
    setName(app.storeName);
    setBranchName(app.branchName || app.area);
    setPlace(null);
    setPhone(app.phone);
    setWhatsappPhone(app.whatsappPhone || app.phone);
    setManagerEmail(app.email);
    setStaffEmailsText("");
    setBankName("");
    setAccountNumber("");
    setAccountName("");
    setSlotOverride("");
    setOffersDelivery(true);
    setDeliveryRadiusOverride("");
    setCustomDeliveryTiers([]);
    setActive(true);
    setError(null);
    setSuccess(
      `Prefilled from ${app.storeName}'s application — select their address in Location autocomplete to finish onboarding.`,
    );
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleUpdateApplication(
    app: PartnerApplicationDto,
    status: PartnerApplicationStatus,
  ) {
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

  function openEdit(store: PartnerStoreAdminDto) {
    setEditingId(store.id);
    setName(store.name);
    setBranchName(store.branchName);
    setPlace({
      placeId: store.placeId ?? `store:${store.id}`,
      name: store.name,
      formattedAddress: store.formattedAddress,
      area: store.area,
      city: store.city,
      citySlug: store.citySlug,
      countryCode: store.countryCode,
      lat: store.lat,
      lng: store.lng,
    });
    setPhone(store.phone);
    setWhatsappPhone(store.whatsappPhone);
    setManagerEmail(store.managerEmail);
    setStaffEmailsText(store.staffEmails.join(", "));
    setBankName("");
    setAccountNumber("");
    setAccountName("");
    setSlotOverride(
      store.maxProductSlotsOverride !== null
        ? String(store.maxProductSlotsOverride)
        : "",
    );
    setOffersDelivery(store.offersDelivery);
    setDeliveryRadiusOverride(
      store.maxDeliveryRadiusKm !== null
        ? String(store.maxDeliveryRadiusKm)
        : "",
    );
    setCustomDeliveryTiers(
      store.deliveryTiersOverride
        ? store.deliveryTiersOverride.map((t) => ({
            maxKm: String(t.maxKm),
            allowanceNaira: String(Math.round(t.allowanceKobo / 100)),
          }))
        : [],
    );
    setActive(store.active);
    setError(null);
    setSuccess(null);
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (!place) {
      setError("Select the store's location using autocomplete.");
      return;
    }

    const staffEmails = staffEmailsText
      .split(/[,\n]/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0);

    const trimmedOverride = slotOverride.trim();
    const maxProductSlotsOverride = trimmedOverride
      ? Number(trimmedOverride)
      : null;

    const trimmedRadius = deliveryRadiusOverride.trim();
    const maxDeliveryRadiusKm = trimmedRadius ? Number(trimmedRadius) : null;

    const deliveryTiersOverride =
      offersDelivery && customDeliveryTiers.length > 0
        ? customDeliveryTiers.map((t) => ({
            maxKm: Number(t.maxKm),
            allowanceKobo: Math.round(Number(t.allowanceNaira) * 100),
          }))
        : null;

    const hasBankUpdate =
      bankName.trim() || accountNumber.trim() || accountName.trim();

    startTransition(async () => {
      const result = await savePartnerStoreAction({
        id: editingId,
        placeId: place.placeId.startsWith("store:") ? undefined : place.placeId,
        name: name.trim(),
        branchName: branchName.trim(),
        city: place.city,
        area: place.area,
        countryCode: place.countryCode,
        formattedAddress: place.formattedAddress,
        lat: place.lat,
        lng: place.lng,
        phone: phone.trim(),
        whatsappPhone: whatsappPhone.trim() || phone.trim(),
        managerEmail: managerEmail.trim(),
        staffEmails,
        bankDetails: hasBankUpdate
          ? {
              bankName: bankName.trim(),
              accountNumber: accountNumber.trim(),
              accountName: accountName.trim(),
            }
          : undefined,
        maxProductSlotsOverride,
        offersDelivery,
        maxDeliveryRadiusKm,
        deliveryTiersOverride,
        active,
      });

      if (!result.ok) {
        setError(result.error);
        return;
      }

      setStores(result.stores);
      setRequests(result.requests);
      setSuccess(
        editingId
          ? `Updated "${result.store?.displayName ?? name}".`
          : `Onboarded "${result.store?.displayName ?? name}".`,
      );
      setFormOpen(false);
    });
  }

  function handleToggle(store: PartnerStoreAdminDto) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await togglePartnerStoreAction(store.id, !store.active);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setStores(result.stores);
      setSuccess(
        result.store?.active
          ? `Enabled ${store.displayName}.`
          : `Disabled ${store.displayName}.`,
      );
    });
  }

  function handleResolveRequest(
    req: GroupedStoreRequestDto,
    status: "onboarded" | "dismissed",
  ) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await resolveStoreRequestAction(
        {
          placeId: req.placeId,
          storeNameNormalized: req.storeNameNormalized,
          areaNormalized: req.areaNormalized,
        },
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

  const activeStoreCount = stores.filter((s) => s.active).length;
  const newApplicationsCount = applications.filter(
    (a) => a.status === "new",
  ).length;
  const totalRequestDemand = requests.reduce((sum, r) => sum + r.count, 0);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredStores = stores.filter((store) => {
    if (statusFilter === "active" && !store.active) return false;
    if (statusFilter === "disabled" && store.active) return false;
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
      {/* Summary KPI Strip */}
      <section className={styles.kpiStrip} aria-label="Store network metrics">
        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Active partner stores</span>
          <strong className={styles.kpiValue}>{activeStoreCount}</strong>
          <span className={styles.kpiMeta}>
            {stores.length} total onboarded ({stores.length - activeStoreCount}{" "}
            disabled)
          </span>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Open store requests</span>
          <strong className={styles.kpiValue}>{requests.length}</strong>
          <span className={styles.kpiMeta}>
            {totalRequestDemand} customer{" "}
            {totalRequestDemand === 1 ? "nomination" : "nominations"}
          </span>
        </article>

        <article className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Discovery &amp; catalogue rules</span>
          <strong className={styles.kpiValue}>
            {discoveryRadiusKm} km · {defaultSlotCap} slots
          </strong>
          <span className={styles.kpiMeta}>
            Configurable globally under Settings
          </span>
        </article>
      </section>

      <div className={styles.toolbar}>
        <div className={styles.tabBar} role="tablist" aria-label="Store views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "stores"}
            className={
              activeTab === "stores" ? styles.tabBtnActive : styles.tabBtn
            }
            onClick={() => setActiveTab("stores")}
          >
            Partner Stores ({stores.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "applications"}
            className={
              activeTab === "applications" ? styles.tabBtnActive : styles.tabBtn
            }
            onClick={() => setActiveTab("applications")}
          >
            Partner Applications ({applications.length}
            {newApplicationsCount > 0 ? ` · ${newApplicationsCount} new` : ""})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "requests"}
            className={
              activeTab === "requests" ? styles.tabBtnActive : styles.tabBtn
            }
            onClick={() => setActiveTab("requests")}
          >
            Store Requests ({requests.length})
          </button>
        </div>

        {!formOpen && (
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => openAdd()}
          >
            + Add partner store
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

      {formOpen && (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <h2 className={styles.cardTitle}>
              {editingId ? "Edit partner store" : "Onboard partner store"}
            </h2>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setFormOpen(false)}
            >
              Cancel
            </button>
          </div>

          <form className={styles.form} onSubmit={handleSubmit}>
            <div className={styles.formSection}>
              <h3 className={styles.formSectionTitle}>
                1. Store identity &amp; location
              </h3>
              <div className={styles.twoCol}>
                <div className={styles.field}>
                  <label htmlFor="store-name" className={styles.label}>
                    Store name
                  </label>
                  <input
                    id="store-name"
                    type="text"
                    required
                    className={styles.input}
                    placeholder="e.g. H-Medix Pharmacy"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="store-branch" className={styles.label}>
                    Branch / area label
                  </label>
                  <input
                    id="store-branch"
                    type="text"
                    className={styles.input}
                    placeholder="e.g. Gwarinpa"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                  />
                </div>
              </div>

              <LocationAutocomplete
                label="Store location (captures coordinates for nearby discovery)"
                placeholder="Search the store's street or neighbourhood..."
                value={place}
                onSelect={setPlace}
              />
            </div>

            <div className={styles.formSection}>
              <h3 className={styles.formSectionTitle}>
                2. Contacts, alerts &amp; staff logins
              </h3>
              <div className={styles.twoCol}>
                <div className={styles.field}>
                  <label htmlFor="store-phone" className={styles.label}>
                    Store phone
                  </label>
                  <input
                    id="store-phone"
                    type="tel"
                    required
                    className={styles.input}
                    placeholder="+2348031234567"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="store-wa" className={styles.label}>
                    WhatsApp alert phone (for Personal Shopper pings)
                  </label>
                  <input
                    id="store-wa"
                    type="tel"
                    required
                    className={styles.input}
                    placeholder="+2348031234567"
                    value={whatsappPhone}
                    onChange={(e) => setWhatsappPhone(e.target.value)}
                  />
                </div>
              </div>

              <div className={styles.twoCol}>
                <div className={styles.field}>
                  <label htmlFor="store-manager" className={styles.label}>
                    Store manager email
                  </label>
                  <input
                    id="store-manager"
                    type="email"
                    required
                    className={styles.input}
                    placeholder="manager@store.com"
                    value={managerEmail}
                    onChange={(e) => setManagerEmail(e.target.value)}
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="store-slots" className={styles.label}>
                    Product slot cap override (optional)
                  </label>
                  <input
                    id="store-slots"
                    type="number"
                    min={1}
                    max={200}
                    className={styles.input}
                    placeholder={`Default (${defaultSlotCap} slots)`}
                    value={slotOverride}
                    onChange={(e) => setSlotOverride(e.target.value)}
                  />
                </div>
              </div>

              <div className={styles.field}>
                <label htmlFor="store-staff" className={styles.label}>
                  Authorized cashier / concierge staff emails (comma-separated)
                </label>
                <input
                  id="store-staff"
                  type="text"
                  className={styles.input}
                  placeholder="cashier1@store.com, rep2@store.com"
                  value={staffEmailsText}
                  onChange={(e) => setStaffEmailsText(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.formSection}>
              <h3 className={styles.formSectionTitle}>
                3. Encrypted payout bank account
              </h3>
              <div className={styles.twoCol}>
                <div className={styles.field}>
                  <label htmlFor="store-bank" className={styles.label}>
                    Payout bank name{" "}
                    {editingId && (
                      <span className={styles.hint}>(leave blank to keep)</span>
                    )}
                  </label>
                  <input
                    id="store-bank"
                    type="text"
                    required={!editingId}
                    className={styles.input}
                    placeholder="e.g. GTBank"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="store-acct-num" className={styles.label}>
                    Account number (AES-256 encrypted)
                  </label>
                  <input
                    id="store-acct-num"
                    type="text"
                    required={!editingId}
                    className={styles.input}
                    placeholder="0123456789"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                  />
                </div>
              </div>

              <div className={styles.field}>
                <label htmlFor="store-acct-name" className={styles.label}>
                  Account name
                </label>
                <input
                  id="store-acct-name"
                  type="text"
                  required={!editingId}
                  className={styles.input}
                  placeholder="H-Medix Pharmacy Ltd"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.formSection}>
              <h3 className={styles.formSectionTitle}>
                4. Store-dispatched delivery (own rider / Bolt / inDrive)
              </h3>

              <label className={styles.toggleRow}>
                <input
                  type="checkbox"
                  className={styles.checkbox}
                  checked={offersDelivery}
                  onChange={(e) => setOffersDelivery(e.target.checked)}
                />
                <span>
                  Offers doorstep delivery (uncheck for walk-in Care Pass only)
                </span>
              </label>

              {offersDelivery && (
                <>
                  <div className={styles.twoCol}>
                    <div className={styles.field}>
                      <label htmlFor="store-del-radius" className={styles.label}>
                        Max delivery radius (km, optional)
                      </label>
                      <input
                        id="store-del-radius"
                        type="number"
                        min={1}
                        max={50}
                        step="0.5"
                        className={styles.input}
                        placeholder={`Default (${discoveryRadiusKm} km)`}
                        value={deliveryRadiusOverride}
                        onChange={(e) =>
                          setDeliveryRadiusOverride(e.target.value)
                        }
                      />
                    </div>

                    <div className={styles.field}>
                      <span className={styles.label}>
                        Custom delivery tiers (optional)
                      </span>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() =>
                            setCustomDeliveryTiers((prev) => [
                              ...prev,
                              {
                                maxKm: prev.length === 0 ? "3" : "6",
                                allowanceNaira:
                                  prev.length === 0 ? "2000" : "3500",
                              },
                            ])
                          }
                        >
                          + Add store tier
                        </button>
                        {customDeliveryTiers.length > 0 && (
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            onClick={() => setCustomDeliveryTiers([])}
                          >
                            Use Gumdrup defaults
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {customDeliveryTiers.length > 0 && (
                    <div className={styles.form} style={{ gap: "10px" }}>
                      {customDeliveryTiers.map((tier, idx) => (
                        <div key={idx} className={styles.twoCol}>
                          <div className={styles.field}>
                            <label
                              htmlFor={`store-tier-km-${idx}`}
                              className={styles.label}
                            >
                              Up to road km
                            </label>
                            <input
                              id={`store-tier-km-${idx}`}
                              type="number"
                              min={1}
                              max={200}
                              required
                              className={styles.input}
                              value={tier.maxKm}
                              onChange={(e) =>
                                setCustomDeliveryTiers((prev) =>
                                  prev.map((t, i) =>
                                    i === idx
                                      ? { ...t, maxKm: e.target.value }
                                      : t,
                                  ),
                                )
                              }
                            />
                          </div>
                          <div className={styles.field}>
                            <label
                              htmlFor={`store-tier-amt-${idx}`}
                              className={styles.label}
                            >
                              Allowance (₦)
                            </label>
                            <div className={styles.actions}>
                              <input
                                id={`store-tier-amt-${idx}`}
                                type="number"
                                min={0}
                                step="100"
                                required
                                className={styles.input}
                                value={tier.allowanceNaira}
                                onChange={(e) =>
                                  setCustomDeliveryTiers((prev) =>
                                    prev.map((t, i) =>
                                      i === idx
                                        ? {
                                            ...t,
                                            allowanceNaira: e.target.value,
                                          }
                                        : t,
                                    ),
                                  )
                                }
                              />
                              <button
                                type="button"
                                className={styles.secondaryBtn}
                                onClick={() =>
                                  setCustomDeliveryTiers((prev) =>
                                    prev.filter((_, i) => i !== idx),
                                  )
                                }
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              <span>Active (visible in nearby partner store discovery)</span>
            </label>

            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={isPending}
              >
                {isPending
                  ? "Saving…"
                  : editingId
                    ? "Save changes"
                    : "Onboard partner store"}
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
              {(["all", "active", "disabled"] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  className={
                    statusFilter === status
                      ? styles.filterBtnActive
                      : styles.filterBtn
                  }
                  onClick={() => setStatusFilter(status)}
                >
                  {status === "all"
                    ? `All (${stores.length})`
                    : status === "active"
                      ? `Active (${activeStoreCount})`
                      : `Disabled (${stores.length - activeStoreCount})`}
                </button>
              ))}
            </div>

            <input
              type="search"
              className={styles.searchInput}
              placeholder="Search store, city, area, or manager email…"
              aria-label="Search partner stores"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          {filteredStores.length === 0 ? (
            <p className={styles.subtitle}>
              No partner stores match this filter.
            </p>
          ) : (
            <>
              <div className={styles.mobileCards}>
                {filteredStores.map((store) => (
                  <article key={store.id} className={styles.requestRow}>
                    <div className={styles.cardTop}>
                      <h3 className={styles.cardTitle}>{store.displayName}</h3>
                      <span
                        className={
                          store.active ? styles.badgeOk : styles.badgeWarn
                        }
                      >
                        {store.active ? "Active" : "Disabled"}
                      </span>
                    </div>

                    <div className={styles.metaList}>
                      <span>{store.formattedAddress}</span>
                      <span>
                        {store.city} · {store.area}
                      </span>
                      <span>
                        Payout: {store.bankName} ••••{store.bankLast4} · Slots:{" "}
                        {store.effectiveSlotLimit} ·{" "}
                        {store.offersDelivery
                          ? `Delivery ≤${store.effectiveDeliveryRadiusKm} km${store.deliveryTiersOverride ? " (custom tiers)" : ""}`
                          : "Walk-in only"}
                      </span>
                      <span>
                        Staff: {store.staffEmails.length} ({store.managerEmail})
                      </span>
                    </div>

                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => openEdit(store)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={isPending}
                        onClick={() => handleToggle(store)}
                      >
                        {store.active ? "Disable" : "Enable"}
                      </button>
                    </div>
                  </article>
                ))}
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Partner store</th>
                      <th>Manager &amp; staff</th>
                      <th>Payout bank</th>
                      <th className={styles.numCell}>Slots</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStores.map((store) => (
                      <tr key={store.id}>
                        <td>
                          <strong>{store.displayName}</strong>
                          <span className={styles.subText}>
                            {store.area}, {store.city} ·{" "}
                            {store.offersDelivery
                              ? `Delivery ≤${store.effectiveDeliveryRadiusKm} km`
                              : "Walk-in only"}
                          </span>
                        </td>
                        <td>
                          {store.managerEmail}
                          <span className={styles.subText}>
                            {store.staffEmails.length} authorized{" "}
                            {store.staffEmails.length === 1
                              ? "login"
                              : "logins"}
                          </span>
                        </td>
                        <td>
                          {store.bankName} ••••{store.bankLast4}
                        </td>
                        <td className={styles.numCell}>
                          {store.effectiveSlotLimit}
                        </td>
                        <td>
                          <span
                            className={
                              store.active ? styles.badgeOk : styles.badgeWarn
                            }
                          >
                            {store.active ? "Active" : "Disabled"}
                          </span>
                        </td>
                        <td>
                          <div className={styles.tableActions}>
                            <button
                              type="button"
                              className={styles.compactBtn}
                              onClick={() => openEdit(store)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className={styles.compactBtn}
                              disabled={isPending}
                              onClick={() => handleToggle(store)}
                            >
                              {store.active ? "Disable" : "Enable"}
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
      )}
    </div>
  );
}
