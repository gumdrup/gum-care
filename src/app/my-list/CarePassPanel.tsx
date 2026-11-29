"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { QrCodeSvg } from "@/components/QrCodeSvg";
import type {
  CarePassSummaryDto,
  RecipientActiveRequestDto,
} from "@/lib/care-pass/service";
import { formatKobo } from "@/lib/money";
import type { PersonalShopperSummaryDto } from "@/lib/personal-shopper/service";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import styles from "./care-pass.module.css";

interface CarePassPanelProps {
  initialPass: CarePassSummaryDto;
  initialActiveRequest: RecipientActiveRequestDto | null;
  initialPersonalShopper: PersonalShopperSummaryDto;
  nearbyStores: NearbyPartnerStoreDto[];
}

const PERSONAL_SHOPPER_STATUS_LABELS: Record<
  NonNullable<PersonalShopperSummaryDto["orderStatus"]>,
  string
> = {
  awaiting_recipient: "Ready to initiate in Actions",
  open: "Waiting for store concierge",
  claimed: "Claimed by store concierge",
  shopping: "Shopping in store",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
};

function formatCountdown(secondsLeft: number): string {
  const safe = Math.max(0, secondsLeft);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function CarePassPanel({
  initialPass,
  initialActiveRequest,
  initialPersonalShopper,
  nearbyStores,
}: CarePassPanelProps) {
  const [pass, setPass] = useState<CarePassSummaryDto>(initialPass);
  const [activeRequest, setActiveRequest] =
    useState<RecipientActiveRequestDto | null>(initialActiveRequest);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [bookingShopper, setBookingShopper] = useState(false);
  const [shopperError, setShopperError] = useState<string | null>(null);

  // Poll every 2 seconds while the Care Pass tab is open.
  useEffect(() => {
    let mounted = true;
    const poll = async () => {
      try {
        const res = await fetch("/api/me/care-pass/active-request", {
          cache: "no-store",
        });
        if (!res.ok || !mounted) return;
        const data = (await res.json()) as {
          activeRequest?: RecipientActiveRequestDto | null;
          summary?: CarePassSummaryDto;
        };
        if (!mounted) return;
        setActiveRequest(data.activeRequest ?? null);
        if (data.summary) setPass(data.summary);
      } catch {
        // Keep current state on transient network hiccup.
      }
    };

    const intervalId = window.setInterval(poll, 2000);
    return () => {
      mounted = false;
      window.clearInterval(intervalId);
    };
  }, []);

  // Tick 1-second countdown timer while a PIN or split prompt is visible.
  useEffect(() => {
    if (
      !activeRequest ||
      (activeRequest.status !== "awaiting_pin" &&
        activeRequest.status !== "insufficient_credits")
    ) {
      return;
    }
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [activeRequest]);

  async function handleCopyCode() {
    try {
      await navigator.clipboard.writeText(pass.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  }

  async function handleCancel() {
    if (!activeRequest) return;
    setCancelling(true);
    try {
      await fetch("/api/me/care-pass/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ redemptionId: activeRequest.id }),
      });
      setActiveRequest(null);
    } finally {
      setCancelling(false);
    }
  }

  async function handleBookPersonalShopper() {
    setShopperError(null);
    setBookingShopper(true);
    try {
      const res = await fetch("/api/me/personal-shopper/checkout", {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setShopperError(
          data.error ?? "Could not start Personal Shopper checkout right now.",
        );
        return;
      }
      if (typeof data.checkoutUrl === "string" && data.checkoutUrl.length > 0) {
        window.location.assign(data.checkoutUrl);
      }
    } catch {
      setShopperError("Network issue starting checkout. Please try again.");
    } finally {
      setBookingShopper(false);
    }
  }

  const secondsLeft =
    activeRequest &&
    (activeRequest.status === "awaiting_pin" ||
      activeRequest.status === "insufficient_credits")
      ? Math.max(
          0,
          Math.ceil((new Date(activeRequest.expiresAt).getTime() - nowMs) / 1000),
        )
      : 0;

  return (
    <div className={styles.stack}>
      {activeRequest?.status === "awaiting_pin" && secondsLeft > 0 && (
        <section
          className={styles.livePromptCard}
          role="alert"
          aria-live="assertive"
        >
          <span className={styles.microLabel}>Till approval requested</span>
          <h2 className={styles.promptHeading}>
            {activeRequest.storeName} is requesting{" "}
            {formatKobo(activeRequest.requestedAmountKobo)}
          </h2>

          {activeRequest.crossStoreNotice && (
            <p className={styles.crossStoreNotice}>
              Your care basket wasn&apos;t curated at {activeRequest.storeName} —
              you can still shop here, though prices may vary.
            </p>
          )}

          <p className={styles.hint}>
            Read this single-use 4-digit PIN to the cashier only if the store
            name and amount match your till total:
          </p>

          <div
            className={styles.pinDisplay}
            aria-label={`Your 4-digit PIN is ${activeRequest.pinCode.split("").join(" ")}`}
          >
            {activeRequest.pinCode.split("").map((digit, idx) => (
              <span key={idx} className={styles.pinDigit}>
                {digit}
              </span>
            ))}
          </div>

          <div className={styles.promptFooter}>
            <span className={styles.countdown}>
              Expires in {formatCountdown(secondsLeft)}
            </span>
            <button
              type="button"
              className={styles.cancelBtn}
              disabled={cancelling}
              onClick={handleCancel}
            >
              {cancelling ? "Cancelling…" : "Cancel request"}
            </button>
          </div>
        </section>
      )}

      {activeRequest?.status === "insufficient_credits" && secondsLeft > 0 && (
        <section
          className={styles.liveSplitCard}
          role="status"
          aria-live="polite"
        >
          <span className={styles.microLabel}>Split payment option</span>
          <h2 className={styles.promptHeading}>
            Total is slightly above your Care Credits
          </h2>

          {activeRequest.crossStoreNotice && (
            <p className={styles.crossStoreNotice}>
              Your care basket wasn&apos;t curated at {activeRequest.storeName} —
              you can still shop here, though prices may vary.
            </p>
          )}

          <p className={styles.hint} style={{ color: "inherit" }}>
            This total ({formatKobo(activeRequest.requestedAmountKobo)}) is a
            little above your available Care Credits (
            {formatKobo(activeRequest.availableKobo)}). Ask the cashier to apply{" "}
            <strong>{formatKobo(activeRequest.availableKobo)}</strong> on
            Gumdrup and cover the remaining{" "}
            <strong>{formatKobo(activeRequest.shortfallKobo)}</strong> at the
            counter.
          </p>

          <div className={styles.promptFooter}>
            <button
              type="button"
              className={styles.cancelBtn}
              disabled={cancelling}
              onClick={handleCancel}
            >
              Dismiss
            </button>
          </div>
        </section>
      )}

      {activeRequest?.status === "completed" && (
        <section
          className={styles.liveReceiptCard}
          role="status"
          aria-live="polite"
        >
          <span className={styles.microLabel} style={{ color: "inherit" }}>
            Verified receipt · {activeRequest.receiptCode}
          </span>
          <h2 className={styles.promptHeading}>
            {formatKobo(activeRequest.requestedAmountKobo)} paid at{" "}
            {activeRequest.storeName}
          </h2>
          <p className={styles.hint} style={{ color: "inherit" }}>
            Your Care Credits have been updated. Enjoy your care run!
          </p>
        </section>
      )}

      <section className={styles.passCard} aria-label="Universal Care Pass">
        <div className={styles.qrPanel}>
          <QrCodeSvg value={pass.qrPayload} size={200} />
          <div className={styles.backupCodeRow}>
            <span className={styles.microLabel}>Backup code</span>
            <span className={styles.backupCode}>{pass.code}</span>
            <button
              type="button"
              className={styles.copyBtn}
              onClick={handleCopyCode}
            >
              {copied ? "Code copied" : "Copy 6-char code"}
            </button>
          </div>
        </div>

        <div className={styles.balancePanel}>
          <span className={styles.microLabel}>Available Care Credits</span>
          <p className={styles.balanceAmount}>
            {formatKobo(pass.availableKobo)}
          </p>
          <p className={styles.hint}>
            Show this QR or 6-character code at any partner store, then read the
            4-digit PIN to the cashier.
          </p>

          <div className={styles.metricsRow}>
            <div>
              <span className={styles.microLabel}>Funded this cycle</span>
              <span className={styles.metricVal}>
                {formatKobo(pass.fundedKobo)}
              </span>
            </div>
            <div>
              <span className={styles.microLabel}>Rolled over</span>
              <span className={styles.metricVal}>
                {formatKobo(pass.rolledInKobo)}
              </span>
            </div>
            <div>
              <span className={styles.microLabel}>Redeemed</span>
              <span className={styles.metricVal}>
                {formatKobo(pass.redeemedKobo)}
              </span>
            </div>
            <div>
              <span className={styles.microLabel}>Status</span>
              <span className={styles.metricVal}>Ready in-store</span>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.storesCard} aria-label="Personal Shopper & Delivery">
        <div className={styles.shopperHeader}>
          <div>
            <span className={styles.microLabel}>Optional delivery</span>
            <h2 className={styles.cardTitle}>Personal Shopper &amp; Delivery</h2>
          </div>
          {initialPersonalShopper.alreadyCovered &&
            initialPersonalShopper.orderStatus && (
              <span className={styles.distanceBadge}>
                {
                  PERSONAL_SHOPPER_STATUS_LABELS[
                    initialPersonalShopper.orderStatus
                  ]
                }
              </span>
            )}
        </div>

        {initialPersonalShopper.alreadyCovered ? (
          initialPersonalShopper.orderStatus === "awaiting_recipient" ? (
            <>
              <p className={styles.hint}>
                Booked for this cycle
                {initialPersonalShopper.storeName
                  ? ` with ${initialPersonalShopper.storeName}`
                  : ""}
                . Open Actions when you&apos;re available to confirm your
                drop-off location and notify the store.
              </p>
              <div>
                <Link
                  href="/my-list/actions"
                  className={styles.shopperBtn}
                  style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }}
                >
                  Go to Actions to initiate delivery
                </Link>
              </div>
            </>
          ) : (
            <p className={styles.hint}>
              Booked for this cycle
              {initialPersonalShopper.storeName
                ? ` with ${initialPersonalShopper.storeName}`
                : ""}
              . A store concierge will reach out to confirm delivery.
            </p>
          )
        ) : initialPersonalShopper.eligible ? (
          <>
            <p className={styles.hint}>
              Have a concierge at{" "}
              <strong>{initialPersonalShopper.storeName}</strong> shop and
              deliver your basket to your door.
            </p>
            <dl className={styles.shopperBreakdown}>
              <div className={styles.shopperBreakdownRow}>
                <dt>Personal Shopper concierge</dt>
                <dd>{formatKobo(initialPersonalShopper.conciergeFeeKobo)}</dd>
              </div>
              <div className={styles.shopperBreakdownRow}>
                <dt>Doorstep delivery</dt>
                <dd>{formatKobo(initialPersonalShopper.deliveryFeeKobo)}</dd>
              </div>
              <div className={styles.shopperBreakdownTotal}>
                <dt>Total upgrade</dt>
                <dd>{formatKobo(initialPersonalShopper.feeKobo)}</dd>
              </div>
            </dl>
            {shopperError && (
              <p className={styles.crossStoreNotice} role="alert">
                {shopperError}
              </p>
            )}
            <div>
              <button
                type="button"
                className={styles.shopperBtn}
                disabled={bookingShopper}
                onClick={handleBookPersonalShopper}
              >
                {bookingShopper
                  ? "Starting checkout…"
                  : `Book Personal Shopper · ${formatKobo(initialPersonalShopper.feeKobo)}`}
              </button>
            </div>
          </>
        ) : initialPersonalShopper.reason === "multi_store" ? (
          <p className={styles.hint}>
            Available only when all basket items are from one partner store.
          </p>
        ) : initialPersonalShopper.reason === "store_no_delivery" ? (
          <p className={styles.hint}>
            {initialPersonalShopper.storeName ?? "This store"} is walk-in only —
            redeem in-store with your Care Pass above.
          </p>
        ) : initialPersonalShopper.reason === "out_of_delivery_range" ? (
          <p className={styles.hint}>
            Your address is outside{" "}
            {initialPersonalShopper.storeName ?? "this store"}&apos;s delivery
            radius — redeem in-store with your Care Pass.
          </p>
        ) : (
          <p className={styles.hint}>
            Add items from a partner store to unlock doorstep delivery.
          </p>
        )}
      </section>

      <section className={styles.storesCard}>
        <h2 className={styles.cardTitle}>Partner stores near you</h2>
        <p className={styles.hint}>
          Redeem at any participating store — prices may vary by branch.
        </p>

        {nearbyStores.length === 0 ? (
          <p className={styles.hint}>
            No partner stores within your radius yet. Update your area in
            Location &amp; Stores.
          </p>
        ) : (
          <div className={styles.storesGrid}>
            {nearbyStores.map((store) => (
              <div key={store.id} className={styles.storeTile}>
                <div>
                  <strong>{store.displayName}</strong>
                  <p className={styles.hint}>
                    {store.area}, {store.city}
                  </p>
                </div>
                <span className={styles.distanceBadge}>
                  {store.distanceKm.toFixed(1)} km
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
