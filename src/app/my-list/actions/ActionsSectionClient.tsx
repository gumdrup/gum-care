"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import type { ResolvedPlace } from "@/lib/location/places";
import { formatKobo } from "@/lib/money";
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

const DELIVERY_STATUS_LABELS: Record<
  RecipientActionsOverviewDto["personalShopperOrders"][number]["status"],
  string
> = {
  awaiting_recipient: "Ready for you to initiate",
  open: "Sent to store — waiting for concierge",
  claimed: "Claimed by store concierge",
  shopping: "Shopping in store",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
};

export function ActionsSectionClient({
  initialProfile,
  initialOverview,
  topUpPaidNotice = false,
  focusOrderId = null,
}: ActionsSectionClientProps) {
  const [profile, setProfile] = useState(initialProfile);
  const [overview, setOverview] = useState(initialOverview);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(
    topUpPaidNotice
      ? "Payment received. Your delivery is being sent to the store."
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

      {/* 3. Walk-in in-store redemption card */}
      {overview.availableCreditsKobo > 0 && (
        <section className={styles.card} aria-labelledby="actions-walkin-title">
          <div className={styles.listHeader}>
            <div>
              <h2 id="actions-walkin-title" className={styles.cardTitle}>
                Walk-in store redemption
              </h2>
              <p className={styles.hint}>
                You have{" "}
                <strong>{formatKobo(overview.availableCreditsKobo)}</strong> of
                credit ready to redeem at your store.
              </p>
            </div>
            {overview.cycleReady && (
              <span className={styles.badgeSuccess}>Cycle ready</span>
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
        overview.availableCreditsKobo <= 0 && (
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>You&apos;re all caught up</h2>
            <p className={styles.hint}>
              When your basket fills up or your cycle closes, you&apos;ll see
              your walk-in redemption or delivery controls right here.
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
  psOrder: RecipientActionsOverviewDto["personalShopperOrders"][number];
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
          closeCycleEarly: !overview.cycleReady && closeEarlyConfirmed,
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

      if (data.requiresTopUp && typeof data.checkoutUrl === "string") {
        window.location.assign(data.checkoutUrl);
        return;
      }

      setSuccess(
        `Sent to ${psOrder.storeName}! A store concierge will reach out to confirm your drop-off.`,
      );
      onDispatched();
      router.refresh();
    } catch {
      setError("Network error while initiating delivery.");
    } finally {
      setDispatching(false);
    }
  }

  async function handlePayRiderTopUp(orderId: string) {
    setError(null);
    setDispatching(true);
    try {
      const res = await fetch("/api/me/personal-shopper/rider-topup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const data = await res.json();
      if (!res.ok || typeof data.checkoutUrl !== "string") {
        setError(data.error ?? "Could not start the payment.");
        return;
      }
      window.location.assign(data.checkoutUrl);
    } catch {
      setError("Network error starting the payment.");
    } finally {
      setDispatching(false);
    }
  }

  const readyToTapDispatch =
    overview.cycleReady || (overview.canCloseEarlyAndDeliver && closeEarlyConfirmed);
  const needsTopUp = Boolean(
    useDifferentLocation && quote && quote.inRange && quote.shortfallKobo > 0,
  );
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
                Personal Shopper delivery · {psOrder.basketName}
              </h2>
              <p className={styles.hint}>
                {psOrder.storeName} ·{" "}
                {formatKobo(psOrder.goodsCreditKobo)} credit ·{" "}
                {formatKobo(psOrder.deliveryCreditKobo)} delivery credit
              </p>
            </div>
            <span
              className={
                psOrder.status === "awaiting_recipient"
                  ? styles.badgeWarning
                  : styles.badgeSuccess
              }
            >
              {DELIVERY_STATUS_LABELS[psOrder.status]}
            </span>
          </div>

          {psOrder.status === "awaiting_recipient" ? (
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
                  (delivery quoted at {formatKobo(psOrder.quotedDeliveryCostKobo)}; the
                  final cost is worked out from the real distance when you send it)
                </span>
              </div>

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

                  {quote && quote.inRange && quote.shortfallKobo === 0 && (
                    <div role="status" className={styles.bannerSuccess}>
                      Covered by your delivery credit: ₦0 extra.
                    </div>
                  )}

                  {quote && quote.inRange && quote.shortfallKobo > 0 && (
                    <div role="status" className={styles.multiStoreNotice}>
                      <strong>
                        Extra delivery fee: +{formatKobo(quote.shortfallKobo)}
                      </strong>
                      <span>
                        This drop-off ({quote.distanceKm.toFixed(1)} km) costs{" "}
                        {formatKobo(quote.deliveryCostKobo)} for delivery plus your{" "}
                        {formatKobo(psOrder.conciergeFeeKobo)} concierge fee, and your
                        delivery credit is {formatKobo(quote.deliveryCreditKobo)}. Pay
                        the difference or send to your saved address.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {!overview.cycleReady && (
                <div className={styles.reminderBox}>
                  {overview.availableCreditsKobo > 0 ? (
                    <label className={styles.reminderToggle}>
                      <input
                        type="checkbox"
                        checked={closeEarlyConfirmed}
                        disabled={dispatching}
                        onChange={(e) => setCloseEarlyConfirmed(e.target.checked)}
                      />
                      <span>
                        <strong>
                          Close this cycle early &amp; deliver what&apos;s funded
                        </strong>
                        <span className={styles.reminderSub}>
                          {overview.giftedItemCount} of {overview.listedItemCount}{" "}
                          items funded so far
                          {overview.giftingCutoffDate
                            ? ` (cutoff ${overview.giftingCutoffDate})`
                            : ""}
                          . Closing early moves any later gifts to your next
                          cycle.
                        </span>
                      </span>
                    </label>
                  ) : (
                    <p className={styles.hint}>
                      Delivery unlocks once at least one item in your basket is
                      funded.
                    </p>
                  )}
                </div>
              )}

              <div className={styles.rowActions}>
                {needsTopUp ? (
                  <>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={dispatching || quoting || !readyToTapDispatch}
                      onClick={() => handleDispatch(false)}
                    >
                      {dispatching
                        ? "Starting checkout…"
                        : `Pay +${formatKobo(quote?.shortfallKobo ?? 0)} & deliver here`}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={dispatching || !readyToTapDispatch}
                      onClick={() => {
                        setUseDifferentLocation(false);
                        setCustomPlace(null);
                        setQuote(null);
                        void handleDispatch(true);
                      }}
                    >
                      Deliver to my saved address
                    </button>
                  </>
                ) : (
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
                    {dispatching
                      ? "Sending to store…"
                      : "Confirm & notify store to deliver"}
                  </button>
                )}
              </div>
            </div>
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
              {psOrder.riderTopUpDueKobo > 0 && (
                <div role="status" className={styles.multiStoreNotice}>
                  <strong>Rider fare top-up: {formatKobo(psOrder.riderTopUpDueKobo)}</strong>
                  <span>
                    The rider fare came to more than the delivery cost. Your delivery
                    credit covered part of it; this is the rest, paid to {psOrder.storeName}.
                  </span>
                </div>
              )}
              <div className={styles.rowActions}>
                {psOrder.riderTopUpDueKobo > 0 && (
                  <button
                    type="button"
                    className={styles.primaryButton}
                    disabled={dispatching}
                    onClick={() => void handlePayRiderTopUp(psOrder.id)}
                  >
                    Pay {formatKobo(psOrder.riderTopUpDueKobo)}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
  );
}
