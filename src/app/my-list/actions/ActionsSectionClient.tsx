"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import type { ResolvedPlace } from "@/lib/location/places";
import { formatKobo } from "@/lib/money";
import { DELIVERY_ESTIMATE_COPY } from "@/lib/personal-shopper/copy";
import { useRealtime } from "@/lib/realtime/useRealtime";
import type {
  DispatchQuoteDto,
  RecipientActionsOverviewDto,
} from "@/lib/personal-shopper/service";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import { WhatsAppVerifyCard } from "../WhatsAppVerifyCard";
import { TillSpendApproval } from "./TillSpendApproval";
import styles from "../my-list.module.css";

interface ActionsSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
  initialOverview: RecipientActionsOverviewDto;
  topUpPaidNotice?: boolean;
  /** From her WhatsApp / email link (?order=): scroll to that delivery. */
  focusOrderId?: string | null;
}

type ActionsOrder = RecipientActionsOverviewDto["personalShopperOrders"][number];

/** She sees the simple steps (Paid -> Dispatched -> Delivered); before she sends it, it's her move. */
function statusLabel(order: ActionsOrder): string {
  if (order.status === "awaiting_recipient") {
    if (order.storeInactive) return "Store paused";
    if (!order.shopperAllowed) return "Shopper turned off";
    if (order.goodsCreditKobo <= 0) return "Credit rolled over";
    return "Ready for you to send";
  }
  return order.simpleStatus === "delivered" ? "Delivered" : order.simpleStatus === "dispatched" ? "Dispatched" : "Paid";
}

