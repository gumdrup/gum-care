import Link from "next/link";
import { forbidden, redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getEarningsSummaryForActor } from "@/lib/fulfilment/service";
import { formatKobo } from "@/lib/money";
import styles from "../fulfilment.module.css";

export const dynamic = "force-dynamic";

export default async function AdminEarningsPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin/earnings");
  }
  if (actor.role !== "root" && actor.role !== "location_admin") {
    forbidden();
  }

  const summary = await getEarningsSummaryForActor(actor);
  const isRoot = summary.role === "root";

  return (
    <div className={styles.stack}>
      <header className={styles.header}>
        <h1 className={styles.title}>
          {isRoot ? "Earnings & package margins" : "Your earnings"}
        </h1>
        <p className={styles.subtitle}>
          Commission counts as earned only when a package reaches Delivered.
          In-progress packages show as pending.
        </p>
      </header>

      <section className={styles.summaryGrid} aria-label="Commission summary">
        {(
          [
            ["This week", summary.thisWeek],
            ["This month", summary.thisMonth],
            ["All time", summary.allTime],
          ] as const
        ).map(([label, bucket]) => (
          <article key={label} className={styles.card}>
            <span className={styles.muted}>{label}</span>
            <p className={styles.bigStat}>{formatKobo(bucket.earnedKobo)}</p>
            <p className={styles.muted}>
              Earned · Pending: {formatKobo(bucket.pendingKobo)}
            </p>
          </article>
        ))}
      </section>

      {summary.packages.length === 0 ? (
        <section className={styles.card}>
          <p className={styles.muted}>No claimed or delivered packages yet.</p>
        </section>
      ) : (
        <>
          <div className={styles.mobileOnly}>
            {summary.packages.map((row) => (
              <article key={row.packageId} className={styles.card}>
                <div className={styles.cardTop}>
                  <span
                    className={
                      row.commissionEarned ? styles.badgeOk : styles.badgeWarn
                    }
                  >
                    {row.commissionEarned
                      ? "Earned"
                      : row.fulfilmentStatus.replace(/_/g, " ")}
                  </span>
                  <strong>{formatKobo(row.commissionKobo)}</strong>
                </div>
                <p className={styles.cardTitle}>
                  {row.city} · {row.zone}
                </p>
                <p className={styles.muted}>
                  Ship {row.shipDate}
                  {isRoot && row.claimedByEmail ? ` · ${row.claimedByEmail}` : ""}
                </p>
                {isRoot && (
                  <p className={styles.muted}>
                    Vendor: {formatKobo(row.vendorCostKobo ?? 0)} · Service fee:{" "}
                    {formatKobo(row.serviceFeeKobo ?? 0)} · Delivery:{" "}
                    {formatKobo(row.deliveryFeeKobo ?? 0)} · Margin:{" "}
                    <strong>{formatKobo(row.netMarginKobo ?? 0)}</strong>
                  </p>
                )}
                <Link
                  href={`/admin/packages/${row.packageId}`}
                  className={styles.secondaryLink}
                >
                  View package
                </Link>
              </article>
            ))}
          </div>

          <div className={styles.desktopTableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Package</th>
                  <th>Status</th>
                  {isRoot && <th>Admin</th>}
                  <th>Commission</th>
                  {isRoot && (
                    <>
                      <th>Vendor cost</th>
                      <th>Service fee</th>
                      <th>Delivery</th>
                      <th>Net margin</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {summary.packages.map((row) => (
                  <tr key={row.packageId}>
                    <td>
                      <Link
                        href={`/admin/packages/${row.packageId}`}
                        className={styles.backLink}
                        style={{ minHeight: "auto" }}
                      >
                        {row.city} · {row.zone}
                      </Link>
                      <div className={styles.muted}>Ship {row.shipDate}</div>
                    </td>
                    <td>
                      <span
                        className={
                          row.commissionEarned ? styles.badgeOk : styles.badgeWarn
                        }
                      >
                        {row.fulfilmentStatus.replace(/_/g, " ")}
                      </span>
                    </td>
                    {isRoot && <td>{row.claimedByEmail ?? "—"}</td>}
                    <td>
                      <strong>{formatKobo(row.commissionKobo)}</strong>
                      <div className={styles.muted}>
                        {row.commissionEarned ? "Earned" : "Pending"}
                      </div>
                    </td>
                    {isRoot && (
                      <>
                        <td>{formatKobo(row.vendorCostKobo ?? 0)}</td>
                        <td>{formatKobo(row.serviceFeeKobo ?? 0)}</td>
                        <td>{formatKobo(row.deliveryFeeKobo ?? 0)}</td>
                        <td>
                          <strong>{formatKobo(row.netMarginKobo ?? 0)}</strong>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
