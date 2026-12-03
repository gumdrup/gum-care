"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { QrCodeSvg } from "@/components/QrCodeSvg";
import type {
  CarePassSummaryDto,
  RecipientActiveRequestDto,
} from "@/lib/care-pass/service";
import { useConfirm } from "@/components/ConfirmDialog";
import { formatKobo } from "@/lib/money";
import type { PersonalShopperSummaryDto } from "@/lib/personal-shopper/service";
import type { NearbyPartnerStoreDto } from "@/lib/stores/service";
import styles from "./care-pass.module.css";

interface CarePassPanelProps {
  initialPass: CarePassSummaryDto;
  initialActiveRequest: RecipientActiveRequestDto | null;
  /** One quote per basket: each basket has its own concierge fee and delivery cost. */
  initialPersonalShoppers: Array<
    PersonalShopperSummaryDto & { basketId: string; basketName: string }
  >;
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
  initialPersonalShoppers,
  nearbyStores,
}: CarePassPanelProps) {
  const confirm = useConfirm();
  const [pass, setPass] = useState<CarePassSummaryDto>(initialPass);
  const [activeRequest, setActiveRequest] =
    useState<RecipientActiveRequestDto | null>(initialActiveRequest);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [revealedEarlyCloseIds, setRevealedEarlyCloseIds] = useState<
    Record<string, boolean>
  >({});
  const [bookingShopper, setBookingShopper] = useState<string | null>(null);
  const [shopperError, setShopperError] = useState<{
    basketId: string;
    message: string;
  } | null>(null);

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
    if (activeRequest.status === "awaiting_pin") {
      const ok = await confirm({
        title: "Cancel redemption request?",
        description:
          "This cancels the cashier's current Care Pass request. No Care Credits will be spent.",
        confirmLabel: "Cancel request",
        tone: "warning",
      });
      if (!ok) return;
    }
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

  async function handleBookPersonalShopper(basketId: string) {
    setShopperError(null);
    setBookingShopper(basketId);
    try {
      const res = await fetch("/api/me/personal-shopper/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ basketId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setShopperError({
          basketId,
          message:
            data.error ??
            "Could not start Personal Shopper checkout right now.",
        });
        return;
      }
      if (typeof data.checkoutUrl === "string" && data.checkoutUrl.length > 0) {
        window.location.assign(data.checkoutUrl);
      }
    } catch {
      setShopperError({
        basketId,
        message: "Network issue starting checkout. Please try again.",
      });
    } finally {
      setBookingShopper(null);
    }
  }

  const secondsLeft =
    activeRequest &&
    (activeRequest.status === "awaiting_pin" ||
      activeRequest.status === "insufficient_credits")
      ? Math.max(
          0,
          Math.ceil(
            (new Date(activeRequest.expiresAt).getTime() - nowMs) / 1000,
          ),
        )
      : 0;

  const inactiveCredits = pass.credits.filter((c) => c.storeInactive);
  const needsEarlyCloseConfirm = Boolean(
    activeRequest?.status === "awaiting_pin" &&
      activeRequest.closesBasketEarly &&
      !revealedEarlyCloseIds[activeRequest.id],
  );

  return (
    <div className={styles.stack}>
      {inactiveCredits.length > 0 && (
        <section
          className={styles.liveSplitCard}
          role="alert"
          aria-live="polite"
        >
          <span className={styles.microLabel} style={{ color: "inherit" }}>
            Store paused
          </span>
          <h2 className={styles.promptHeading}>
            {inactiveCredits.length === 1
              ? `${inactiveCredits[0]!.storeName} is currently paused on Gumdrup`
              : "Some partner stores where you hold credit are currently paused"}
          </h2>
          <p className={styles.hint} style={{ color: "inherit" }}>
            Walk-in and delivery redemptions are temporarily unavailable at{" "}
            {inactiveCredits.map((c) => c.storeName).join(", ")}. Your remaining
            Care Credits (
            {inactiveCredits
              .map((c) => {
                const parts: string[] = [];
                if (c.goodsKobo > 0) parts.push(`${formatKobo(c.goodsKobo)} goods`);
                if (c.deliveryKobo > 0) parts.push(`${formatKobo(c.deliveryKobo)} concierge`);
                return `${c.storeName}: ${parts.join(" + ")}`;
              })
              .join("; ")}
            ) are safe — reach out to Gumdrup support so we can help you use or
            transfer them.
          </p>
          <div className={styles.supportActions}>
            <a
              href={`mailto:hello@gumdrup.com?subject=${encodeURIComponent(
                `Paused store Care Credits (${inactiveCredits.map((c) => c.storeName).join(", ")})`,
              )}`}
              className={styles.shopperBtn}
              style={{
                display: "inline-flex",
                alignItems: "center",
                textDecoration: "none",
              }}
            >
              Contact Gumdrup Support
            </a>
            <Link href="/contact" className={styles.inlineActionLink}>
              View support options
            </Link>
          </div>
        </section>
      )}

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

          {activeRequest.counterShortfallKobo > 0 && (
            <p className={styles.crossStoreNotice}>
              Your till is {formatKobo(activeRequest.tillAmountKobo)}. Your
              credit covers {formatKobo(activeRequest.requestedAmountKobo)}; pay
              the other {formatKobo(activeRequest.counterShortfallKobo)} at the
              counter.
            </p>
          )}

          {activeRequest.willStrandDeliveryCredit && (
            <div className={styles.warningNotice} role="status">
              <strong>
                Heads up: your{" "}
                {formatKobo(activeRequest.strandedDeliveryCreditKobo)} Personal
                Shopper concierge credit will roll over
              </strong>
              <span>
                This till spends the rest of your goods credit at{" "}
                {activeRequest.storeName}. Your prepaid Personal Shopper
                delivery credit stays safe and rolls over automatically to your
                next cycle once items at this store are funded.
              </span>
            </div>
          )}

          {needsEarlyCloseConfirm ? (
            <div className={styles.earlyCloseGate}>
              <div className={styles.warningNotice} role="status">
                <strong>
                  Redeeming now closes{" "}
                  {activeRequest.earlyCloseBasketName ?? "this basket"} early
                </strong>
                <span>
                  {activeRequest.earlyCloseGiftedCount} of{" "}
                  {activeRequest.earlyCloseListedCount} items funded so far
                  {activeRequest.earlyCloseCutoffDate
                    ? ` (gifting cutoff ${activeRequest.earlyCloseCutoffDate})`
                    : ""}
                  . Sharing your PIN closes this basket for this restock cycle,
                  so any further gifts from friends will roll over to your next
                  cycle.
                </span>
              </div>
              <div className={styles.promptFooter}>
                <button
                  type="button"
                  className={styles.shopperBtn}
                  onClick={() =>
                    setRevealedEarlyCloseIds((prev) => ({
                      ...prev,
                      [activeRequest.id]: true,
                    }))
                  }
                >
                  Confirm &amp; reveal PIN
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className={styles.hint}>
                Read this single-use 4-digit PIN to the cashier only if the
                store name and amount match your till total:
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
            </>
          )}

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
          <span className={styles.microLabel}>No credit here</span>
          <h2 className={styles.promptHeading}>
            You have no Gumdrup credit at {activeRequest.storeName}
          </h2>

          <p className={styles.hint} style={{ color: "inherit" }}>
            Credit is held by the store your gifts were paid to, and can only be
            spent there. Pay this till (
            {formatKobo(activeRequest.requestedAmountKobo)}) as normal, or use
            your credit at your own store.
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
            Your Care Credits at this store have been updated.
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
          <span className={styles.microLabel}>Your credit</span>
          <p className={styles.balanceAmount}>
            {formatKobo(pass.availableKobo)}
          </p>
          <p className={styles.hint}>
            Credit can only be spent at the store that holds it. Show this QR or
            6-character code there, then read the 4-digit PIN to the cashier.
          </p>

          <div className={styles.metricsRow}>
            {pass.credits.length === 0 ? (
              <div>
                <span className={styles.microLabel}>Status</span>
                <span className={styles.metricVal}>No credit yet</span>
              </div>
            ) : (
              pass.credits.map((credit) => (
                <div key={credit.storeId} className={styles.creditItem}>
                  <span className={styles.microLabel}>
                    Credit at {credit.storeName}
                  </span>
                  <span className={styles.metricVal}>
                    {formatKobo(credit.goodsKobo)}
                    {credit.deliveryKobo > 0
                      ? ` + ${formatKobo(credit.deliveryKobo)} concierge credit`
                      : ""}
                  </span>
                  {credit.storeInactive && (
                    <span className={styles.creditNoteWarning}>
                      Store paused — contact Gumdrup support to use or transfer
                      these credits.
                    </span>
                  )}
                  {!credit.storeInactive && credit.deliveryInFlight && (
                    <span className={styles.creditNoteWarning}>
                      Personal Shopper delivery in progress — walk-in redemption
                      pauses until you approve the till receipt in{" "}
                      <Link
                        href="/my-list/actions"
                        className={styles.inlineActionLink}
                      >
                        Actions
                      </Link>
                      .
                    </span>
                  )}
                  {!credit.storeInactive && credit.deliveryOnly && (
                    <span className={styles.creditNote}>
                      Delivery only: this store delivers and does not serve
                      walk-ins, so use this credit with a Personal Shopper
                      delivery.
                    </span>
                  )}
                  {!credit.storeInactive &&
                    credit.goodsKobo <= 0 &&
                    credit.deliveryKobo > 0 && (
                      <span className={styles.creditNote}>
                        Your {formatKobo(credit.deliveryKobo)} concierge credit
                        stays safe and rolls over automatically to your next
                        cycle once items at this store are funded.
                      </span>
                    )}
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {initialPersonalShoppers.map((ps) => {
        const deliveryOnlyMode = Boolean(ps.deliveryOnlyMode);
        return (
        <section
          key={ps.basketId}
          className={styles.storesCard}
          aria-label={
            deliveryOnlyMode
              ? `Delivery for ${ps.basketName}`
              : `Personal Shopper & Delivery for ${ps.basketName}`
          }
        >
          <div className={styles.shopperHeader}>
            <div>
              <span className={styles.microLabel}>
                {deliveryOnlyMode ? "Nationwide delivery" : "Optional delivery"}
              </span>
              <h2 className={styles.cardTitle}>
                {deliveryOnlyMode
                  ? `Delivery · ${ps.basketName}`
                  : `Personal Shopper & Delivery · ${ps.basketName}`}
              </h2>
            </div>
            {ps.alreadyCovered && ps.orderStatus && (
              <span className={styles.distanceBadge}>
                {PERSONAL_SHOPPER_STATUS_LABELS[ps.orderStatus]}
              </span>
            )}
          </div>

          {ps.alreadyCovered ? (
            ps.orderStatus === "awaiting_recipient" ? (
              <>
                <p className={styles.hint}>
                  Booked for this restock
                  {ps.storeName ? ` with ${ps.storeName}` : ""}. Open Actions
                  when you&apos;re available to confirm your drop-off location
                  and notify the store.
                </p>
                <div>
                  <Link
                    href="/my-list/actions"
                    className={styles.shopperBtn}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      textDecoration: "none",
                    }}
                  >
                    Go to Actions to initiate delivery
                  </Link>
                </div>
              </>
            ) : (
              <p className={styles.hint}>
                Booked for this restock
                {ps.storeName ? ` with ${ps.storeName}` : ""}.{" "}
                {deliveryOnlyMode
                  ? `${ps.storeName ?? "The store"} will reach out to confirm delivery.`
                  : "A store concierge will reach out to confirm delivery."}
              </p>
            )
          ) : ps.eligible ? (
            <>
              <p className={styles.hint}>
                {deliveryOnlyMode ? (
                  <>
                    Have <strong>{ps.storeName}</strong> pack and deliver your
                    basket to your door.
                  </>
                ) : (
                  <>
                    Have a concierge at <strong>{ps.storeName}</strong> shop and
                    deliver your basket to your door.
                  </>
                )}
              </p>
              <dl className={styles.shopperBreakdown}>
                {!deliveryOnlyMode && (
                  <div className={styles.shopperBreakdownRow}>
                    <dt>Personal Shopper concierge</dt>
                    <dd>{formatKobo(ps.conciergeFeeKobo)}</dd>
                  </div>
                )}
                <div className={styles.shopperBreakdownRow}>
                  <dt>{deliveryOnlyMode ? "Nationwide delivery" : "Doorstep delivery"}</dt>
                  <dd>{formatKobo(ps.deliveryFeeKobo)}</dd>
                </div>
                <div className={styles.shopperBreakdownTotal}>
                  <dt>{deliveryOnlyMode ? "Delivery total" : "Total upgrade"}</dt>
                  <dd>{formatKobo(ps.feeKobo)}</dd>
                </div>
              </dl>
              {shopperError && shopperError.basketId === ps.basketId && (
                <p className={styles.crossStoreNotice} role="alert">
                  {shopperError.message}
                </p>
              )}
              <div>
                <button
                  type="button"
                  className={styles.shopperBtn}
                  disabled={bookingShopper !== null}
                  onClick={() => handleBookPersonalShopper(ps.basketId)}
                >
                  {bookingShopper === ps.basketId
                    ? "Starting checkout…"
                    : deliveryOnlyMode
                      ? `Book Delivery · ${formatKobo(ps.feeKobo)}`
                      : `Book Personal Shopper · ${formatKobo(ps.feeKobo)}`}
                </button>
              </div>
            </>
          ) : ps.reason === "no_location" ? (
            <p className={styles.hint}>
              Add your delivery address to see the delivery price.
            </p>
          ) : ps.reason === "shopper_off" ? (
            <p className={styles.hint}>
              {deliveryOnlyMode
                ? "You turned delivery off for this basket. Turn it back on in My Basket to book a delivery. Any delivery credit already covered stays yours."
                : "You turned Personal Shopper off for this basket, so collect in store with your Care Pass above. Turn it back on in My Basket to book a delivery. Any delivery credit already covered stays yours."}
            </p>
          ) : ps.reason === "out_of_delivery_range" ? (
            <p className={styles.hint}>
              Your address is outside {ps.storeName ?? "this store"}&apos;s
              delivery radius — redeem in-store with your Care Pass.
            </p>
          ) : (
            <p className={styles.hint}>
              Add items to this basket to unlock doorstep delivery.
            </p>
          )}
        </section>
        );
      })}

      <section className={styles.storesCard}>
        <h2 className={styles.cardTitle}>Partner beauty stores around you</h2>
        <p className={styles.hint}>
          Your Care Credits can only be spent at the store that holds them.
        </p>

        {nearbyStores.length === 0 ? (
          <p className={styles.hint}>
            No partner beauty stores within your radius yet. Update your area in
            Location &amp; Stores.
          </p>
        ) : (
          <div className={styles.storesGrid}>
            {nearbyStores.map((store) => (
              <div key={store.id} className={styles.storeTile}>
                <div>
                  <strong>{store.displayName}</strong>
                  <p className={styles.hint}>
                    {store.hideDistance
                      ? store.acceptsWalkIns
                        ? store.nationwide
                          ? "Delivers nationwide"
                          : store.cityState || store.city
                        : store.nationwide
                          ? "Delivery only · Delivers nationwide"
                          : "Delivery only"
                      : store.acceptsWalkIns
                        ? store.nationwide
                          ? `${store.area}, ${store.city} · Delivers nationwide`
                          : `${store.area}, ${store.city}`
                        : store.nationwide
                          ? `Delivery only · ${store.city} · Delivers nationwide`
                          : `Delivery only · ${store.city}`}
                  </p>
                </div>
                <span className={styles.distanceBadge}>
                  {store.hideDistance
                    ? store.cityState || store.city
                    : `${store.distanceKm.toFixed(1)} km`}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
