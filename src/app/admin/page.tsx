import Link from "next/link";
import { forbidden } from "next/navigation";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import {
  getAdminOverviewStats,
  type OverviewPipelineCounts,
} from "@/lib/fulfilment/overview";
import { formatKobo } from "@/lib/money";
import { OverviewRangeFilter } from "./OverviewRangeFilter";
import styles from "./admin.module.css";

export const dynamic = "force-dynamic";

const PIPELINE_STAGES: Array<{
  key: keyof Pick<
    OverviewPipelineCounts,
    | "collecting"
    | "open"
    | "claimed"
    | "vendor_assigned"
    | "vendor_paid"
    | "packed"
    | "out_for_delivery"
    | "delivered"
    | "failed"
  >;
  label: string;
  tone: "neutral" | "attention" | "primary" | "success";
}> = [
  { key: "collecting", label: "Collecting", tone: "neutral" },
  { key: "open", label: "Open (unclaimed)", tone: "attention" },
  { key: "claimed", label: "Claimed", tone: "primary" },
  { key: "vendor_assigned", label: "Vendor assigned", tone: "primary" },
  { key: "vendor_paid", label: "Vendor paid", tone: "primary" },
  { key: "packed", label: "Packed", tone: "primary" },
  { key: "out_for_delivery", label: "Out for delivery", tone: "primary" },
  { key: "delivered", label: "Delivered", tone: "success" },
  { key: "failed", label: "Failed", tone: "attention" },
];

function formatNumber(n: number): string {
  return n.toLocaleString("en-NG");
}

