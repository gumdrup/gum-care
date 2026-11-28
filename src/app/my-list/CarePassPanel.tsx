"use client";

import { useEffect, useState } from "react";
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
            Show this QR code or 6-character code at any participating Gumdrup
            partner store. Once the cashier enters your till total, a single-use
            4-digit PIN appears right here to confirm.
          </p>

          <div className={styles.metricsRow}>
            <div>
              <span className={styles.microLabel}>Funded this cycle</span>
              <span className={styles.metricVal}>
                {formatKobo(pass.fundedKobo)}
              </span>
            </div>
            <div>
              <span className={styles.microLabel}>Rolled from last cycle</span>
              <span className={styles.metricVal}>
                {formatKobo(pass.rolledInKobo)}
              </span>
            </div>
            <div>
              <span className={styles.microLabel}>Redeemed so far</span>
              <span className={styles.metricVal}>
                {formatKobo(pass.redeemedKobo)}
              </span>
            </div>
            <div>
              <span className={styles.microLabel}>Status</span>
              <span className={styles.metricVal}>Ready at any partner</span>
            </div>
          </div>

          <p className={styles.listeningNote}>
            Listening automatically for till requests while this pass is open.
          </p>

          <div className={styles.transparencyNotes}>
            <p className={styles.hint}>
              <strong>Brand &amp; item flexibility:</strong> If a chosen brand
              or item isn&apos;t available in-store, you&apos;re free to pick
              another brand or self-care item you love with your Care Credits.
            </p>
            <p className={styles.hint}>
              <strong>Partial basket top-up:</strong> If your full basket
              isn&apos;t covered before your cycle starts, you can still redeem
              everything funded so far and simply cover any remaining balance at
              the counter.
            </p>
          </div>
        </div>
      </section>

      <section className={styles.storesCard} aria-label="Personal Shopper & Delivery">
        <div className={styles.shopperHeader}>
          <div>
            <span className={styles.microLabel}>Optional delivery upgrade</span>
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
          <p className={styles.hint}>
            Personal Shopper &amp; Delivery is booked for this cycle
            {initialPersonalShopper.storeName
              ? ` with ${initialPersonalShopper.storeName}`
              : ""}
            . A store rep will call or WhatsApp you to confirm your drop-off
            address, shop your basket with your Care Credits, and deliver right
            to your door.
          </p>
        ) : initialPersonalShopper.eligible ? (
          <>
            <p className={styles.hint}>
              Rather stay in? A dedicated concierge at{" "}
              <strong>{initialPersonalShopper.storeName}</strong> can shop your
              funded basket with your Care Credits and deliver it straight to
              your doorstep. Friends can also cover this on your shareable link.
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
                  : `Book Personal Shopper myself · ${formatKobo(initialPersonalShopper.feeKobo)}`}
              </button>
            </div>
          </>
        ) : initialPersonalShopper.reason === "multi_store" ? (
          <p className={styles.hint}>
            Your basket currently spans multiple partner stores. Personal
            Shopper &amp; Delivery is available when all items in your basket
            come from a single partner store.
          </p>
        ) : (
          <p className={styles.hint}>
            Add items from a partner store to your basket to unlock optional
            Personal Shopper &amp; Delivery.
          </p>
        )}
      </section>

      <section className={styles.storesCard}>
        <h2 className={styles.cardTitle}>Participating partner stores near you</h2>
        <p className={styles.hint}>
          Your Care Pass works at any participating store — even if your basket
          was curated somewhere else (prices may vary between stores).
        </p>

        {nearbyStores.length === 0 ? (
          <p className={styles.hint}>
            No active partner stores within your radius yet. Visit Location
            &amp; Stores to update your area or request your favourite store.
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
