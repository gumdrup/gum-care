"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { FulfilmentStatus } from "@/lib/db/collections";
import type { PackageDetailDto } from "@/lib/fulfilment/service";
import type { VendorSummaryDto } from "@/lib/fulfilment/vendors";
import { formatKobo, koboToNaira, nairaToKobo } from "@/lib/money";
import styles from "../../fulfilment.module.css";

interface PackageDetailClientProps {
  initialPackage: PackageDetailDto;
  vendors: VendorSummaryDto[];
  actorRole: "root" | "location_admin";
}

const STATUS_LABELS: Record<FulfilmentStatus, string> = {
  collecting: "Collecting",
  open: "Open",
  claimed: "Claimed",
  vendor_assigned: "Vendor assigned",
  vendor_paid: "Vendor paid",
  packed: "Packed",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  failed: "Failed",
};

export function PackageDetailClient({
  initialPackage,
  vendors,
  actorRole,
}: PackageDetailClientProps) {
  const [pkg, setPkg] = useState(initialPackage);
  const [selectedVendorId, setSelectedVendorId] = useState(
    initialPackage.vendorId ?? vendors[0]?.id ?? "",
  );
  const [failureReason, setFailureReason] = useState("");
  const [showFailForm, setShowFailForm] = useState(false);
  const [overrideNaira, setOverrideNaira] = useState(
    initialPackage.effectiveCommissionKobo !== null
      ? String(koboToNaira(initialPackage.effectiveCommissionKobo))
      : "",
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runAction(body: Record<string, unknown>, okMessage: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/packages/${pkg.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Action could not be completed.");
        return;
      }
      if (payload.package) {
        setPkg(payload.package as PackageDetailDto);
      }
      setNotice(okMessage);
      setShowFailForm(false);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignVendor(event: FormEvent) {
    event.preventDefault();
    if (!selectedVendorId) {
      setError("Select a vendor first.");
      return;
    }
    await runAction(
      { action: "assign_vendor", vendorId: selectedVendorId },
      "Vendor assigned and payable created.",
    );
  }

  async function handleOverrideCommission(event: FormEvent) {
    event.preventDefault();
    const numeric = Number(overrideNaira);
    if (!Number.isFinite(numeric) || numeric < 0) {
      setError("Enter a valid naira amount.");
      return;
    }
    await runAction(
      { action: "override_commission", commissionKobo: nairaToKobo(numeric) },
      "Package commission override saved.",
    );
  }

  const status = pkg.fulfilmentStatus;

  return (
    <div className={styles.stack}>
      <Link href="/admin/packages" className={styles.backLink}>
        ← Back to queue
      </Link>

      <section className={styles.card}>
        <div className={styles.cardTop}>
          <span
            className={
              status === "delivered" || status === "vendor_paid"
                ? styles.badgeOk
                : status === "failed" || status === "open"
                  ? styles.badgeWarn
                  : styles.badgeNeutral
            }
          >
            {STATUS_LABELS[status]}
          </span>
          <span className={styles.muted}>Deliver by {pkg.shipDate}</span>
        </div>

        <h1 className={styles.title}>
          {pkg.city} · {pkg.zone}
        </h1>

        <p className={styles.muted}>
          Package <span className={styles.mono}>#{pkg.id.slice(-8)}</span>
          {pkg.claimedByEmail ? ` · Claimed by ${pkg.claimedByEmail}` : ""}
          {pkg.effectiveCommissionKobo !== null
            ? ` · Commission: ${formatKobo(pkg.effectiveCommissionKobo)}`
            : ""}
        </p>

        {pkg.failureReason && (
          <p className={styles.bannerWarn}>Failure reason: {pkg.failureReason}</p>
        )}

        {notice && (
          <p className={styles.bannerOk} role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className={styles.bannerWarn} role="alert">
            {error}
          </p>
        )}

        {pkg.canClaim && (
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={busy}
            onClick={() =>
              runAction({ action: "claim" }, "Package claimed — delivery details unlocked.")
            }
          >
            {busy ? "Claiming…" : "Claim package"}
          </button>
        )}
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>Items in this package</h2>
        <ul className={styles.rowList}>
          {pkg.items.map((item) => (
            <li key={item.productId} className={styles.rowItem}>
              <span>{item.name}</span>
              <strong>×{item.quantity}</strong>
            </li>
          ))}
        </ul>

        {pkg.notes.length > 0 && (
          <div className={styles.innerBox}>
            <strong className={styles.label}>Gift card notes</strong>
            {pkg.notes.map((note, idx) => (
              <p key={idx} className={styles.muted}>
                &ldquo;{note}&rdquo;
              </p>
            ))}
          </div>
        )}
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>Delivery details</h2>
        {pkg.deliveryAccess.visible && pkg.deliveryAccess.address ? (
          <div className={styles.innerBox}>
            <p className={styles.cardTitle}>
              {pkg.deliveryAccess.recipientName ?? "Recipient"}
            </p>
            <p className={styles.muted}>{pkg.deliveryAccess.recipientPhone}</p>
            <p className={styles.muted}>
              {pkg.deliveryAccess.address.street}, {pkg.deliveryAccess.address.area}
            </p>
            {pkg.deliveryAccess.address.landmark && (
              <p className={styles.muted}>
                Landmark: {pkg.deliveryAccess.address.landmark}
              </p>
            )}
            {pkg.deliveryAccess.address.deliveryNote && (
              <p className={styles.muted}>
                Note: {pkg.deliveryAccess.address.deliveryNote}
              </p>
            )}
            <p className={styles.muted}>
              Access is logged and automatically hidden once this package is marked
              Delivered.
            </p>
          </div>
        ) : (
          <p className={styles.muted}>
            {status === "open"
              ? "Claim this package to unlock her delivery address and phone number."
              : status === "delivered"
                ? "Delivery address and phone are hidden again because this package has been delivered."
                : "Delivery details are unavailable for this package."}
          </p>
        )}
      </section>

      {pkg.canManage && (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>Fulfilment actions</h2>

          {(status === "claimed" || status === "vendor_assigned") && (
            <form className={styles.form} onSubmit={handleAssignVendor}>
              <div className={styles.field}>
                <label htmlFor="vendor-select" className={styles.label}>
                  Assign vendor in {pkg.city}
                </label>
                {vendors.length === 0 ? (
                  <p className={styles.muted}>
                    You have no active vendors in {pkg.city} yet.{" "}
                    <Link href="/admin/vendors">Add a vendor first</Link>.
                  </p>
                ) : (
                  <select
                    id="vendor-select"
                    value={selectedVendorId}
                    onChange={(e) => setSelectedVendorId(e.target.value)}
                    className={styles.select}
                  >
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.bankName} ••••{v.bankLast4})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {vendors.length > 0 && (
                <button type="submit" className={styles.primaryBtn} disabled={busy}>
                  {busy
                    ? "Assigning…"
                    : status === "vendor_assigned"
                      ? "Reassign vendor & update payable"
                      : "Assign vendor & create payable"}
                </button>
              )}
            </form>
          )}

          {pkg.vendorName && (
            <div className={styles.innerBox}>
              <strong>Assigned vendor: {pkg.vendorName}</strong>
              <p className={styles.muted}>
                Vendor cost:{" "}
                {pkg.payableTotalCostKobo !== null
                  ? formatKobo(pkg.payableTotalCostKobo)
                  : "—"}
                {" · "}
                {pkg.payableStatus === "paid"
                  ? "Vendor paid — tell vendor to go ahead"
                  : "Awaiting root payment to vendor"}
              </p>
              {pkg.whatsappOrderUrl && (
                <a
                  href={pkg.whatsappOrderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.primaryLink}
                >
                  Open prefilled WhatsApp order
                </a>
              )}
            </div>
          )}

          <div className={styles.actionGroup}>
            {status === "vendor_paid" && (
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={busy}
                onClick={() =>
                  runAction({ action: "status", status: "packed" }, "Marked as Packed.")
                }
              >
                Mark Packed
              </button>
            )}

            {status === "packed" && (
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={busy}
                onClick={() =>
                  runAction(
                    { action: "status", status: "out_for_delivery" },
                    "Marked Out for delivery.",
                  )
                }
              >
                Mark Out for delivery
              </button>
            )}

            {status === "out_for_delivery" && (
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={busy}
                onClick={() =>
                  runAction(
                    { action: "status", status: "delivered" },
                    "Marked Delivered — commission recorded as earned.",
                  )
                }
              >
                Mark Delivered
              </button>
            )}

            {status !== "delivered" && status !== "failed" && (
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={busy}
                onClick={() => setShowFailForm((prev) => !prev)}
              >
                {showFailForm ? "Cancel failure report" : "Mark Failed"}
              </button>
            )}
          </div>

          {showFailForm && (
            <div className={styles.form}>
              <div className={styles.field}>
                <label htmlFor="fail-reason" className={styles.label}>
                  Why did delivery fail?
                </label>
                <textarea
                  id="fail-reason"
                  value={failureReason}
                  onChange={(e) => setFailureReason(e.target.value)}
                  placeholder="e.g. Recipient unreachable after 3 attempts"
                  className={styles.textarea}
                />
              </div>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={busy || !failureReason.trim()}
                onClick={() =>
                  runAction(
                    {
                      action: "status",
                      status: "failed",
                      failureReason: failureReason.trim(),
                    },
                    "Package marked as Failed for root review.",
                  )
                }
              >
                Confirm Failed
              </button>
            </div>
          )}
        </section>
      )}

      {actorRole === "root" && (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>Root commission override</h2>
          <form className={styles.form} onSubmit={handleOverrideCommission}>
            <div className={styles.field}>
              <label htmlFor="commission-override" className={styles.label}>
                Commission for this package (₦)
              </label>
              <input
                id="commission-override"
                type="number"
                min="0"
                step="50"
                value={overrideNaira}
                onChange={(e) => setOverrideNaira(e.target.value)}
                className={styles.input}
              />
            </div>
            <button type="submit" className={styles.secondaryBtn} disabled={busy}>
              Save commission override
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
