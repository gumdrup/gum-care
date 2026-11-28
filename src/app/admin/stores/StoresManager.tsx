"use client";

import { useState, useTransition, type FormEvent } from "react";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import type { ResolvedPlace } from "@/lib/location/places";
import type {
  GroupedStoreRequestDto,
  PartnerStoreAdminDto,
} from "@/lib/stores/service";
import {
  resolveStoreRequestAction,
  savePartnerStoreAction,
  togglePartnerStoreAction,
} from "./actions";
import styles from "./stores.module.css";

interface StoresManagerProps {
  initialStores: PartnerStoreAdminDto[];
  initialRequests: GroupedStoreRequestDto[];
  defaultSlotCap: number;
  discoveryRadiusKm: number;
}

export function StoresManager({
  initialStores,
  initialRequests,
  defaultSlotCap,
  discoveryRadiusKm,
}: StoresManagerProps) {
  const [stores, setStores] = useState<PartnerStoreAdminDto[]>(initialStores);
  const [requests, setRequests] =
    useState<GroupedStoreRequestDto[]>(initialRequests);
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
    setActive(true);
    setError(null);
    setSuccess(null);
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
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

  return (
    <div className={styles.wrapper}>
      <div className={styles.toolbar}>
        <p className={styles.subtitle}>
          {stores.length} partner {stores.length === 1 ? "store" : "stores"} ·
          Discovery radius: {discoveryRadiusKm} km · Default product slots:{" "}
          {defaultSlotCap}
        </p>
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
              label="Store location (autocomplete captures coordinates for nearby discovery)"
              placeholder="Search the store's street or neighbourhood..."
              value={place}
              onSelect={setPlace}
            />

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

      {requests.length > 0 && (
        <section className={styles.card}>
          <div className={styles.cardTop}>
            <div>
              <h2 className={styles.cardTitle}>
                Requested partner stores ({requests.length})
              </h2>
              <p className={styles.hint}>
                Submitted by women during onboarding and basket setup — collated
                by store &amp; area to guide your next partnerships.
              </p>
            </div>
          </div>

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
                  <div className={styles.metaList}>
                    <span>{req.formattedAddress}</span>
                  </div>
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
        </section>
      )}

      <div className={styles.grid}>
        {stores.map((store) => (
          <article key={store.id} className={styles.itemCard}>
            <div className={styles.cardTop}>
              <h3 className={styles.cardTitle}>{store.displayName}</h3>
              <span
                className={store.active ? styles.badgeOk : styles.badgeWarn}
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
                Payout: {store.bankName} ••••{store.bankLast4}
              </span>
              <span>
                Product slots: {store.effectiveSlotLimit}
                {store.maxProductSlotsOverride !== null
                  ? " (store override)"
                  : " (global default)"}
              </span>
              <span>
                Staff logins: {store.staffEmails.length} ({store.managerEmail})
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
    </div>
  );
}
