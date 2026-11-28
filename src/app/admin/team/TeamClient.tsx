"use client";

import { useState, type FormEvent } from "react";
import type { SerializedAdminAssignment } from "@/lib/fulfilment/team";
import styles from "../fulfilment.module.css";

interface TeamClientProps {
  initialAdmins: SerializedAdminAssignment[];
}

export function TeamClient({ initialAdmins }: TeamClientProps) {
  const [admins, setAdmins] = useState(initialAdmins);
  const [email, setEmail] = useState("");
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function loadForEdit(admin: SerializedAdminAssignment) {
    setEmail(admin.email);
    setActive(admin.active);
    setMessage(null);
    setError(null);
  }

  async function saveStaff(targetEmail: string, nextActive: boolean) {
    setBusy(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch("/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: targetEmail,
          cities: [],
          zones: [],
          active: nextActive,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not save support staff member.");
        return;
      }

      const saved = payload.admin as SerializedAdminAssignment;
      setAdmins((prev) => {
        const exists = prev.some((a) => a.email === saved.email);
        return exists
          ? prev.map((a) => (a.email === saved.email ? saved : a))
          : [saved, ...prev];
      });
      setMessage(
        saved.active
          ? `Saved support staff access for ${saved.email}. Changes apply on their next request.`
          : `Disabled support staff access for ${saved.email}.`,
      );
      setEmail("");
      setActive(true);
    } catch {
      setError("Network error saving support staff member.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await saveStaff(email, active);
  }

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <h1 className={styles.title}>Support Team</h1>
        <p className={styles.subtitle}>
          Invite Gumdrup support staff by Google email. Support staff can help
          review submitted partner store products and handle customer refunds —
          without access to payouts, bank accounts, or platform settings.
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
        <h2 className={styles.sectionTitle}>Invite or update support staff</h2>
        <form className={styles.form} onSubmit={handleSubmit}>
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
              placeholder="support@gmail.com"
              className={styles.input}
            />
          </div>

          <label className={styles.checkChip}>
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
            />
            <span>Active support access</span>
          </label>

          <button type="submit" className={styles.primaryBtn} disabled={busy}>
            {busy ? "Saving…" : "Save support staff"}
          </button>
        </form>
      </section>

      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>Support staff ({admins.length})</h2>
        {admins.length === 0 ? (
          <div className={styles.card}>
            <p className={styles.muted}>No support staff invited yet.</p>
          </div>
        ) : (
          <div className={styles.gridCards}>
            {admins.map((admin) => (
              <article key={admin.email} className={styles.card}>
                <div className={styles.cardTop}>
                  <h3 className={styles.cardTitle}>{admin.email}</h3>
                  <span
                    className={
                      admin.active ? styles.badgeOk : styles.badgeNeutral
                    }
                  >
                    {admin.active ? "Active" : "Disabled"}
                  </span>
                </div>
                <p className={styles.muted}>
                  Role: <strong>Support staff</strong> (Product Review &amp;
                  Refunds)
                </p>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={busy}
                    onClick={() => saveStaff(admin.email, !admin.active)}
                  >
                    {admin.active ? "Disable access" : "Re-enable access"}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => loadForEdit(admin)}
                  >
                    Edit
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