export function ActionsSectionClient({
  initialProfile,
  initialOverview,
  topUpPaidNotice = false,
  focusOrderId = null,
}: ActionsSectionClientProps) {
  const [profile, setProfile] = useState(initialProfile);
  const [overview, setOverview] = useState(initialOverview);
  const router = useRouter();

  // The store claimed, dispatched or delivered, or sent a till total: reload the page's data.
  useEffect(() => setProfile(initialProfile), [initialProfile]);
  useEffect(() => setOverview(initialOverview), [initialOverview]);
  useRealtime(["delivery.updated", "till-spend.updated"], () => router.refresh());

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(
    topUpPaidNotice
      ? "Payment received."
      : null,
  );

  useEffect(() => {
    if (!focusOrderId) return;
    document
      .getElementById(`delivery-${focusOrderId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focusOrderId]);

  return (
    <div className={styles.stack}>
      {error && (
        <div role="alert" className={styles.bannerWarning}>
          {error}
        </div>
      )}
      {success && (
        <div role="status" className={styles.bannerSuccess}>
          {success}
        </div>
      )}

      {/* 1. Required WhatsApp verification gate */}
      {!profile.whatsappConfirmed && (
        <WhatsAppVerifyCard
          profile={profile}
          onProfileUpdated={(next) => {
            setProfile(next);
            setOverview((prev) => ({
              ...prev,
              whatsappConfirmed: next.whatsappConfirmed,
              whatsappVerified: next.whatsappVerified,
              noWhatsappConfirmed: next.noWhatsappConfirmed,
            }));
          }}
        />
      )}

      {/* 1b. Paused store notice for any credits held at an inactive store */}
      {overview.inactiveCreditStores.length > 0 && (
        <section className={styles.card} role="alert" aria-labelledby="actions-paused-stores-title">
          <div className={styles.listHeader}>
            <div>
              <h2 id="actions-paused-stores-title" className={styles.cardTitle}>
                {overview.inactiveCreditStores.length === 1
                  ? `${overview.inactiveCreditStores[0]!.storeName} is currently paused`
                  : "Some partner stores where you hold credit are paused"}
              </h2>
              <p className={styles.hint}>
                Walk-in and Personal Shopper redemptions are temporarily unavailable at{" "}
                {overview.inactiveCreditStores.map((s) => s.storeName).join(", ")}. Your remaining
                Care Credits (
                {overview.inactiveCreditStores
                  .map((s) => {
                    const parts: string[] = [];
                    if (s.goodsKobo > 0) parts.push(`${formatKobo(s.goodsKobo)} goods`);
                    if (s.deliveryKobo > 0) parts.push(`${formatKobo(s.deliveryKobo)} concierge`);
                    return `${s.storeName}: ${parts.join(" + ")}`;
                  })
                  .join("; ")}
                ) are safe — contact Gumdrup support and we&apos;ll help you use or transfer them.
              </p>
            </div>
            <span className={styles.badgeWarning}>Store paused</span>
          </div>
          <div className={styles.rowActions}>
            <a
              href={`mailto:hello@gumdrup.com?subject=${encodeURIComponent(
                `Paused store Care Credits (${overview.inactiveCreditStores.map((s) => s.storeName).join(", ")})`,
              )}`}
              className={styles.primaryButton}
            >
              Contact Gumdrup Support
            </a>
            <Link href="/contact" className={styles.secondaryButton}>
              Support options
            </Link>
          </div>
        </section>
      )}

      {/* 2. One Personal Shopper delivery per basket */}
      {overview.personalShopperOrders.map((psOrder) => (
        <DeliveryOrderCard
          key={psOrder.id}
          psOrder={psOrder}
          overview={overview}
          setError={setError}
          setSuccess={setSuccess}
          onDispatched={() =>
            setOverview((prev) => ({
              ...prev,
              personalShopperOrders: prev.personalShopperOrders.map((o) =>
                o.id === psOrder.id ? { ...o, status: "open" } : o,
              ),
            }))
          }
        />
      ))}

      {/* 2b. Rolled-over Personal Shopper concierge credits without an active order card */}
      {overview.strandedDeliveryCredits.length > 0 && (
        <section className={styles.card} aria-labelledby="actions-rolled-delivery-title">
          <div className={styles.listHeader}>
            <div>
              <h2 id="actions-rolled-delivery-title" className={styles.cardTitle}>
                Rolled-over Personal Shopper concierge credit
              </h2>
              <p className={styles.hint}>
                {overview.strandedDeliveryCredits
                  .map((s) => `${formatKobo(s.deliveryKobo)} at ${s.storeName}`)
                  .join(" · ")}{" "}
                — your prepaid delivery credit stays safe and rolls over automatically for your next
                restock cycle once items at{" "}
                {overview.strandedDeliveryCredits.length === 1 ? "that store" : "those stores"} are
                funded.
              </p>
            </div>
            <span className={styles.badgeSuccess}>Rolled over</span>
          </div>
          <div className={styles.rowActions}>
            <Link href="/my-list" className={styles.secondaryButton}>
              View My Basket
            </Link>
          </div>
        </section>
      )}

      {/* 3. Walk-in in-store redemption card */}
      {overview.canWalkInRedeem && (
        <section className={styles.card} aria-labelledby="actions-walkin-title">
          <div className={styles.listHeader}>
            <div>
              <h2 id="actions-walkin-title" className={styles.cardTitle}>
                Walk-in store redemption
              </h2>
              <p className={styles.hint}>
                You have{" "}
                <strong>
                  {formatKobo(
                    Math.max(
                      0,
                      overview.availableCreditsKobo -
                        overview.inactiveCreditStores.reduce(
                          (sum, s) => sum + s.goodsKobo,
                          0,
                        ),
                    ),
                  )}
                </strong>{" "}
                of credit ready to redeem at your store.
              </p>
            </div>
            {overview.cycleReady && (
              <span className={styles.badgeSuccess}>Ready to redeem</span>
            )}
          </div>
          <div className={styles.rowActions}>
            <Link href="/my-list/care-pass" className={styles.primaryButton}>
              Open Care Pass
            </Link>
          </div>
        </section>
      )}

      {/* 4. All caught up state */}
      {profile.whatsappConfirmed &&
        overview.personalShopperOrders.length === 0 &&
        overview.inactiveCreditStores.length === 0 &&
        overview.strandedDeliveryCredits.length === 0 &&
        !overview.canWalkInRedeem && (
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>You&apos;re all caught up</h2>
            <p className={styles.hint}>
              When your basket fills up or your gifting cutoff passes, your
              walk-in Care Pass and delivery controls appear here.
            </p>
            <div className={styles.rowActions}>
              <Link href="/my-list" className={styles.secondaryButton}>
                View My Basket
              </Link>
              <Link href="/my-list/link" className={styles.primaryButton}>
                Share My Link
              </Link>
            </div>
          </section>
        )}
    </div>
  );
}

function DeliveryOrderCard({
  psOrder,
  overview,
  setError,
  setSuccess,
  onDispatched,
}: {
  psOrder: ActionsOrder;
  overview: RecipientActionsOverviewDto;
  setError: (message: string | null) => void;
  setSuccess: (message: string | null) => void;
  onDispatched: () => void;
}) {
  const router = useRouter();
  const [useDifferentLocation, setUseDifferentLocation] = useState(false);
  const [customPlace, setCustomPlace] = useState<ResolvedPlace | null>(null);
  const [quote, setQuote] = useState<DispatchQuoteDto | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [closeEarlyConfirmed, setCloseEarlyConfirmed] = useState(false);
  const [dispatching, setDispatching] = useState(false);

  async function handleSelectCustomPlace(place: ResolvedPlace | null) {
    setCustomPlace(place);
    setQuote(null);
    setError(null);
    if (!place) return;

    setQuoting(true);
    try {
      const res = await fetch("/api/me/personal-shopper/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: psOrder.id,
          location: {
            formattedAddress: place.formattedAddress,
            area: place.area,
            city: place.city,
            lat: place.lat,
            lng: place.lng,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.quote) {
        setError(data.error ?? "Could not calculate delivery price.");
        return;
      }
      setQuote(data.quote as DispatchQuoteDto);
    } catch {
      setError("Network error calculating delivery price.");
    } finally {
      setQuoting(false);
    }
  }

  async function handleDispatch(overrideOriginalAddress = false) {
    setError(null);
    setSuccess(null);

    const sendingCustom = !overrideOriginalAddress && useDifferentLocation;
    if (sendingCustom && !customPlace) {
      setError("Select your one-off drop-off address first.");
      return;
    }
    if (sendingCustom && quote && !quote.inRange) {
      setError(
        `That drop-off is outside ${psOrder.storeName}'s ${quote.maxDeliveryRadiusKm} km delivery radius.`,
      );
      return;
    }

    setDispatching(true);
    try {
      const res = await fetch("/api/me/personal-shopper/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: psOrder.id,
          closeCycleEarly: !psOrder.cycleReady && closeEarlyConfirmed,
          customLocation:
            sendingCustom && customPlace
              ? {
                  formattedAddress: customPlace.formattedAddress,
                  area: customPlace.area,
                  city: customPlace.city,
                  lat: customPlace.lat,
                  lng: customPlace.lng,
                }
              : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not initiate delivery right now.");
        return;
      }

      const balanceDueKobo = typeof data.balanceDueKobo === "number" ? data.balanceDueKobo : 0;
      setSuccess(
        balanceDueKobo > 0
          ? `Sent to ${psOrder.storeName}! The final delivery cost is ${formatKobo(balanceDueKobo)} more than your delivery credit, so the store will call you for the balance before dispatching.`
          : psOrder.deliveryOnlyMode
            ? `Sent to ${psOrder.storeName}! The store will reach out to confirm your drop-off.`
            : `Sent to ${psOrder.storeName}! A store concierge will reach out to confirm your drop-off.`,
      );
      onDispatched();
      router.refresh();
    } catch {
      setError("Network error while initiating delivery.");
    } finally {
      setDispatching(false);
    }
  }

  const readyToTapDispatch =
    psOrder.canInitiateDelivery ||
    (psOrder.canCloseEarlyAndDeliver && closeEarlyConfirmed);
  const customOutOfRange = Boolean(useDifferentLocation && quote && !quote.inRange);

  return (
        <section
          id={`delivery-${psOrder.id}`}
          className={styles.card}
          aria-labelledby={`actions-delivery-${psOrder.id}`}
        >
          <div className={styles.listHeader}>
            <div>
              <h2 id={`actions-delivery-${psOrder.id}`} className={styles.cardTitle}>
                {psOrder.deliveryOnlyMode
                  ? `Delivery · ${psOrder.basketName}`
                  : `Personal Shopper delivery · ${psOrder.basketName}`}
              </h2>
              <p className={styles.hint}>
                {psOrder.storeName} ·{" "}
                {formatKobo(psOrder.goodsCreditKobo)} credit ·{" "}
                {formatKobo(psOrder.deliveryCreditKobo)}{" "}
                {psOrder.deliveryOnlyMode ? "delivery credit" : "concierge credit"}
              </p>
            </div>
            <span
              className={
                psOrder.status === "awaiting_recipient"
                  ? styles.badgeWarning
                  : styles.badgeSuccess
              }
            >
              {statusLabel(psOrder)}
            </span>
          </div>

          {psOrder.status === "awaiting_recipient" ? (
            psOrder.storeInactive ? (
              <div className={styles.form}>
                <div role="alert" className={styles.bannerWarning}>
                  {psOrder.storeName} is currently paused on Gumdrup, so{" "}
                  {psOrder.deliveryOnlyMode ? "delivery" : "Personal Shopper delivery"}{" "}
                  is temporarily unavailable. Your Care Credits are safe — contact
                  Gumdrup support so we can help.
                </div>
                <div className={styles.rowActions}>
                  <a
                    href={`mailto:hello@gumdrup.com?subject=${encodeURIComponent(
                      `Paused store delivery (${psOrder.storeName})`,
                    )}`}
                    className={styles.primaryButton}
                  >
                    Contact Gumdrup Support
                  </a>
                </div>
              </div>
            ) : !psOrder.shopperAllowed ? (
              <div className={styles.form}>
                <div role="status" className={styles.multiStoreNotice}>
                  <strong>
                    {psOrder.deliveryOnlyMode ? "Delivery" : "Personal Shopper"} is turned
                    off for {psOrder.basketName}
                  </strong>
                  <span>
                    Your{" "}
                    {psOrder.deliveryCreditKobo > 0
                      ? `${formatKobo(psOrder.deliveryCreditKobo)} ${psOrder.deliveryOnlyMode ? "delivery credit" : "concierge credit"}`
                      : psOrder.deliveryOnlyMode
                        ? "delivery credit"
                        : "concierge credit"}{" "}
                    stays safe and rolls over automatically. Turn{" "}
                    {psOrder.deliveryOnlyMode ? "delivery" : "Personal Shopper"} back on in
                    My Basket whenever you want doorstep delivery
                    {psOrder.deliveryOnlyMode
                      ? "."
                      : ", or redeem your goods credit in store with your Care Pass."}
                  </span>
                </div>
                <div className={styles.rowActions}>
                  <Link href="/my-list" className={styles.secondaryButton}>
                    Manage in My Basket
                  </Link>
                  {psOrder.goodsCreditKobo > 0 && (
                    <Link href="/my-list/care-pass" className={styles.primaryButton}>
                      Open Care Pass
                    </Link>
                  )}
                </div>
              </div>
            ) : psOrder.goodsCreditKobo <= 0 ? (
              <div className={styles.form}>
                <div role="status" className={styles.multiStoreNotice}>
                  <strong>
                    Your{" "}
                    {psOrder.deliveryCreditKobo > 0
                      ? `${formatKobo(psOrder.deliveryCreditKobo)} ${psOrder.deliveryOnlyMode ? "delivery credit" : "concierge credit"}`
                      : "delivery credit"}{" "}
                    rolls over safely
                  </strong>
                  <span>
                    You currently have ₦0 goods credit at {psOrder.storeName} (for
                    example, if you already redeemed this cycle&apos;s gifts in
                    store or no gifts have landed yet). Your prepaid{" "}
                    {psOrder.deliveryOnlyMode ? "delivery" : "Personal Shopper"}{" "}
                    credit is never lost — it rolls over automatically and
                    unlocks as soon as items at {psOrder.storeName} are funded.
                  </span>
                </div>
                <div className={styles.rowActions}>
                  <Link href="/my-list/link" className={styles.secondaryButton}>
                    Share My Link
                  </Link>
                </div>
              </div>
            ) : (
            <div className={styles.form}>
              <p className={styles.hint}>
                We haven&apos;t sent this to {psOrder.storeName} yet so you can
                initiate delivery whenever you&apos;re available.
              </p>

              <div className={styles.locationSummaryBar}>
                <span>
                  <strong>Saved delivery address:</strong>{" "}
                  {psOrder.deliveryAddress ||
                    `${psOrder.deliveryArea}, ${psOrder.deliveryCity}`}{" "}
                  (delivery quoted at {formatKobo(psOrder.quotedDeliveryCostKobo)})
                </span>
              </div>
              <p className={styles.hint}>{DELIVERY_ESTIMATE_COPY}</p>

              <label className={styles.reminderToggle}>
                <input
                  type="checkbox"
                  checked={useDifferentLocation}
                  disabled={dispatching}
                  onChange={(e) => {
                    setUseDifferentLocation(e.target.checked);
                    setError(null);
                    if (!e.target.checked) {
                      setCustomPlace(null);
                      setQuote(null);
                    }
                  }}
                />
                <span>
                  <strong>Deliver somewhere else this time (e.g. work)</strong>
                  <span className={styles.reminderSub}>
                    One-off drop-off only — your main saved address stays
                    unchanged.
                  </span>
                </span>
              </label>

              {useDifferentLocation && (
                <div className={styles.form}>
                  <LocationAutocomplete
                    label="One-off drop-off address"
                    placeholder="Search your office, estate, or street…"
                    value={customPlace}
                    onSelect={handleSelectCustomPlace}
                  />

                  {quoting && (
                    <p className={styles.hint}>Checking distance &amp; fee…</p>
                  )}

                  {quote && !quote.inRange && (
                    <div role="alert" className={styles.bannerWarning}>
                      This spot ({quote.distanceKm.toFixed(1)} km) is outside{" "}
                      {psOrder.storeName}&apos;s {quote.maxDeliveryRadiusKm} km
                      delivery radius. Pick a closer location or deliver to your
                      original address if someone is there to collect it.
                    </div>
                  )}

                  {quote && quote.inRange && quote.balanceDueKobo === 0 && (
                    <div role="status" className={styles.bannerSuccess}>
                      Covered by your {psOrder.deliveryOnlyMode ? "delivery" : "concierge"} credit: ₦0 extra.
                    </div>
                  )}

                  {quote && quote.inRange && quote.balanceDueKobo > 0 && (
                    <div role="status" className={styles.multiStoreNotice}>
                      <strong>About {formatKobo(quote.balanceDueKobo)} more for this drop-off</strong>
                      <span>
                        {psOrder.deliveryOnlyMode
                          ? `This drop-off needs ${formatKobo(quote.dueKobo)} for delivery, and your delivery credit is ${formatKobo(quote.deliveryCreditKobo)}. `
                          : `This drop-off (${quote.distanceKm.toFixed(1)} km by road) needs ${formatKobo(quote.dueKobo)} for the shopper and delivery, and your concierge credit is ${formatKobo(quote.deliveryCreditKobo)}. `}
                        {psOrder.storeName} will call you for the balance before dispatching,
                        or send it to your saved address instead.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {!psOrder.cycleReady && (
                <div className={styles.reminderBox}>
                  {psOrder.canCloseEarlyAndDeliver ? (
                    <label className={styles.reminderToggle}>
                      <input
                        type="checkbox"
                        checked={closeEarlyConfirmed}
                        disabled={dispatching}
                        onChange={(e) => setCloseEarlyConfirmed(e.target.checked)}
                      />
                      <span>
                        <strong>
                          Close this basket early &amp; deliver what&apos;s funded
                        </strong>
                        <span className={styles.reminderSub}>
                          {psOrder.basketGiftedItemCount} of {psOrder.basketListedItemCount}{" "}
                          items funded in this basket so far
                          {overview.giftingCutoffDate
                            ? ` (cutoff ${overview.giftingCutoffDate})`
                            : ""}
                          . This basket then takes no more gifts until your other
                          baskets are done too; then they all reopen for your next restock.
                        </span>
                      </span>
                    </label>
                  ) : (
                    <p className={styles.hint}>
                      Delivery unlocks once at least one item at {psOrder.storeName} is
                      funded.
                    </p>
                  )}
                </div>
              )}

              <div className={styles.rowActions}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={
                    dispatching ||
                    quoting ||
                    customOutOfRange ||
                    (useDifferentLocation && !customPlace) ||
                    !readyToTapDispatch
                  }
                  onClick={() => handleDispatch(false)}
                >
                  {dispatching ? "Sending to store…" : "Confirm & notify store to deliver"}
                </button>
              </div>
            </div>
            )
          ) : (
            <div className={styles.form}>
              {psOrder.tillSpend && (
                <TillSpendApproval
                  orderId={psOrder.id}
                  storeName={psOrder.storeName}
                  spend={psOrder.tillSpend}
                  setError={setError}
                  setSuccess={setSuccess}
                />
              )}
              <div className={styles.locationSummaryBar}>
                <span>
                  <strong>Drop-off:</strong>{" "}
                  {psOrder.deliveryAddress ||
                    `${psOrder.deliveryArea}, ${psOrder.deliveryCity}`}
                  {psOrder.customLocationUsed ? " (one-off address)" : ""}
                </span>
              </div>
              <DeliveryProgress order={psOrder} />
              {psOrder.balanceDueKobo > 0 && psOrder.simpleStatus === "paid" && (
                <div role="status" className={styles.multiStoreNotice}>
                  <strong>Balance to pay the store: {formatKobo(psOrder.balanceDueKobo)}</strong>
                  <span>
                    The final delivery cost came to more than your delivery credit.{" "}
                    {psOrder.storeName} will call you to collect it before dispatching.
                  </span>
                </div>
              )}
            </div>
          )}
        </section>
  );
}

/** Paid -> Dispatched -> Delivered, with the store's tracking link or note once dispatched. */
export function DeliveryProgress({
  order,
}: {
  order: Pick<ActionsOrder, "simpleStatus" | "trackingUrl" | "trackingNote" | "storeName">;
}) {
  const steps = ["paid", "dispatched", "delivered"] as const;
  const reached = steps.indexOf(order.simpleStatus);
  const label = { paid: "Paid", dispatched: "Dispatched", delivered: "Delivered" } as const;
  return (
    <div className={styles.form}>
      <ol className={styles.deliverySteps} aria-label="Delivery status">
        {steps.map((step, i) => (
          <li
            key={step}
            className={i <= reached ? styles.deliveryStepDone : styles.deliveryStep}
            aria-current={i === reached ? "step" : undefined}
          >
            {label[step]}
          </li>
        ))}
      </ol>
      {order.simpleStatus !== "paid" && (order.trackingUrl || order.trackingNote) && (
        <p className={styles.hint}>
          {order.trackingNote ? <>{order.storeName}: {order.trackingNote} </> : null}
          {order.trackingUrl ? (
            <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer nofollow">
              Track the rider
            </a>
          ) : null}
        </p>
      )}
    </div>
  );
}
