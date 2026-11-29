"use client";

import { useState, useTransition, type ChangeEvent } from "react";
import type {
  CashierInitiationResultDto,
  VerifiedReceiptDto,
} from "@/lib/care-pass/service";
import { formatKobo } from "@/lib/money";
import type { PartnerDeliveryOrderDto } from "@/lib/personal-shopper/service";
import {
  advancePartnerDeliveryStatusAction,
  attachPartnerDeliveryRedemptionAction,
  claimPartnerDeliveryAction,
  refreshPartnerDeliveriesAction,
  requestPartnerRiderAdjustmentAction,
} from "./actions";
import styles from "./partner.module.css";

interface PartnerDeliveriesTabProps {
  storeId: string;
  deliveries: PartnerDeliveryOrderDto[];
  onDeliveriesChange: (next: PartnerDeliveryOrderDto[]) => void;
}

const STATUS_LABELS: Record<PartnerDeliveryOrderDto["status"], string> = {
  awaiting_recipient: "Awaiting customer",
  open: "Unclaimed",
  claimed: "Claimed",
  shopping: "Shopping",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
};

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

type DeliverySubTab = "unclaimed" | "active" | "completed";

export function PartnerDeliveriesTab({
  storeId,
  deliveries,
  onDeliveriesChange,
}: PartnerDeliveriesTabProps) {
  const [subTab, setSubTab] = useState<DeliverySubTab>(() => {
    if (deliveries.some((d) => d.status === "open")) return "unclaimed";
    if (
      deliveries.some(
        (d) =>
          d.status === "claimed" ||
          d.status === "shopping" ||
          d.status === "out_for_delivery",
      )
    ) {
      return "active";
    }
    return "unclaimed";
  });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Per-order till PIN verification state
  const [tillAmounts, setTillAmounts] = useState<Record<string, string>>({});
  const [pinDrafts, setPinDrafts] = useState<Record<string, string>>({});
  const [initiations, setInitiations] = useState<
    Record<string, CashierInitiationResultDto>
  >({});
  const [receiptUrls, setReceiptUrls] = useState<Record<string, string>>({});
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  // Per-order rider fare adjustment form state
  const [adjOpenIds, setAdjOpenIds] = useState<Record<string, boolean>>({});
  const [adjActualFareNaira, setAdjActualFareNaira] = useState<
    Record<string, string>
  >({});
  const [adjReceiptUrls, setAdjReceiptUrls] = useState<Record<string, string>>(
    {},
  );
  const [adjNotes, setAdjNotes] = useState<Record<string, string>>({});

  function handleClaim(orderId: string) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const res = await claimPartnerDeliveryAction({ storeId, orderId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onDeliveriesChange(res.deliveries);
      setSuccess(res.message);
      setSubTab("active");
    });
  }

  function handleRefresh() {
    setError(null);
    startTransition(async () => {
      const res = await refreshPartnerDeliveriesAction({ storeId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onDeliveriesChange(res.deliveries);
    });
  }

  function handleAdvance(
    orderId: string,
    nextStatus: "shopping" | "out_for_delivery" | "delivered",
  ) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const res = await advancePartnerDeliveryStatusAction({
        storeId,
        orderId,
        nextStatus,
        tillReceiptPhotoUrl: receiptUrls[orderId] || undefined,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onDeliveriesChange(res.deliveries);
      setSuccess(res.message);
      if (nextStatus === "delivered") {
        setSubTab("completed");
      }
    });
  }

  async function handleRequestTillPin(order: PartnerDeliveryOrderDto) {
    if (!order.passCode) return;
    setError(null);
    setSuccess(null);
    const naira = Number(tillAmounts[order.id]);
    if (!Number.isFinite(naira) || naira <= 0) {
      setError("Enter a valid till total in Naira first.");
      return;
    }

    setBusyOrderId(order.id);
    try {
      const res = await fetch("/api/partner/redeem/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawCodeOrQr: order.passCode,
          storeId,
          amountKobo: Math.round(naira * 100),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not send PIN request to customer.");
        return;
      }
      setInitiations((prev) => ({
        ...prev,
        [order.id]: data as CashierInitiationResultDto,
      }));
      setPinDrafts((prev) => ({ ...prev, [order.id]: "" }));
    } catch {
      setError("Network error requesting customer PIN.");
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleVerifyTillPin(order: PartnerDeliveryOrderDto) {
    const init = initiations[order.id];
    if (!init || init.status !== "awaiting_pin") return;
    const pin = (pinDrafts[order.id] ?? "").trim();
    if (pin.length !== 4) {
      setError("Enter the 4-digit PIN from the customer.");
      return;
    }

    setError(null);
    setSuccess(null);
    setBusyOrderId(order.id);
    try {
      const res = await fetch("/api/partner/redeem/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          redemptionId: init.redemptionId,
          storeId,
          pin,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not verify PIN.");
        return;
      }
      const verified = data as VerifiedReceiptDto;
      const attach = await attachPartnerDeliveryRedemptionAction({
        storeId,
        orderId: order.id,
        redemptionId: verified.redemptionId,
        tillAmountKobo: verified.amountKobo,
        tillReceiptPhotoUrl: receiptUrls[order.id] || undefined,
      });
      if (!attach.ok) {
        setError(attach.error);
        return;
      }
      onDeliveriesChange(attach.deliveries);
      setInitiations((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
      setSuccess(
        `Verified ${formatKobo(verified.amountKobo)} (${verified.receiptCode}) and linked to delivery.`,
      );
    } catch {
      setError("Network error verifying customer PIN.");
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleReceiptUpload(
    orderId: string,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setBusyOrderId(orderId);
    try {
      const signRes = await fetch("/api/partner/deliveries/receipt-upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId,
          contentType: file.type,
          sizeBytes: file.size,
        }),
      });
      const signed = await signRes.json();
      if (!signRes.ok) {
        setError(signed.error ?? "Could not upload till receipt photo.");
        return;
      }
      const putRes = await fetch(signed.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!putRes.ok) {
        setError("Receipt photo upload failed. Please try again.");
        return;
      }
      setReceiptUrls((prev) => ({ ...prev, [orderId]: signed.publicUrl }));
      setSuccess("Till receipt photo attached.");
    } catch {
      setError("Network error uploading till receipt photo.");
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleRiderReceiptUpload(
    orderId: string,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setBusyOrderId(orderId);
    try {
      const signRes = await fetch("/api/partner/deliveries/receipt-upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId,
          contentType: file.type,
          sizeBytes: file.size,
        }),
      });
      const signed = await signRes.json();
      if (!signRes.ok) {
        setError(signed.error ?? "Could not upload rider receipt screenshot.");
        return;
      }
      const putRes = await fetch(signed.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!putRes.ok) {
        setError("Rider receipt upload failed. Please try again.");
        return;
      }
      setAdjReceiptUrls((prev) => ({ ...prev, [orderId]: signed.publicUrl }));
      setSuccess("Rider receipt screenshot uploaded.");
    } catch {
      setError("Network error uploading rider receipt screenshot.");
    } finally {
      setBusyOrderId(null);
    }
  }

  function handleSubmitRiderAdjustment(order: PartnerDeliveryOrderDto) {
    setError(null);
    setSuccess(null);
    const fareNaira = Number(adjActualFareNaira[order.id]);
    const receiptPhotoUrl = (adjReceiptUrls[order.id] ?? "").trim();
    if (!Number.isFinite(fareNaira) || fareNaira <= 0) {
      setError("Enter the actual rider fare paid in Naira.");
      return;
    }
    if (!receiptPhotoUrl) {
      setError("Upload the Bolt/inDrive or rider receipt screenshot first.");
      return;
    }

    startTransition(async () => {
      const res = await requestPartnerRiderAdjustmentAction({
        storeId,
        orderId: order.id,
        actualFareKobo: Math.round(fareNaira * 100),
        receiptPhotoUrl,
        note: adjNotes[order.id]?.trim() || undefined,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onDeliveriesChange(res.deliveries);
      setAdjOpenIds((prev) => ({ ...prev, [order.id]: false }));
      setSuccess(res.message);
    });
  }

  const openOrders = deliveries.filter((d) => d.status === "open");
  const activeOrders = deliveries.filter(
    (d) =>
      d.status === "claimed" ||
      d.status === "shopping" ||
      d.status === "out_for_delivery",
  );
  const completedOrders = deliveries.filter((d) => d.status === "delivered");

  return (
    <div className={styles.stack}>
      <div className={styles.cardTop}>
        <p className={styles.subtitle}>
          Store-dispatched delivery (your rider / Bolt / inDrive). You receive
          100% of the delivery allowance — keep any surplus.
        </p>
        <button
          type="button"
          className={styles.secondaryBtn}
          disabled={isPending}
          onClick={handleRefresh}
        >
          {isPending ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.bannerOk} role="status">
          {success}
        </p>
      )}

      <div
        className={styles.subTabBar}
        role="tablist"
        aria-label="Delivery order queues"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "unclaimed"}
          className={
            subTab === "unclaimed"
              ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
              : styles.subTabBtn
          }
          onClick={() => setSubTab("unclaimed")}
        >
          <span>Unclaimed</span>
          <span
            className={
              openOrders.length > 0 ? styles.badgeWarn : styles.badgeNeutral
            }
          >
            {openOrders.length}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "active"}
          className={
            subTab === "active"
              ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
              : styles.subTabBtn
          }
          onClick={() => setSubTab("active")}
        >
          <span>In Progress</span>
          <span
            className={
              activeOrders.length > 0 ? styles.badgeOk : styles.badgeNeutral
            }
          >
            {activeOrders.length}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "completed"}
          className={
            subTab === "completed"
              ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
              : styles.subTabBtn
          }
          onClick={() => setSubTab("completed")}
        >
          <span>Completed</span>
          <span className={styles.badgeNeutral}>{completedOrders.length}</span>
        </button>
      </div>

      {/* UNCLAIMED ORDERS */}
      {subTab === "unclaimed" && (
      <section className={styles.card}>
        <div className={styles.cardTop}>
          <h2 className={styles.cardTitle}>
            Waiting to be claimed ({openOrders.length})
          </h2>
          {openOrders.length > 0 && (
            <span className={styles.badgeWarn}>Action needed</span>
          )}
        </div>

        {openOrders.length === 0 ? (
          <p className={styles.subtitle}>
            No unclaimed Personal Shopper orders right now. New paid orders will
            chime and appear here automatically.
          </p>
        ) : (
          <div className={styles.deliveryGrid}>
            {openOrders.map((order) => (
              <article key={order.id} className={styles.deliveryCard}>
                <div className={styles.cardTop}>
                  <strong>
                    {order.deliveryArea}, {order.deliveryCity}
                  </strong>
                  <span className={styles.badgeWarn}>
                    Waiting {order.waitingMinutes}m
                  </span>
                </div>
                <p className={styles.storeMeta}>
                  Distance: ~{order.distanceKm.toFixed(1)} km · Concierge{" "}
                  {formatKobo(order.conciergeFeeKobo)} + Delivery{" "}
                  {formatKobo(order.deliveryAllowanceKobo)} ={" "}
                  <strong>{formatKobo(order.storePayoutTotalKobo)}</strong>{" "}
                  payout (+ 100% till spend)
                </p>
                <p className={styles.storeMeta}>
                  Claim this order to unlock the customer&apos;s phone, delivery
                  address, and funded basket.
                </p>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={isPending}
                    onClick={() => handleClaim(order.id)}
                  >
                    {isPending ? "Claiming…" : "Claim order"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      )}

      {/* ACTIVE CONCIERGE ORDERS */}
      {subTab === "active" && (
      <section className={styles.card}>
        <h2 className={styles.cardTitle}>
          Active Personal Shopper orders ({activeOrders.length})
        </h2>

        {activeOrders.length === 0 ? (
          <p className={styles.subtitle}>
            No active deliveries in progress right now.
          </p>
        ) : (
          <div className={styles.deliveryGrid}>
            {activeOrders.map((order) => {
              const init = initiations[order.id];
              const isBusy = busyOrderId === order.id || isPending;
              const attachedReceipt =
                receiptUrls[order.id] ?? order.tillReceiptPhotoUrl;

              return (
                <article key={order.id} className={styles.deliveryCard}>
                  <div className={styles.cardTop}>
                    <div>
                      <strong>{order.recipientName}</strong> ·{" "}
                      <span>{order.deliveryArea}</span>
                      <div className={styles.storeMeta}>
                        Claimed by {order.claimedByEmail} · Payout on delivery:{" "}
                        <strong>{formatKobo(order.storePayoutTotalKobo)}</strong>
                      </div>
                    </div>
                    <span className={styles.badgeOk}>
                      {STATUS_LABELS[order.status]}
                    </span>
                  </div>

                  {/* Step 1: Confirm Address & Contact Customer */}
                  <div className={styles.deliverySubBox}>
                    <span className={styles.label}>
                      Drop-off address &amp; customer contact
                    </span>
                    <p className={styles.deliveryAddress}>
                      {order.deliveryAddress || `${order.deliveryArea}, ${order.deliveryCity}`}
                    </p>
                    <div className={styles.actions}>
                      {order.recipientPhone && (
                        <a
                          href={`tel:${order.recipientPhone}`}
                          className={styles.secondaryBtn}
                          style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}
                        >
                          Call customer
                        </a>
                      )}
                      {order.recipientWhatsappUrl && (
                        <a
                          href={order.recipientWhatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.secondaryBtn}
                          style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}
                        >
                          WhatsApp customer
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Step 2: Basket & Care Credit Spend Limit */}
                  <div className={styles.deliverySubBox}>
                    <div className={styles.cardTop}>
                      <span className={styles.label}>
                        Funded basket &amp; Care Credits limit
                      </span>
                      <strong>
                        {order.availableCreditsKobo !== null
                          ? `${formatKobo(order.availableCreditsKobo)} available`
                          : "—"}
                      </strong>
                    </div>
                    {order.basketItems.length === 0 ? (
                      <p className={styles.storeMeta}>
                        Confirm items directly with the customer via WhatsApp or
                        call.
                      </p>
                    ) : (
                      <ul className={styles.deliveryBasketList}>
                        {order.basketItems.map((item) => (
                          <li key={item.productId} className={styles.deliveryBasketRow}>
                            <span>
                              {item.quantity > 1 ? `${item.quantity}× ` : ""}
                              {item.name}
                              {item.brandName ? ` (${item.brandName})` : ""}
                            </span>
                            <span className={styles.storeMeta}>
                              {formatKobo(item.priceKobo)} ·{" "}
                              {item.paid ? "Funded" : "Unpaid"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Step 3: Till Total & 4-Digit Rotating PIN Verification */}
                  <div className={styles.deliverySubBox}>
                    <span className={styles.label}>
                      Till spend verification (4-digit PIN)
                    </span>
                    {order.redemptionId ? (
                      <p className={styles.bannerOk}>
                        Till spend verified:{" "}
                        <strong>
                          {formatKobo(order.tillAmountKobo ?? 0)}
                        </strong>{" "}
                        deducted from her Care Credits.
                      </p>
                    ) : !init ? (
                      <div className={styles.priceEditRow}>
                        <input
                          type="number"
                          min={1}
                          step="1"
                          className={styles.input}
                          placeholder="Till total (₦ Naira)"
                          value={tillAmounts[order.id] ?? ""}
                          onChange={(e) =>
                            setTillAmounts((prev) => ({
                              ...prev,
                              [order.id]: e.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          className={styles.primaryBtn}
                          disabled={isBusy || !tillAmounts[order.id]}
                          onClick={() => handleRequestTillPin(order)}
                        >
                          Request 4-digit PIN
                        </button>
                      </div>
                    ) : init.status === "insufficient_credits" ? (
                      <div className={styles.stack}>
                        <p className={styles.bannerInfo}>{init.message}</p>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() =>
                            setInitiations((prev) => {
                              const next = { ...prev };
                              delete next[order.id];
                              return next;
                            })
                          }
                        >
                          Enter adjusted amount
                        </button>
                      </div>
                    ) : (
                      <div className={styles.priceEditRow}>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          className={`${styles.input} ${styles.pinInput}`}
                          placeholder="4-digit PIN"
                          value={pinDrafts[order.id] ?? ""}
                          onChange={(e) =>
                            setPinDrafts((prev) => ({
                              ...prev,
                              [order.id]: e.target.value
                                .replace(/\D/g, "")
                                .slice(0, 4),
                            }))
                          }
                        />
                        <button
                          type="button"
                          className={styles.primaryBtn}
                          disabled={
                            isBusy || (pinDrafts[order.id] ?? "").length !== 4
                          }
                          onClick={() => handleVerifyTillPin(order)}
                        >
                          Verify PIN
                        </button>
                      </div>
                    )}

                    {/* Optional till receipt upload */}
                    <div className={styles.field} style={{ marginTop: "8px" }}>
                      <span className={styles.storeMeta}>
                        Optional till receipt photo (JPG/PNG/WebP)
                      </span>
                      <input
                        id={`receipt-${order.id}`}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className={styles.srOnlyInput}
                        disabled={isBusy}
                        onChange={(e) => handleReceiptUpload(order.id, e)}
                      />
                      <div className={styles.actions}>
                        <label
                          htmlFor={`receipt-${order.id}`}
                          className={styles.compactUploadLabel}
                        >
                          <svg
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="17 8 12 3 7 8" />
                            <line x1="12" y1="3" x2="12" y2="15" />
                          </svg>
                          <span>
                            {busyOrderId === order.id
                              ? "Uploading…"
                              : attachedReceipt
                                ? "Replace receipt photo"
                                : "Upload till receipt"}
                          </span>
                        </label>
                        {attachedReceipt && (
                          <a
                            href={attachedReceipt}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={styles.linkBtn}
                          >
                            View uploaded receipt ↗
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Step 4: Status progression */}
                  <div className={styles.actions}>
                    {order.status === "claimed" && (
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        disabled={isBusy}
                        onClick={() => handleAdvance(order.id, "shopping")}
                      >
                        Start shopping
                      </button>
                    )}
                    {(order.status === "claimed" ||
                      order.status === "shopping") && (
                      <button
                        type="button"
                        className={
                          order.status === "shopping"
                            ? styles.primaryBtn
                            : styles.secondaryBtn
                        }
                        disabled={isBusy}
                        onClick={() =>
                          handleAdvance(order.id, "out_for_delivery")
                        }
                      >
                        Mark out for delivery
                      </button>
                    )}
                    {order.status === "out_for_delivery" && (
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        disabled={isBusy}
                        onClick={() => handleAdvance(order.id, "delivered")}
                      >
                        Mark delivered
                      </button>
                    )}
                  </div>

                  {/* Optional rider fare adjustment (only when dispatched & unpaid) */}
                  {order.status === "out_for_delivery" && !order.payoutId && (
                    <div className={styles.deliverySubBox}>
                      {order.riderAdjustment?.status === "pending" ? (
                        <p className={styles.bannerInfo}>
                          Rider fare top-up ({formatKobo(order.riderAdjustment.requestedTopUpKobo)}) pending Gumdrup review.
                        </p>
                      ) : order.riderAdjustment?.status === "approved" ? (
                        <p className={styles.bannerOk}>
                          Rider fare top-up approved: +
                          {formatKobo(order.riderAdjustment.approvedTopUpKobo ?? 0)}
                        </p>
                      ) : (
                        <>
                          <div className={styles.cardTop}>
                            <span className={styles.storeMeta}>
                              Delivery allowance:{" "}
                              <strong>
                                {formatKobo(order.deliveryAllowanceKobo)}
                              </strong>
                              {order.riderAdjustment?.status === "rejected"
                                ? ` · Previous request declined`
                                : ""}
                            </span>
                            <button
                              type="button"
                              className={styles.linkBtn}
                              onClick={() =>
                                setAdjOpenIds((prev) => ({
                                  ...prev,
                                  [order.id]: !prev[order.id],
                                }))
                              }
                            >
                              {adjOpenIds[order.id]
                                ? "Hide"
                                : "Actual rider cost was higher?"}
                            </button>
                          </div>

                          {adjOpenIds[order.id] && (
                            <div className={styles.stack} style={{ marginTop: "8px" }}>
                              <div className={styles.priceEditRow}>
                                <input
                                  type="number"
                                  min={1}
                                  step="100"
                                  className={styles.input}
                                  placeholder="Actual rider fare (₦)"
                                  value={adjActualFareNaira[order.id] ?? ""}
                                  onChange={(e) =>
                                    setAdjActualFareNaira((prev) => ({
                                      ...prev,
                                      [order.id]: e.target.value,
                                    }))
                                  }
                                />
                                <input
                                  id={`rider-receipt-${order.id}`}
                                  type="file"
                                  accept="image/jpeg,image/png,image/webp"
                                  className={styles.srOnlyInput}
                                  disabled={isBusy}
                                  onChange={(e) =>
                                    handleRiderReceiptUpload(order.id, e)
                                  }
                                />
                                <label
                                  htmlFor={`rider-receipt-${order.id}`}
                                  className={styles.compactUploadLabel}
                                >
                                  {busyOrderId === order.id
                                    ? "Uploading…"
                                    : adjReceiptUrls[order.id]
                                      ? "Receipt attached ✓"
                                      : "Upload Bolt/inDrive receipt"}
                                </label>
                              </div>
                              <input
                                type="text"
                                maxLength={240}
                                className={styles.input}
                                placeholder="Short note (optional, e.g. rain surge)"
                                value={adjNotes[order.id] ?? ""}
                                onChange={(e) =>
                                  setAdjNotes((prev) => ({
                                    ...prev,
                                    [order.id]: e.target.value,
                                  }))
                                }
                              />
                              <div className={styles.actions}>
                                <button
                                  type="button"
                                  className={styles.primaryBtn}
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleSubmitRiderAdjustment(order)
                                  }
                                >
                                  Submit rider fare top-up
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
      )}

      {/* COMPLETED DELIVERIES */}
      {subTab === "completed" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>
            Completed deliveries ({completedOrders.length})
          </h2>
          {completedOrders.length === 0 ? (
            <p className={styles.subtitle}>
              No completed Personal Shopper deliveries yet. Delivered orders
              will appear here and queue automatically in Store Payouts.
            </p>
          ) : (
            <div className={styles.list}>
              {completedOrders.map((order) => {
                const isBusy = busyOrderId === order.id || isPending;
                const canRequestAdj =
                  !order.payoutId &&
                  order.riderAdjustment?.status !== "pending" &&
                  order.riderAdjustment?.status !== "approved";
                return (
                  <div
                    key={order.id}
                    className={styles.deliveryCard}
                    style={{ padding: "14px 16px" }}
                  >
                    <div className={styles.cardTop}>
                      <div>
                        <strong>{order.recipientName}</strong> ·{" "}
                        {order.deliveryArea}
                        <div className={styles.storeMeta}>
                          Delivered{" "}
                          {order.deliveredAt
                            ? formatShortTime(order.deliveredAt)
                            : ""}
                          {order.tillAmountKobo
                            ? ` · Till: ${formatKobo(order.tillAmountKobo)}`
                            : ""}
                          {order.approvedRiderAdjustmentKobo > 0
                            ? ` · Rider adj: +${formatKobo(order.approvedRiderAdjustmentKobo)}`
                            : ""}
                        </div>
                      </div>
                      <span className={styles.badgeOk}>
                        +{formatKobo(order.storePayoutTotalKobo)} payout
                      </span>
                    </div>

                    {order.riderAdjustment?.status === "pending" && (
                      <p className={styles.bannerInfo}>
                        Rider top-up (
                        {formatKobo(order.riderAdjustment.requestedTopUpKobo)})
                        pending Gumdrup review.
                      </p>
                    )}

                    {canRequestAdj && (
                      <div>
                        <button
                          type="button"
                          className={styles.linkBtn}
                          onClick={() =>
                            setAdjOpenIds((prev) => ({
                              ...prev,
                              [order.id]: !prev[order.id],
                            }))
                          }
                        >
                          {adjOpenIds[order.id]
                            ? "Hide adjustment form"
                            : order.riderAdjustment?.status === "rejected"
                              ? "Resubmit rider fare adjustment"
                              : "Actual rider cost was higher?"}
                        </button>

                        {adjOpenIds[order.id] && (
                          <div className={styles.stack} style={{ marginTop: "8px" }}>
                            <div className={styles.priceEditRow}>
                              <input
                                type="number"
                                min={1}
                                step="100"
                                className={styles.input}
                                placeholder={`Actual fare (> ${formatKobo(order.deliveryAllowanceKobo)})`}
                                value={adjActualFareNaira[order.id] ?? ""}
                                onChange={(e) =>
                                  setAdjActualFareNaira((prev) => ({
                                    ...prev,
                                    [order.id]: e.target.value,
                                  }))
                                }
                              />
                              <input
                                id={`done-rider-receipt-${order.id}`}
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className={styles.srOnlyInput}
                                disabled={isBusy}
                                onChange={(e) =>
                                  handleRiderReceiptUpload(order.id, e)
                                }
                              />
                              <label
                                htmlFor={`done-rider-receipt-${order.id}`}
                                className={styles.compactUploadLabel}
                              >
                                {busyOrderId === order.id
                                  ? "Uploading…"
                                  : adjReceiptUrls[order.id]
                                    ? "Receipt attached ✓"
                                    : "Upload receipt"}
                              </label>
                            </div>
                            <input
                              type="text"
                              maxLength={240}
                              className={styles.input}
                              placeholder="Short note (optional)"
                              value={adjNotes[order.id] ?? ""}
                              onChange={(e) =>
                                setAdjNotes((prev) => ({
                                  ...prev,
                                  [order.id]: e.target.value,
                                }))
                              }
                            />
                            <div className={styles.actions}>
                              <button
                                type="button"
                                className={styles.primaryBtn}
                                disabled={isBusy}
                                onClick={() =>
                                  handleSubmitRiderAdjustment(order)
                                }
                              >
                                Submit rider fare top-up
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
