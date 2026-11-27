"use client";

import { useState, type FormEvent } from "react";
import type { AdminCityRow } from "@/lib/fulfilment/cities-admin";
import styles from "../fulfilment.module.css";

interface CitiesClientProps {
  initialCities: AdminCityRow[];
}

export function CitiesClient({ initialCities }: CitiesClientProps) {
  const [cities, setCities] = useState(initialCities);
  const [name, setName] = useState("");
  const [countryCode, setCountryCode] = useState("NG");
  const [countryName, setCountryName] = useState("Nigeria");
  const [isOpen, setIsOpen] = useState(true);
  const [notifyWaitlist, setNotifyWaitlist] = useState(true);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function saveCity(payload: {
    name: string;
    countryCode: string;
    countryName: string;
    isOpen: boolean;
    notifyWaitlist: boolean;
  }) {
    setBusySlug(payload.name);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/admin/cities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Could not update city.");
        return;
      }

      const refreshed = await fetch("/api/admin/cities");
      if (refreshed.ok) {
        const next = await refreshed.json();
        setCities(next.cities ?? []);
      }
      const notifiedSuffix =
        data.notifiedCount > 0
          ? ` Emailed ${data.notifiedCount} waitlisted ${data.notifiedCount === 1 ? "person" : "people"}.`
          : "";
      setMessage(
        `${payload.name} is now ${payload.isOpen ? "open" : "closed"}.${notifiedSuffix}`,
      );
      setName("");
    } catch {
      setError("Network error updating city.");
    } finally {
      setBusySlug(null);
    }
  }

  async function handleAddCity(event: FormEvent) {
    event.preventDefault();
    await saveCity({
      name: name.trim(),
      countryCode: countryCode.trim().toUpperCase(),
      countryName: countryName.trim(),
      isOpen,
      notifyWaitlist,
    });
  }

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <h1 className={styles.title}>Cities &amp; waitlist</h1>
        <p className={styles.subtitle}>
          Open or close cities with no redeploy. Opening a city lets new women there
          create a list immediately and optionally emails everyone on its waitlist.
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
        <h2 className={styles.sectionTitle}>Add a city</h2>
        <form className={styles.form} onSubmit={handleAddCity}>
          <div className={styles.fieldRow}>
            <div className={styles.field}>
              <label htmlFor="city-name" className={styles.label}>
                City name
              </label>
              <input
                id="city-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Ibadan"
                className={styles.input}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="country-name" className={styles.label}>
                Country
              </label>
              <input
                id="country-name"
                type="text"
                required
                value={countryName}
                onChange={(e) => setCountryName(e.target.value)}
                className={styles.input}
              />
            </div>
          </div>

          <div className={styles.fieldRow}>
            <div className={styles.field}>
              <label htmlFor="country-code" className={styles.label}>
                Country code
              </label>
              <input
                id="country-code"
                type="text"
                required
                maxLength={3}
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                className={styles.input}
              />
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Initial status</span>
              <label className={styles.checkChip}>
                <input
                  type="checkbox"
                  checked={isOpen}
                  onChange={(e) => setIsOpen(e.target.checked)}
                />
                <span>Open immediately</span>
              </label>
            </div>
          </div>

          <label className={styles.checkChip}>
            <input
              type="checkbox"
              checked={notifyWaitlist}
              onChange={(e) => setNotifyWaitlist(e.target.checked)}
            />
            <span>Email waitlist when opening a city</span>
          </label>

          <button
            type="submit"
            className={styles.primaryBtn}
            disabled={busySlug !== null}
          >
            {busySlug ? "Saving…" : "Save city"}
          </button>
        </form>
      </section>

      <section className={styles.gridCards}>
        {cities.map((city) => (
          <article key={city.slug} className={styles.card}>
            <div className={styles.cardTop}>
              <div>
                <h3 className={styles.cardTitle}>{city.name}</h3>
                <p className={styles.muted}>
                  {city.countryName} ({city.countryCode})
                </p>
              </div>
              <span className={city.isOpen ? styles.badgeOk : styles.badgeNeutral}>
                {city.isOpen ? "Open" : "Closed"}
              </span>
            </div>

            <p className={styles.muted}>
              Waitlist: <strong>{city.waitlistCount}</strong>{" "}
              {city.waitlistCount === 1 ? "person" : "people"}
            </p>

            <button
              type="button"
              className={city.isOpen ? styles.secondaryBtn : styles.primaryBtn}
              disabled={busySlug === city.name}
              onClick={() =>
                saveCity({
                  name: city.name,
                  countryCode: city.countryCode,
                  countryName: city.countryName,
                  isOpen: !city.isOpen,
                  notifyWaitlist: !city.isOpen && notifyWaitlist,
                })
              }
            >
              {busySlug === city.name
                ? "Updating…"
                : city.isOpen
                  ? "Close city"
                  : city.waitlistCount > 0 && notifyWaitlist
                    ? `Open city & email ${city.waitlistCount} waitlisted`
                    : "Open city"}
            </button>
          </article>
        ))}
      </section>
    </div>
  );
}
