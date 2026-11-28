"use client";

import { useState, type FormEvent } from "react";
import styles from "@/components/public-pages.module.css";

type StoreType = "pharmacy" | "supermarket" | "health_beauty" | "other";

export function PartnerApplyForm() {
  const [storeName, setStoreName] = useState("");
  const [branchName, setBranchName] = useState("");
  const [storeType, setStoreType] = useState<StoreType>("pharmacy");
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsappPhone, setWhatsappPhone] = useState("");
  const [estimatedSkus, setEstimatedSkus] = useState("10–25 products");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);

    try {
      const response = await fetch("/api/public/partner-applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeName: storeName.trim(),
          branchName: branchName.trim(),
          storeType,
          city: city.trim(),
          area: area.trim(),
          contactName: contactName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          whatsappPhone: whatsappPhone.trim() || phone.trim(),
          estimatedSkus: estimatedSkus.trim() || undefined,
          notes: notes.trim() || undefined,
        }),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        setError(
          payload.error ?? "Could not submit your application right now.",
        );
        return;
      }
      setSuccess(
        payload.message ??
          "Application received! Our partnerships team will reach out within 24 hours.",
      );
      setStoreName("");
      setBranchName("");
      setStoreType("pharmacy");
      setCity("");
      setArea("");
      setContactName("");
      setEmail("");
      setPhone("");
      setWhatsappPhone("");
      setEstimatedSkus("10–25 products");
      setNotes("");
    } catch {
      setError("Network error submitting your application. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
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

      <div className={styles.twoCol}>
        <div className={styles.field}>
          <label htmlFor="pa-store-name" className={styles.label}>
            Store or pharmacy name
          </label>
          <input
            id="pa-store-name"
            type="text"
            required
            maxLength={120}
            placeholder="e.g. H-Medix Pharmacy"
            className={styles.input}
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="pa-branch" className={styles.label}>
            Branch label (optional)
          </label>
          <input
            id="pa-branch"
            type="text"
            maxLength={80}
            placeholder="e.g. Gwarinpa 3rd Avenue"
            className={styles.input}
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
          />
        </div>
      </div>

      <div className={styles.twoCol}>
        <div className={styles.field}>
          <label htmlFor="pa-type" className={styles.label}>
            Store type
          </label>
          <select
            id="pa-type"
            className={styles.input}
            value={storeType}
            onChange={(e) => setStoreType(e.target.value as StoreType)}
          >
            <option value="pharmacy">Pharmacy</option>
            <option value="supermarket">Supermarket / Retail Store</option>
            <option value="health_beauty">Health &amp; Beauty Mart</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div className={styles.field}>
          <label htmlFor="pa-skus" className={styles.label}>
            Care products stocked
          </label>
          <select
            id="pa-skus"
            className={styles.input}
            value={estimatedSkus}
            onChange={(e) => setEstimatedSkus(e.target.value)}
          >
            <option value="10–25 products">10–25 care products</option>
            <option value="25–50 products">25–50 care products</option>
            <option value="50+ products">50+ care products</option>
          </select>
        </div>
      </div>

      <div className={styles.twoCol}>
        <div className={styles.field}>
          <label htmlFor="pa-city" className={styles.label}>
            City
          </label>
          <input
            id="pa-city"
            type="text"
            required
            maxLength={80}
            placeholder="e.g. Abuja or Lagos"
            className={styles.input}
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="pa-area" className={styles.label}>
            Area / neighbourhood
          </label>
          <input
            id="pa-area"
            type="text"
            required
            maxLength={100}
            placeholder="e.g. Wuse II, Gwarinpa, Lekki Phase 1"
            className={styles.input}
            value={area}
            onChange={(e) => setArea(e.target.value)}
          />
        </div>
      </div>

      <div className={styles.twoCol}>
        <div className={styles.field}>
          <label htmlFor="pa-contact" className={styles.label}>
            Contact person
          </label>
          <input
            id="pa-contact"
            type="text"
            required
            maxLength={80}
            placeholder="Store manager or owner name"
            className={styles.input}
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="pa-email" className={styles.label}>
            Business email
          </label>
          <input
            id="pa-email"
            type="email"
            required
            maxLength={254}
            placeholder="manager@yourstore.com"
            className={styles.input}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
      </div>

      <div className={styles.twoCol}>
        <div className={styles.field}>
          <label htmlFor="pa-phone" className={styles.label}>
            Store phone number
          </label>
          <input
            id="pa-phone"
            type="tel"
            required
            maxLength={24}
            placeholder="+2348031234567"
            className={styles.input}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="pa-wa" className={styles.label}>
            WhatsApp alert number (optional)
          </label>
          <input
            id="pa-wa"
            type="tel"
            maxLength={24}
            placeholder="Same as phone if blank"
            className={styles.input}
            value={whatsappPhone}
            onChange={(e) => setWhatsappPhone(e.target.value)}
          />
        </div>
      </div>

      <div className={styles.field}>
        <label htmlFor="pa-notes" className={styles.label}>
          Anything else we should know? (optional)
        </label>
        <textarea
          id="pa-notes"
          maxLength={1500}
          placeholder="Multiple branches, opening hours, or questions about Care Pass or Personal Shopper..."
          className={styles.textarea}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      <div>
        <button
          type="submit"
          className={styles.primaryBtn}
          disabled={submitting}
        >
          {submitting ? "Submitting application…" : "Apply to become a partner"}
        </button>
      </div>
    </form>
  );
}