function PipelineSection({
  pipeline,
  periodLabel,
}: {
  pipeline: OverviewPipelineCounts;
  periodLabel: string;
}) {
  const maxCount = Math.max(
    1,
    ...PIPELINE_STAGES.map((stage) => pipeline[stage.key]),
  );

  return (
    <section className={styles.panelCard} aria-labelledby="pipeline-heading">
      <div className={styles.sectionHeaderRow}>
        <div>
          <h2 id="pipeline-heading" className={styles.sectionHeading}>
            Package status pipeline
          </h2>
          <p className={styles.sectionSubtext}>
            {formatNumber(pipeline.total)} package
            {pipeline.total === 1 ? "" : "s"} in {periodLabel}
          </p>
        </div>
        <Link href="/admin/packages" className={styles.inlineLink}>
          View packages queue →
        </Link>
      </div>

      {pipeline.total === 0 ? (
        <p className={styles.emptyNote}>
          No packages recorded for this duration.
        </p>
      ) : (
        <ul className={styles.pipelineList}>
          {PIPELINE_STAGES.map((stage) => {
            const count = pipeline[stage.key];
            const widthPct =
              count === 0 ? 0 : Math.max(6, Math.round((count / maxCount) * 100));
            const fillClass =
              stage.tone === "success"
                ? styles.barFillSuccess
                : stage.tone === "attention"
                  ? styles.barFillAttention
                  : stage.tone === "primary"
                    ? styles.barFillPrimary
                    : styles.barFillNeutral;

            return (
              <li key={stage.key} className={styles.pipelineRow}>
                <div className={styles.pipelineLabelWrap}>
                  <span className={styles.pipelineLabel}>{stage.label}</span>
                  <span className={styles.pipelineCount}>
                    {formatNumber(count)}
                  </span>
                </div>
                <div className={styles.barTrack} aria-hidden="true">
                  <div
                    className={`${styles.barFill} ${fillClass}`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default async function AdminOverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  let actor;
  try {
    actor = await requireActor({ allowedRoles: ["root", "location_admin"] });
  } catch (error) {
    if (isAuthorizationError(error) && error.status === 403) {
      forbidden();
    }
    throw error;
  }

  const params = await searchParams;
  const rangeParam = Array.isArray(params.range)
    ? params.range[0]
    : params.range;
  const fromParam = Array.isArray(params.from) ? params.from[0] : params.from;
  const toParam = Array.isArray(params.to) ? params.to[0] : params.to;

  const stats = await getAdminOverviewStats(actor, {
    range: rangeParam,
    from: fromParam,
    to: toParam,
  });

  const isAllTime = stats.range.preset === "all";

  return (
    <div className={styles.overviewStack}>
      <header className={styles.overviewHeader}>
        <div className={styles.overviewTitleRow}>
          <div>
            <h1 className={styles.pageTitle}>Overview</h1>
            <p className={styles.pageSubtitle}>
              {stats.role === "root"
                ? `Platform-wide metrics · ${stats.range.label}`
                : `${
                    stats.assignedCities.length > 0
                      ? stats.assignedCities.join(", ")
                      : "No cities assigned yet"
                  } · ${stats.range.label}`}
            </p>
          </div>
        </div>

        <OverviewRangeFilter
          activePreset={stats.range.preset}
          fromIso={stats.range.fromIso}
          toIso={stats.range.toIso}
        />
      </header>

      {stats.role === "root" ? (
        <>
          {/* Action needed strip (always live) */}
          <section
            className={styles.actionStrip}
            aria-labelledby="action-needed-heading"
          >
            <div className={styles.actionStripHead}>
              <h2 id="action-needed-heading" className={styles.actionStripTitle}>
                Action needed
              </h2>
              <span className={styles.liveTag}>Live queue</span>
            </div>

            {stats.actionNeeded.unclaimedOpenPackagesCount === 0 &&
            stats.actionNeeded.unpaidPayablesCount === 0 &&
            stats.actionNeeded.pendingRefundsCount === 0 ? (
              <p className={styles.allClearText}>
                All caught up — no unclaimed open packages, unpaid vendor
                payables, or refunds due right now.
              </p>
            ) : (
              <div className={styles.actionItems}>
                <Link href="/admin/packages" className={styles.actionCard}>
                  <span className={styles.actionLabel}>Unclaimed open packages</span>
                  <strong className={styles.actionValue}>
                    {formatNumber(stats.actionNeeded.unclaimedOpenPackagesCount)}
                  </strong>
                  <span className={styles.actionHint}>Open packages queue →</span>
                </Link>

                <Link href="/admin/payables" className={styles.actionCard}>
                  <span className={styles.actionLabel}>Unpaid vendor payables</span>
                  <strong className={styles.actionValue}>
                    {formatKobo(stats.actionNeeded.unpaidPayablesKobo)}
                  </strong>
                  <span className={styles.actionHint}>
                    {formatNumber(stats.actionNeeded.unpaidPayablesCount)}{" "}
                    payable
                    {stats.actionNeeded.unpaidPayablesCount === 1 ? "" : "s"} due
                    →
                  </span>
                </Link>

                <Link href="/admin/refunds" className={styles.actionCard}>
                  <span className={styles.actionLabel}>Pending refunds</span>
                  <strong className={styles.actionValue}>
                    {formatKobo(stats.actionNeeded.pendingRefundsKobo)}
                  </strong>
                  <span className={styles.actionHint}>
                    {formatNumber(stats.actionNeeded.pendingRefundsCount)} refund
                    {stats.actionNeeded.pendingRefundsCount === 1 ? "" : "s"} due
                    →
                  </span>
                </Link>
              </div>
            )}
          </section>

          {/* Root stat cards */}
          <section
            className={styles.statsGrid}
            aria-label="Platform statistics"
          >
            <article className={styles.statCard}>
              <span className={styles.statLabel}>
                {isAllTime ? "Total users" : "New users"}
              </span>
              <p className={styles.statValue}>
                {formatNumber(
                  isAllTime
                    ? stats.users.totalAllTime
                    : stats.users.newInPeriod,
                )}
              </p>
              <p className={styles.statMeta}>
                {isAllTime
                  ? `${formatNumber(stats.users.publishedListsAllTime)} published lists`
                  : `${formatNumber(stats.users.totalAllTime)} all-time · ${formatNumber(stats.users.publishedListsInPeriod)} new lists (${formatNumber(stats.users.publishedListsAllTime)} total)`}
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>Gross revenue</span>
              <p className={styles.statValue}>
                {formatKobo(stats.revenue.grossKobo)}
              </p>
              <p className={styles.statMeta}>
                {formatNumber(stats.revenue.paidOrdersCount)} paid order
                {stats.revenue.paidOrdersCount === 1 ? "" : "s"}
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>Service fees &amp; net margin</span>
              <p className={styles.statValue}>
                {formatKobo(stats.revenue.netMarginKobo)}
              </p>
              <p className={styles.statMeta}>
                Fees {formatKobo(stats.revenue.serviceFeesKobo)} · Vendor{" "}
                {formatKobo(stats.revenue.vendorCostKobo)} · Comm.{" "}
                {formatKobo(stats.revenue.commissionCostKobo)}
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>Packages</span>
              <p className={styles.statValue}>
                {formatNumber(stats.packages.total)}
              </p>
              <p className={styles.statMeta}>
                {formatNumber(stats.packages.open)} open ·{" "}
                {formatNumber(stats.packages.inProgress)} active ·{" "}
                {formatNumber(stats.packages.delivered)} delivered ·{" "}
                {formatNumber(stats.packages.failed)} failed
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>
                Pending payables &amp; refunds
              </span>
              <p className={styles.statValue}>
                {formatKobo(
                  stats.liabilities.unpaidPayablesKobo +
                    stats.liabilities.pendingRefundsKobo,
                )}
              </p>
              <p className={styles.statMeta}>
                Payables {formatKobo(stats.liabilities.unpaidPayablesKobo)} (
                {formatNumber(stats.liabilities.unpaidPayablesCount)}) · Refunds{" "}
                {formatKobo(stats.liabilities.pendingRefundsKobo)} (
                {formatNumber(stats.liabilities.pendingRefundsCount)})
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>
                Active vendors &amp; open cities
              </span>
              <p className={styles.statValue}>
                {formatNumber(stats.supply.activeVendorsCount)} /{" "}
                {formatNumber(stats.supply.openCitiesCount)}
              </p>
              <p className={styles.statMeta}>
                {formatNumber(stats.supply.activeVendorsCount)} of{" "}
                {formatNumber(stats.supply.totalVendorsCount)} vendors active ·{" "}
                {formatNumber(stats.supply.openCitiesCount)} of{" "}
                {formatNumber(stats.supply.totalCitiesCount)} cities open
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>City waitlist</span>
              <p className={styles.statValue}>
                {formatNumber(
                  isAllTime
                    ? stats.waitlist.totalAllTime
                    : stats.waitlist.signupsInPeriod,
                )}
              </p>
              <p className={styles.statMeta}>
                {stats.waitlist.topCity
                  ? `Top requested: ${stats.waitlist.topCity.name} (${formatNumber(stats.waitlist.topCity.count)})`
                  : "No waitlist requests yet"}
                {!isAllTime &&
                  ` · ${formatNumber(stats.waitlist.totalAllTime)} all-time`}
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>
                Giver vs. self-buy &amp; repeat
              </span>
              <p className={styles.statValue}>
                {formatNumber(stats.givers.giverOrdersCount)} /{" "}
                {formatNumber(stats.givers.selfBuyOrdersCount)}
              </p>
              <p className={styles.statMeta}>
                Giver {formatKobo(stats.givers.giverRevenueKobo)} · Self-buy{" "}
                {formatKobo(stats.givers.selfBuyRevenueKobo)} ·{" "}
                {formatNumber(stats.givers.repeatGiversCount)} repeat giver
                {stats.givers.repeatGiversCount === 1 ? "" : "s"}
              </p>
            </article>
          </section>

          <PipelineSection
            pipeline={stats.pipeline}
            periodLabel={stats.range.label}
          />
        </>
      ) : (
        <>
          {/* Location admin Action Needed strip (live, strictly scoped) */}
          <section
            className={styles.actionStrip}
            aria-labelledby="action-needed-heading"
          >
            <div className={styles.actionStripHead}>
              <h2 id="action-needed-heading" className={styles.actionStripTitle}>
                Action needed
              </h2>
              <span className={styles.liveTag}>Live queue</span>
            </div>

            {stats.assignedCities.length === 0 ? (
              <p className={styles.emptyNote}>
                No cities are assigned to your account yet. Ask root admin to
                assign a city so you can claim packages and manage vendors.
              </p>
            ) : stats.actionNeeded.unclaimedOpenPackagesCount === 0 &&
              stats.actionNeeded.myActiveClaimedCount === 0 ? (
              <p className={styles.allClearText}>
                All caught up — no unclaimed open packages or active claimed
                deliveries waiting in your cities right now.
              </p>
            ) : (
              <div className={styles.actionItems}>
                <Link href="/admin/packages" className={styles.actionCard}>
                  <span className={styles.actionLabel}>
                    Open packages in your cities
                  </span>
                  <strong className={styles.actionValue}>
                    {formatNumber(stats.actionNeeded.unclaimedOpenPackagesCount)}
                  </strong>
                  <span className={styles.actionHint}>Claim from queue →</span>
                </Link>

                <Link href="/admin/packages" className={styles.actionCard}>
                  <span className={styles.actionLabel}>
                    Your active claimed packages
                  </span>
                  <strong className={styles.actionValue}>
                    {formatNumber(stats.actionNeeded.myActiveClaimedCount)}
                  </strong>
                  <span className={styles.actionHint}>Update fulfilment →</span>
                </Link>
              </div>
            )}
          </section>

          {/* Location admin stat cards (4 scoped metrics) */}
          <section
            className={styles.statsGridLocation}
            aria-label="Location statistics"
          >
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Packages in my cities</span>
              <p className={styles.statValue}>
                {formatNumber(stats.packages.total)}
              </p>
              <p className={styles.statMeta}>
                {formatNumber(stats.packages.open)} open ·{" "}
                {formatNumber(stats.packages.inProgress)} active ·{" "}
                {formatNumber(stats.packages.delivered)} delivered ·{" "}
                {formatNumber(stats.packages.failed)} failed
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>My commission earnings</span>
              <p className={styles.statValue}>
                {formatKobo(stats.commission.earnedKobo)}
              </p>
              <p className={styles.statMeta}>
                Pending {formatKobo(stats.commission.pendingKobo)} across{" "}
                {formatNumber(stats.commission.activeClaimedCount)} active
                package
                {stats.commission.activeClaimedCount === 1 ? "" : "s"}
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>Fulfilled by me</span>
              <p className={styles.statValue}>
                {formatNumber(stats.fulfilledByMe.deliveredInPeriodCount)}
              </p>
              <p className={styles.statMeta}>
                {formatNumber(stats.fulfilledByMe.activeClaimedCount)} currently
                in progress
                {stats.fulfilledByMe.failedInPeriodCount > 0
                  ? ` · ${formatNumber(stats.fulfilledByMe.failedInPeriodCount)} failed`
                  : ""}
              </p>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>Active vendors in my cities</span>
              <p className={styles.statValue}>
                {formatNumber(stats.vendors.activeInMyCitiesCount)}
              </p>
              <p className={styles.statMeta}>
                {formatNumber(stats.vendors.productsCoveredCount)} catalogue
                item
                {stats.vendors.productsCoveredCount === 1 ? "" : "s"} supplied
                {stats.vendors.pausedInMyCitiesCount > 0
                  ? ` · ${formatNumber(stats.vendors.pausedInMyCitiesCount)} paused`
                  : ""}
              </p>
            </article>
          </section>

          <PipelineSection
            pipeline={stats.pipeline}
            periodLabel={stats.range.label}
          />
        </>
      )}
    </div>
  );
}
