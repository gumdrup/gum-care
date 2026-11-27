"use client";

import { useState, type FormEvent } from "react";
import type { SerializedAdminAssignment } from "@/lib/fulfilment/team";
import { formatKobo, koboToNaira, nairaToKobo } from "@/lib/money";
import styles from "../fulfilment.module.css";

interface TeamClientProps {
  initialAdmins: SerializedAdminAssignment[];
  openCities: Array<{ name: string; slug: string }>;
}

export function TeamClient({ initialAdmins, openCities }: TeamClientProps) {
  const [admins, setAdmins] = useState(initialAdmins);
  const [email, setEmail] = useState("");
  const [selectedCities, setSelectedCities] = useState<string[]>(
    openCities[0] ? [openCities[0].name] : [],
  );
  const [zonesText, setZonesText] = useState("");
  const [commissionNaira, setCommissionNaira] = useState("");
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggleCity(cityName: string) {
    setSelectedCities((prev) =>
      prev.includes(cityName)
        ? prev.filter((c) => c !== cityName)
        : [...prev, cityName],
    );
  }

  function loadForEdit(admin: SerializedAdminAssignment) {
    setEmail(admin.email);
    setSelectedCities(admin.cities);
    setZonesText(admin.zones.join(", "));
    setCommissionNaira(
      admin.defaultCommissionKobo !== null
        ? String(koboToNaira(admin.defaultCommissionKobo))
        : "",
    );
    setActive(admin.active);
    setMessage(null);
    setError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);

    const zones = zonesText
      .split(",")
      .map((z) => z.trim())
      .filter((z) => z.length > 0);

    let defaultCommissionKobo: number | null = null;
    if (commissionNaira.trim()) {
      const numeric = Number(commissionNaira.trim());
      if (!Number.isFinite(numeric) || numeric < 0) {
        setError("Commission must be a non-negative naira number.");
        setBusy(false);
        return;
      }
      defaultCommissionKobo = nairaToKobo(numeric);
    }

    try {
      const response = await fetch("/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          cities: selectedCities,
          zones,
          defaultCommissionKobo,
          active,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not save location admin.");
        return;
      }

      const saved = payload.admin as SerializedAdminAssignment;
      setAdmins((prev) => {
        const exists = prev.some((a) => a.email === saved.email);
        return exists
          ? prev.map((a) => (a.email === saved.email ? saved : a))
          : [saved, ...prev];
      });
      setMessage(`Saved location admin ${saved.email}. Changes apply on their next request.`);
      setEmail("");
      setZonesText("");
      setCommissionNaira("");
      setActive(true);
    } catch {
      setError("Network error saving admin.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <h1 className={styles.title}>Location admins</h1>
        <p className={styles.subtitle}>
          Invite location admins by Google email, assign their cities or zones, and
          set their default flat commission per delivered package. Changes take
          effect immediately on their next request.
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

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>Invite or update location admin</h2>
        <form className={styles.form} onSubmit={handleSubmit}>
          <div className={styles.fieldRow}>
            <div className={styles.field}>
              <label htmlFor="admin-email" className={styles.label}>
                Google email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@gmail.com"
                className={styles.input}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="admin-commission" className={styles.label}>
                Default flat commission (₦, optional)
              </label>
              <input
                id="admin-commission"
                type="number"
                min="0"
                step="50"
                value={commissionNaira}
                onChange={(e) => setCommissionNaira(e.target.value)}
                placeholder="Uses global setting if blank"
                className={styles.input}
              />
            </div>
          </div>

          <div className={styles.field}>
            <span className={styles.label}>Assigned open cities</span>
            <div className={styles.checkGrid}>
              {openCities.map((city) => (
                <label key={city.slug} className={styles.checkChip}>
                  <input
                    type="checkbox"
                    checked={selectedCities.includes(city.name)}
                    onChange={() => toggleCity(city.name)}
                  />
                  <span>{city.name}</span>
                </label>
              ))}
            </div>
          </div>

          <div className={styles.field}>
            <label htmlFor="admin-zones" className={styles.label}>
              Specific zones (optional, comma-separated)
            </label>
            <input
              id="admin-zones"
              type="text"
              value={zonesText}
              onChange={(e) => setZonesText(e.target.value)}
              placeholder="Leave blank for all zones in assigned cities"
              className={styles.input}
            />
          </div>

          <label className={styles.checkChip}>
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
            />
            <span>Active access</span>
          </label>

          <button type="submit" className={styles.primaryBtn} disabled={busy}>
            {busy ? "Saving…" : "Save location admin"}
          </button>
        </form>
      </section>

      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>Team ({admins.length})</h2>
        {admins.length === 0 ? (
          <div className={styles.card}>
            <p className={styles.muted}>No location admins invited yet.</p>
          </div>
        ) : (
          <div className={styles.gridCards}>
            {admins.map((admin) => (
              <article key={admin.email} className={styles.card}>
                <div className={styles.cardTop}>
                  <h3 className={styles.cardTitle}>{admin.email}</h3>
                  <span
                    className={admin.active ? styles.badgeOk : styles.badgeNeutral}
                  >
                    {admin.active ? "Active" : "Disabled"}
                  </span>
                </div>
                <p className={styles.muted}>
                  Cities: <strong>{admin.cities.join(", ") || "None"}</strong>
                </p>
                {admin.zones.length > 0 && (
                  <p className={styles.muted}>Zones: {admin.zones.join(", ")}</p>
                )}
                <p className={styles.muted}>
                  Commission:{" "}
                  {admin.defaultCommissionKobo !== null
                    ? formatKobo(admin.defaultCommissionKobo)
                    : "Global default"}
                </p>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => loadForEdit(admin)}
                >
                  Edit assignment
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
