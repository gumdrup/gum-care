"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FulfilmentStatus } from "@/lib/db/collections";
import type { PackageQueueItemDto } from "@/lib/fulfilment/service";
import { formatKobo } from "@/lib/money";
import styles from "../fulfilment.module.css";

interface PackagesQueueClientProps {
  initialPackages: PackageQueueItemDto[];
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

export function PackagesQueueClient({
  initialPackages,
  actorRole,
}: PackagesQueueClientProps) {
  const router = useRouter();
  const [packages, setPackages] = useState(initialPackages);
  const [filter, setFilter] = useState<"open" | "active" | "delivered" | "all">("open");
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visible = packages.filter((pkg) => {
    if (filter === "open") return pkg.fulfilmentStatus === "open";
    if (filter === "active") {
      return (
        pkg.fulfilmentStatus !== "open" &&
        pkg.fulfilmentStatus !== "delivered" &&
        pkg.fulfilmentStatus !== "collecting"
      );
    }
    if (filter === "delivered") return pkg.fulfilmentStatus === "delivered";
    return true;
  });

  async function handleClaim(packageId: string) {
    setClaimingId(packageId);
    setError(null);
    try {
      const response = await fetch(`/api/admin/packages/${packageId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim" }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error ?? "Could not claim package.");
        const refresh = await fetch("/api/admin/packages");
        if (refresh.ok) {
          const next = await refresh.json();
          setPackages(next.packages ?? []);
        }
        return;
      }
      router.push(`/admin/packages/${packageId}`);
    } catch {
      setError("Network error while claiming package.");
    } finally {
      setClaimingId(null);
    }
  }

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Fulfilment queue</h1>
          <p className={styles.subtitle}>
            {actorRole === "root"
              ? "All open and active care packages across every open city."
              : "Open packages in your assigned locations plus packages you have claimed."}
          </p>
        </div>

        <div className={styles.pillRow} role="tablist" aria-label="Filter packages">
          {(
            [
              ["open", "Open"],
              ["active", "In progress"],
              ["delivered", "Delivered"],
              ["all", "All"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={filter === key ? styles.filterActive : styles.filterBtn}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}

      {visible.length === 0 ? (
        <section className={styles.card}>
          <p className={styles.muted}>No packages in this queue right now.</p>
        </section>
      ) : (
        <div className={styles.gridCards}>
          {visible.map((pkg) => (
            <article key={pkg.id} className={styles.card}>
              <div className={styles.cardTop}>
                <span
                  className={
                    pkg.fulfilmentStatus === "delivered" ||
                    pkg.fulfilmentStatus === "vendor_paid"
                      ? styles.badgeOk
                      : pkg.fulfilmentStatus === "failed" ||
                          pkg.fulfilmentStatus === "open"
                        ? styles.badgeWarn
                        : styles.badgeNeutral
                  }
                >
                  {STATUS_LABELS[pkg.fulfilmentStatus]}
                </span>
                <span className={styles.muted}>Ship {pkg.shipDate}</span>
              </div>

              <h2 className={styles.cardTitle}>
                {pkg.city} · {pkg.zone}
              </h2>

              <p className={styles.muted}>
                {pkg.itemCount} {pkg.itemCount === 1 ? "item" : "items"}
                {pkg.vendorName ? ` · Vendor: ${pkg.vendorName}` : ""}
                {pkg.effectiveCommissionKobo !== null
                  ? ` · Commission: ${formatKobo(pkg.effectiveCommissionKobo)}`
                  : ""}
              </p>

              {pkg.claimedByEmail && (
                <p className={styles.muted}>Claimed by {pkg.claimedByEmail}</p>
              )}

              <div className={styles.actionGroup}>
                {pkg.canClaim ? (
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={claimingId === pkg.id}
                    onClick={() => handleClaim(pkg.id)}
                  >
                    {claimingId === pkg.id ? "Claiming…" : "Claim package"}
                  </button>
                ) : null}

                <Link
                  href={`/admin/packages/${pkg.id}`}
                  className={pkg.canClaim ? styles.secondaryLink : styles.primaryLink}
                >
                  Open package
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
