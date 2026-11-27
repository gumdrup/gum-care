"use client";

import { useState, type FormEvent } from "react";
import { makeBrandSupplyKey } from "@/lib/catalogue/brands";
import type { SerializedCatalogueProduct } from "@/lib/catalogue/service";
import type { VendorSummaryDto } from "@/lib/fulfilment/vendors";
import { koboToNaira, nairaToKobo } from "@/lib/money";
import styles from "../fulfilment.module.css";

interface VendorsClientProps {
  initialVendors: VendorSummaryDto[];
  catalogue: SerializedCatalogueProduct[];
  allowedCities: Array<{ name: string; slug: string }>;
}

export function VendorsClient({
  initialVendors,
  catalogue,
  allowedCities,
}: VendorsClientProps) {
  const [vendors, setVendors] = useState(initialVendors);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [city, setCity] = useState(allowedCities[0]?.name ?? "");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [pricesNaira, setPricesNaira] = useState<Record<string, string>>({});
  const [suppliedKeys, setSuppliedKeys] = useState<Record<string, boolean>>({});
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function resetForm() {
    setEditingId(null);
    setCity(allowedCities[0]?.name ?? "");
    setName("");
    setAddress("");
    setPhone("");
    setBankName("");
    setAccountNumber("");
    setAccountName("");
    setPricesNaira({});
    setSuppliedKeys({});
    setActive(true);
    setFormOpen(false);
  }

  function openAddForm() {
    setEditingId(null);
    setCity(allowedCities[0]?.name ?? "");
    setName("");
    setAddress("");
    setPhone("");
    setBankName("");
    setAccountNumber("");
    setAccountName("");
    setPricesNaira({});
    setSuppliedKeys({});
    setActive(true);
    setMessage(null);
    setError(null);
    setFormOpen(true);
  }

  function startEdit(vendor: VendorSummaryDto) {
    setEditingId(vendor.id);
    setCity(vendor.city);
    setName(vendor.name);
    setAddress(vendor.address);
    setPhone(vendor.phone);
    setBankName("");
    setAccountNumber("");
    setAccountName("");
    setActive(vendor.active);
    const nextPrices: Record<string, string> = {};
    const nextSupplied: Record<string, boolean> = {};
    for (const [supplyKey, kobo] of Object.entries(vendor.itemPricesKobo)) {
      nextPrices[supplyKey] = String(koboToNaira(kobo));
      nextSupplied[supplyKey] = true;
    }
    setPricesNaira(nextPrices);
    setSuppliedKeys(nextSupplied);
    setMessage(null);
    setError(null);
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function toggleSupplyKey(key: string, checked: boolean) {
    setSuppliedKeys((prev) => ({ ...prev, [key]: checked }));
    if (!checked) {
      setPricesNaira((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
    }
  }

  function updateSupplyPrice(key: string, rawValue: string) {
    setPricesNaira((prev) => ({ ...prev, [key]: rawValue }));
    if (rawValue.trim().length > 0) {
      setSuppliedKeys((prev) => ({ ...prev, [key]: true }));
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);

    const itemPricesKobo: Record<string, number> = {};
    for (const [supplyKey, raw] of Object.entries(pricesNaira)) {
      const trimmed = raw.trim();
      const isTicked = Boolean(suppliedKeys[supplyKey]);
      if (!isTicked && !trimmed) continue;
      const numeric = Number(trimmed);
      if (!trimmed || !Number.isFinite(numeric) || numeric < 1) {
        setError("Enter a positive Naira cost for every ticked item or brand.");
        setBusy(false);
        return;
      }
      itemPricesKobo[supplyKey] = nairaToKobo(numeric);
    }
    for (const [supplyKey, ticked] of Object.entries(suppliedKeys)) {
      if (ticked && itemPricesKobo[supplyKey] === undefined) {
        setError("Enter a positive Naira cost for every ticked item or brand.");
        setBusy(false);
        return;
      }
    }

    const hasAnyBankInput =
      bankName.trim() || accountNumber.trim() || accountName.trim();
    const bankDetails = hasAnyBankInput
      ? {
          bankName: bankName.trim(),
          accountNumber: accountNumber.trim(),
          accountName: accountName.trim(),
        }
      : undefined;

    try {
      const response = await fetch("/api/admin/vendors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingId ?? undefined,
          city,
          name,
          address,
          phone,
          bankDetails,
          itemPricesKobo,
          active,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not save vendor.");
        return;
      }

      const saved = payload.vendor as VendorSummaryDto;
      setVendors((prev) => {
        const exists = prev.some((v) => v.id === saved.id);
        return exists
          ? prev.map((v) => (v.id === saved.id ? saved : v))
          : [saved, ...prev];
      });
      setMessage(
        editingId
          ? `Updated ${saved.name}. Bank details stay encrypted.`
          : `Added ${saved.name}. Bank details encrypted (••••${saved.bankLast4}).`,
      );
      resetForm();
    } catch {
      setError("Network error saving vendor.");
    } finally {
      setBusy(false);
    }
  }

  const editingVendor = editingId
    ? vendors.find((v) => v.id === editingId) ?? null
    : null;

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <h1 className={styles.title}>Vendors</h1>
        <p className={styles.subtitle}>
          Manage your city vendors and their agreed prices per catalogue item. Bank
          details are encrypted at rest and write-only once saved.
        </p>
      </header>

      {message && (
        <p className={styles.bannerOk} role="status">
          {message}
        </p>
      )}
      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}

      {formOpen && (
        <section className={styles.card} aria-labelledby="vendor-form-heading">
          <div className={styles.cardTop}>
            <h2 id="vendor-form-heading" className={styles.sectionTitle}>
              {editingId ? `Edit ${editingVendor?.name ?? "vendor"}` : "Add a vendor"}
            </h2>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={busy}
              onClick={resetForm}
            >
              Close
            </button>
          </div>

          {allowedCities.length === 0 ? (
            <p className={styles.muted}>
              No open cities are assigned to your account yet. Ask root admin to assign
              a city.
            </p>
          ) : (
            <form className={styles.form} onSubmit={handleSubmit}>
            <div className={styles.fieldRow}>
              <div className={styles.field}>
                <label htmlFor="vendor-city" className={styles.label}>
                  City
                </label>
                <select
                  id="vendor-city"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className={styles.select}
                >
                  {allowedCities.map((c) => (
                    <option key={c.slug} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.field}>
                <label htmlFor="vendor-name" className={styles.label}>
                  Vendor name
                </label>
                <input
                  id="vendor-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Maitama Care Store"
                  className={styles.input}
                />
              </div>
            </div>

            <div className={styles.fieldRow}>
              <div className={styles.field}>
                <label htmlFor="vendor-phone" className={styles.label}>
                  WhatsApp phone
                </label>
                <input
                  id="vendor-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+2348031234567"
                  className={styles.input}
                />
              </div>

              <div className={styles.field}>
                <label htmlFor="vendor-address" className={styles.label}>
                  Store address
                </label>
                <input
                  id="vendor-address"
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Shop address"
                  className={styles.input}
                />
              </div>
            </div>

            <div className={styles.innerBox}>
              <strong className={styles.label}>
                Bank details (encrypted, write-only)
              </strong>
              {editingVendor && (
                <p className={styles.muted}>
                  Current saved bank: {editingVendor.bankName} ••••
                  {editingVendor.bankLast4}. Leave blank to keep unchanged, or fill
                  all three fields to replace.
                </p>
              )}
              <div className={styles.fieldRow}>
                <div className={styles.field}>
                  <label htmlFor="bank-name" className={styles.label}>
                    Bank name
                  </label>
                  <input
                    id="bank-name"
                    type="text"
                    required={!editingId}
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g. GTBank"
                    className={styles.input}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="account-number" className={styles.label}>
                    Account number
                  </label>
                  <input
                    id="account-number"
                    type="text"
                    inputMode="numeric"
                    required={!editingId}
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    placeholder="10-digit NUBAN"
                    className={styles.input}
                  />
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor="account-name" className={styles.label}>
                  Account name
                </label>
                <input
                  id="account-name"
                  type="text"
                  required={!editingId}
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="Registered account name"
                  className={styles.input}
                />
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>
                Catalogue items &amp; brands this vendor supplies (cost in ₦)
              </span>
              <p className={styles.muted}>
                Tick the items or specific brands this vendor carries and enter
                their agreed cost. An item or brand only shows in a city when at
                least one active vendor supplies it.
              </p>
              <div className={styles.vendorSupplyStack}>
                {catalogue.map((product) => {
                  const activeBrands = (product.brands ?? []).filter(
                    (b) => b.active,
                  );

                  if (activeBrands.length > 0) {
                    return (
                      <div key={product.id} className={styles.brandSupplyGroup}>
                        <strong className={styles.label}>
                          {product.name} (pick stocked brands)
                        </strong>
                        <div className={styles.priceGrid}>
                          {activeBrands.map((brand) => {
                            const supplyKey = makeBrandSupplyKey(
                              product.id,
                              brand.id,
                            );
                            const isChecked = Boolean(suppliedKeys[supplyKey]);
                            return (
                              <div key={supplyKey} className={styles.priceItem}>
                                <label className={styles.priceCheckLabel}>
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={(e) =>
                                      toggleSupplyKey(
                                        supplyKey,
                                        e.target.checked,
                                      )
                                    }
                                  />
                                  <span>{brand.name}</span>
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="50"
                                  placeholder="₦ cost"
                                  aria-label={`${product.name} ${brand.name} vendor cost`}
                                  value={pricesNaira[supplyKey] ?? ""}
                                  onChange={(e) =>
                                    updateSupplyPrice(supplyKey, e.target.value)
                                  }
                                  className={styles.priceInput}
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  }

                  const isChecked = Boolean(suppliedKeys[product.id]);
                  return (
                    <div key={product.id} className={styles.priceItem}>
                      <label className={styles.priceCheckLabel}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) =>
                            toggleSupplyKey(product.id, e.target.checked)
                          }
                        />
                        <span>{product.name}</span>
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="50"
                        placeholder="₦ cost"
                        aria-label={`${product.name} vendor cost`}
                        value={pricesNaira[product.id] ?? ""}
                        onChange={(e) =>
                          updateSupplyPrice(product.id, e.target.value)
                        }
                        className={styles.priceInput}
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <label className={styles.checkChip}>
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              <span>Active vendor</span>
            </label>

              <div className={styles.actionGroup}>
                <button type="submit" className={styles.primaryBtn} disabled={busy}>
                  {busy ? "Saving…" : editingId ? "Save vendor changes" : "Add vendor"}
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={busy}
                  onClick={resetForm}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      <section className={styles.stack}>
        <div className={styles.cardTop}>
          <h2 className={styles.sectionTitle}>Saved vendors ({vendors.length})</h2>
          {!formOpen && (
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={openAddForm}
            >
              + Add vendor
            </button>
          )}
        </div>
        {vendors.length === 0 ? (
          <div className={styles.card}>
            <p className={styles.muted}>No vendors added yet.</p>
          </div>
        ) : (
          <div className={styles.gridCards}>
            {vendors.map((v) => (
              <article key={v.id} className={styles.card}>
                <div className={styles.cardTop}>
                  <h3 className={styles.cardTitle}>{v.name}</h3>
                  <span className={v.active ? styles.badgeOk : styles.badgeNeutral}>
                    {v.active ? "Active" : "Paused"}
                  </span>
                </div>
                <p className={styles.muted}>
                  {v.city} · {v.phone}
                </p>
                <p className={styles.muted}>{v.address}</p>
                <p className={styles.muted}>
                  Bank: {v.bankName} ••••{v.bankLast4} ·{" "}
                  {Object.keys(v.itemPricesKobo).length} items supplied
                </p>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => startEdit(v)}
                >
                  Edit vendor
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
