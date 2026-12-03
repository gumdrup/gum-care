"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import type { ProductRequestDto } from "@/lib/stores/product-requests";
import styles from "./my-list.module.css";

interface ProductRequestBoxProps {
  storeId: string;
  storeName: string;
}

const STATUS_LABEL: Record<ProductRequestDto["status"], string> = {
  open: "Reviewing",
  added: "Added to catalogue",
  declined: "Could not source",
};

export function ProductRequestBox({ storeId, storeName }: ProductRequestBoxProps) {
  const [open, setOpen] = useState(false);
  const [productName, setProductName] = useState("");
  const [brandName, setBrandName] = useState("");
  const [notes, setNotes] = useState("");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [myRequests, setMyRequests] = useState<ProductRequestDto[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/me/product-requests?storeId=${encodeURIComponent(storeId)}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { requests?: ProductRequestDto[] } | null) => {
        if (!cancelled && data?.requests) setMyRequests(data.requests);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  async function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingPhoto(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/me/product-requests/upload", {
        method: "POST",
        body: form,
      });
      const data = (await res.json()) as { ok?: boolean; url?: string; error?: string };
      if (!res.ok || !data.url) {
        setError(data.error ?? "Could not upload that photo.");
        return;
      }
      setPhotoUrl(data.url);
    } catch {
      setError("Network error while uploading photo.");
    } finally {
      setUploadingPhoto(false);
      event.target.value = "";
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/me/product-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId,
          productName,
          brandName: brandName.trim() || null,
          notes: notes.trim() || null,
          referenceUrl: referenceUrl.trim() || null,
          photoUrl,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        request?: ProductRequestDto;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.request) {
        setError(data.error ?? "Could not submit your request right now.");
        return;
      }
      setMyRequests((prev) => [data.request!, ...prev]);
      setProductName("");
      setBrandName("");
      setNotes("");
      setReferenceUrl("");
      setPhotoUrl(null);
      setOpen(false);
      setSuccess(
        `Requested "${data.request.productName}". We'll email and WhatsApp you as soon as we source it and add it to ${storeName}!`,
      );
    } catch {
      setError("Network error submitting your request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        marginTop: "18px",
        padding: "16px",
        borderRadius: "8px",
        backgroundColor: "var(--color-panel)",
        display: "flex",
        flexDirection: "column",
        gap: "12px",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "10px",
        }}
      >
        <div>
          <strong style={{ display: "block", fontSize: "0.95rem" }}>
            Can&apos;t find a product you use?
          </strong>
          <span className={styles.hint}>
            Request it with a link or photo — once we source it for {storeName},
            we&apos;ll add it to the catalogue and notify you.
          </span>
        </div>
        <button
          type="button"
          className={open ? styles.secondaryButton : styles.primaryButton}
          onClick={() => {
            setOpen((prev) => !prev);
            setError(null);
            setSuccess(null);
          }}
        >
          {open ? "Close" : "Request a product"}
        </button>
      </div>

      {success && (
        <div role="status" className={styles.bannerSuccess}>
          {success}
        </div>
      )}

      {error && (
        <div role="alert" className={styles.bannerWarning}>
          {error}
        </div>
      )}

      {open && (
        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", gap: "10px" }}
        >
          <div style={{ display: "grid", gap: "10px", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
            <label className={styles.field}>
              <span className={styles.label}>Product name *</span>
              <input
                type="text"
                className={styles.input}
                required
                placeholder="e.g. CeraVe Foaming Facial Cleanser 236ml"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                disabled={submitting}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Brand (optional)</span>
              <input
                type="text"
                className={styles.input}
                placeholder="e.g. CeraVe"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                disabled={submitting}
              />
            </label>
          </div>

          <label className={styles.field}>
            <span className={styles.label}>Product link / URL (optional)</span>
            <input
              type="url"
              className={styles.input}
              placeholder="https://..."
              value={referenceUrl}
              onChange={(e) => setReferenceUrl(e.target.value)}
              disabled={submitting}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Size, shade, or notes (optional)</span>
            <textarea
              className={styles.input}
              rows={2}
              placeholder="Any details that help us source the exact product"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={submitting}
            />
          </label>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px" }}>
            <label className={styles.secondaryButton} style={{ cursor: "pointer" }}>
              {uploadingPhoto ? "Uploading photo…" : photoUrl ? "Change photo" : "Attach photo (optional)"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePhotoChange}
                disabled={uploadingPhoto || submitting}
                style={{ display: "none" }}
              />
            </label>
            {photoUrl && (
              <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photoUrl}
                  alt="Requested product preview"
                  style={{ width: 44, height: 44, objectFit: "cover", borderRadius: 4 }}
                />
                <button
                  type="button"
                  className={styles.catalogueClearLink}
                  onClick={() => setPhotoUrl(null)}
                >
                  Remove photo
                </button>
              </div>
            )}
          </div>

          <div className={styles.rowActions}>
            <button
              type="submit"
              className={styles.primaryButton}
              disabled={submitting || uploadingPhoto || productName.trim().length < 2}
            >
              {submitting ? "Sending request…" : "Submit product request"}
            </button>
          </div>
        </form>
      )}

      {myRequests.length > 0 && (
        <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "10px" }}>
          <span className={styles.hint} style={{ fontWeight: 600, display: "block", marginBottom: "6px" }}>
            Your product requests for {storeName}
          </span>
          <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "0.86rem", display: "flex", flexDirection: "column", gap: "4px" }}>
            {myRequests.slice(0, 5).map((r) => (
              <li key={r.id}>
                <strong>{r.productName}</strong>
                {r.brandName ? ` (${r.brandName})` : ""} —{" "}
                <span>{STATUS_LABEL[r.status]}</span>
                {r.adminNote ? ` (${r.adminNote})` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
