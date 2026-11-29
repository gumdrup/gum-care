"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatKobo, koboToNaira, nairaToKobo } from "@/lib/money";
import { computePersonalShopperPricing } from "@/lib/pricing/fees";
import {
  SETTING_METADATA,
  type AppSettings,
  type SettingKey,
} from "@/lib/settings/schema";
import { saveSettingsAction, type SerializedAuditEntry } from "./actions";
import styles from "./settings.module.css";

interface SettingsEditorProps {
  initialSettings: AppSettings;
  initialAuditLogs: SerializedAuditEntry[];
}

interface DeliveryTierDraft {
  maxKm: string;
  allowanceNaira: string;
}

interface FormDraft {
  serviceFeePercent: string;
  serviceFeeMinNaira: string;
  personalShopperConciergePercent: string;
  personalShopperStoreSharePercent: string;
  personalShopperConciergeMinNaira: string;
  personalShopperConciergeMaxNaira: string;
  deliveryAllowanceTiers: DeliveryTierDraft[];
  riderFareAdjustmentCapNaira: string;
  defaultStoreProductSlots: string;
  storeDiscoveryRadiusKm: string;
  giftingCutoffDaysBeforePeriod: string;
  itemsPerBasket: string;
  itemsPerList: string;
  holdInitialMinutes: string;
  holdExtensionMinutes: string;
  reminderLeadTimeDays: string;
  headerImageMaxSizeMb: string;
  usernameChangeLimitDays: string;
}

function toDraft(settings: AppSettings): FormDraft {
  return {
    serviceFeePercent: String(settings.serviceFeePercent),
    serviceFeeMinNaira: String(koboToNaira(settings.serviceFeeMinKobo)),
    personalShopperConciergePercent: String(
      settings.personalShopperConciergePercent,
    ),
    personalShopperStoreSharePercent: String(
      settings.personalShopperStoreSharePercent,
    ),
    personalShopperConciergeMinNaira: String(
      koboToNaira(settings.personalShopperConciergeMinKobo),
    ),
    personalShopperConciergeMaxNaira: String(
      koboToNaira(settings.personalShopperConciergeMaxKobo),
    ),
    deliveryAllowanceTiers: settings.deliveryAllowanceTiers.map((tier) => ({
      maxKm: String(tier.maxKm),
      allowanceNaira: String(koboToNaira(tier.allowanceKobo)),
    })),
    riderFareAdjustmentCapNaira: String(
      koboToNaira(settings.riderFareAdjustmentCapKobo),
    ),
    defaultStoreProductSlots: String(settings.defaultStoreProductSlots),
    storeDiscoveryRadiusKm: String(settings.storeDiscoveryRadiusKm),
    giftingCutoffDaysBeforePeriod: String(
      settings.giftingCutoffDaysBeforePeriod,
    ),
    itemsPerBasket: String(settings.itemsPerBasket),
    itemsPerList: String(settings.itemsPerList),
    holdInitialMinutes: String(settings.holdDurations.initialMinutes),
    holdExtensionMinutes: String(
      settings.holdDurations.paymentExtensionMinutes,
    ),
    reminderLeadTimeDays: String(settings.reminderLeadTimeDays),
    headerImageMaxSizeMb: String(
      Number((settings.headerImageMaxSizeBytes / (1024 * 1024)).toFixed(2)),
    ),
    usernameChangeLimitDays: String(settings.usernameChangeLimitDays),
  };
}

function formatAuditValue(key: SettingKey, value: unknown): string {
  if (
    (key === "serviceFeeMinKobo" ||
      key === "personalShopperFeeKobo" ||
      key === "storeConciergeFeeKobo" ||
      key === "personalShopperConciergeMinKobo" ||
      key === "personalShopperConciergeMaxKobo" ||
      key === "riderFareAdjustmentCapKobo" ||
      key === "deliveryFeePerZoneKobo") &&
    typeof value === "number"
  ) {
    return formatKobo(value);
  }
  if (
    (key === "serviceFeePercent" ||
      key === "personalShopperConciergePercent" ||
      key === "personalShopperStoreSharePercent") &&
    typeof value === "number"
  ) {
    return `${value}%`;
  }
  if (key === "storeDiscoveryRadiusKm" && typeof value === "number") {
    return `${value} km`;
  }
  if (key === "deliveryAllowanceTiers" && Array.isArray(value)) {
    return value
      .map((entry) => {
        const tier = entry as { maxKm?: number; allowanceKobo?: number };
        if (
          typeof tier.maxKm === "number" &&
          typeof tier.allowanceKobo === "number"
        ) {
          return `≤${tier.maxKm} km: ${formatKobo(tier.allowanceKobo)}`;
        }
        return JSON.stringify(entry);
      })
      .join(" · ");
  }
  if (key === "headerImageMaxSizeBytes" && typeof value === "number") {
    return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (typeof value === "object" && value !== null) {
    return JSON.stringify(value);
  }
  return String(value);
}

function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-NG", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

type SettingsTab = "pricing" | "stores" | "cycle" | "audit";

export function SettingsEditor({
  initialSettings,
  initialAuditLogs,
}: SettingsEditorProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<SettingsTab>("pricing");
  const [draft, setDraft] = useState<FormDraft>(() => toDraft(initialSettings));
  const [auditLogs, setAuditLogs] =
    useState<SerializedAuditEntry[]>(initialAuditLogs);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function parseNumberField(raw: string): number {
    const trimmed = raw.trim();
    if (trimmed === "") return Number.NaN;
    return Number(trimmed);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const mb = parseNumberField(draft.headerImageMaxSizeMb);
    const headerImageMaxSizeBytes = Number.isFinite(mb)
      ? Math.round(mb * 1024 * 1024)
      : Number.NaN;

    const serviceFeeMinNaira = parseNumberField(draft.serviceFeeMinNaira);
    const conciergeMinNaira = parseNumberField(
      draft.personalShopperConciergeMinNaira,
    );
    const conciergeMaxNaira = parseNumberField(
      draft.personalShopperConciergeMaxNaira,
    );
    const riderAdjustmentCapNaira = parseNumberField(
      draft.riderFareAdjustmentCapNaira,
    );
    const parsedDeliveryTiers = draft.deliveryAllowanceTiers.map((tier) => {
      const allowanceNaira = parseNumberField(tier.allowanceNaira);
      return {
        maxKm: parseNumberField(tier.maxKm),
        allowanceKobo: Number.isFinite(allowanceNaira)
          ? nairaToKobo(allowanceNaira)
          : Number.NaN,
      };
    });

    const patch: Partial<Record<SettingKey, unknown>> = {
      serviceFeePercent: parseNumberField(draft.serviceFeePercent),
      serviceFeeMinKobo: Number.isFinite(serviceFeeMinNaira)
        ? nairaToKobo(serviceFeeMinNaira)
        : Number.NaN,
      personalShopperConciergePercent: parseNumberField(
        draft.personalShopperConciergePercent,
      ),
      personalShopperStoreSharePercent: parseNumberField(
        draft.personalShopperStoreSharePercent,
      ),
      personalShopperConciergeMinKobo: Number.isFinite(conciergeMinNaira)
        ? nairaToKobo(conciergeMinNaira)
        : Number.NaN,
      personalShopperConciergeMaxKobo: Number.isFinite(conciergeMaxNaira)
        ? nairaToKobo(conciergeMaxNaira)
        : Number.NaN,
      deliveryAllowanceTiers: parsedDeliveryTiers,
      riderFareAdjustmentCapKobo: Number.isFinite(riderAdjustmentCapNaira)
        ? nairaToKobo(riderAdjustmentCapNaira)
        : Number.NaN,
      defaultStoreProductSlots: parseNumberField(
        draft.defaultStoreProductSlots,
      ),
      storeDiscoveryRadiusKm: parseNumberField(draft.storeDiscoveryRadiusKm),
      giftingCutoffDaysBeforePeriod: parseNumberField(
        draft.giftingCutoffDaysBeforePeriod,
      ),
      itemsPerBasket: parseNumberField(draft.itemsPerBasket),
      itemsPerList: parseNumberField(draft.itemsPerList),
      holdDurations: {
        initialMinutes: parseNumberField(draft.holdInitialMinutes),
        paymentExtensionMinutes: parseNumberField(draft.holdExtensionMinutes),
      },
      reminderLeadTimeDays: parseNumberField(draft.reminderLeadTimeDays),
      headerImageMaxSizeBytes,
      usernameChangeLimitDays: parseNumberField(draft.usernameChangeLimitDays),
    };

    startTransition(async () => {
      const result = await saveSettingsAction(patch);
      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }

      setDraft(toDraft(result.settings));
      setAuditLogs(result.auditLogs);
      setSuccessMessage(
        result.changedKeys.length > 0
          ? `Saved ${result.changedKeys.length} setting ${result.changedKeys.length === 1 ? "change" : "changes"}.`
          : "No settings were changed.",
      );
      router.refresh();
    });
  }

  return (
    <div className={styles.stack}>
      {errorMessage && (
        <div className={styles.errorBanner} role="alert">
          {errorMessage}
        </div>
      )}
      {successMessage && (
        <div className={styles.successBanner} role="status">
          {successMessage}
        </div>
      )}

      {/* Settings Tabs */}
      <div
        className={styles.tabBar}
        role="tablist"
        aria-label="Settings sections"
      >
        {(
          [
            { id: "pricing", label: "Pricing & Payouts" },
            { id: "stores", label: "Stores & Baskets" },
            { id: "cycle", label: "Cycle & Limits" },
            { id: "audit", label: `Audit Log (${auditLogs.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={
              activeTab === tab.id ? styles.tabBtnActive : styles.tabBtn
            }
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab !== "audit" && (
        <form onSubmit={handleSubmit} className={styles.form} noValidate>
          {activeTab === "pricing" && (
            <div className={styles.stack}>
              <div className={styles.cardsGrid}>
                {/* Care Credits Pricing */}
                <section className={styles.card}>
                  <div className={styles.cardHeader}>
                    <h2 className={styles.cardTitle}>
                      Care Credits service charge
                    </h2>
                    <span className={styles.appliesTag}>New contributions</span>
                  </div>

                  <div className={styles.fieldGrid}>
                    <div className={styles.field}>
                      <label htmlFor="service-fee-pct" className={styles.label}>
                        Service charge (%)
                      </label>
                      <input
                        id="service-fee-pct"
                        type="number"
                        step="0.5"
                        min="0"
                        max="30"
                        className={styles.input}
                        value={draft.serviceFeePercent}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            serviceFeePercent: e.target.value,
                          }))
                        }
                      />
                    </div>

                    <div className={styles.field}>
                      <label htmlFor="service-fee-min" className={styles.label}>
                        Minimum floor (₦)
                      </label>
                      <input
                        id="service-fee-min"
                        type="number"
                        step="50"
                        min="0"
                        className={styles.input}
                        value={draft.serviceFeeMinNaira}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            serviceFeeMinNaira: e.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>
                </section>

                {/* Personal Shopper & Concierge Payouts */}
                <section className={styles.card}>
                  <div className={styles.cardHeader}>
                    <h2 className={styles.cardTitle}>
                      Personal Shopper &amp; Concierge
                    </h2>
                    <span className={styles.appliesTag}>New upgrades</span>
                  </div>

                  <div className={styles.fieldGrid}>
                    <div className={styles.field}>
                      <label
                        htmlFor="ps-concierge-pct"
                        className={styles.label}
                      >
                        Customer concierge rate (% of basket)
                      </label>
                      <input
                        id="ps-concierge-pct"
                        type="number"
                        step="0.5"
                        min="0"
                        max="50"
                        className={styles.input}
                        value={draft.personalShopperConciergePercent}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            personalShopperConciergePercent: e.target.value,
                          }))
                        }
                      />
                    </div>

                    <div className={styles.field}>
                      <label htmlFor="ps-store-pct" className={styles.label}>
                        Store share (% of basket)
                      </label>
                      <input
                        id="ps-store-pct"
                        type="number"
                        step="0.5"
                        min="0"
                        max="50"
                        className={styles.input}
                        value={draft.personalShopperStoreSharePercent}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            personalShopperStoreSharePercent: e.target.value,
                          }))
                        }
                      />
                    </div>

                    <div className={styles.field}>
                      <label
                        htmlFor="ps-concierge-min"
                        className={styles.label}
                      >
                        Minimum concierge floor (₦)
                      </label>
                      <input
                        id="ps-concierge-min"
                        type="number"
                        step="100"
                        min="0"
                        className={styles.input}
                        value={draft.personalShopperConciergeMinNaira}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            personalShopperConciergeMinNaira: e.target.value,
                          }))
                        }
                      />
                    </div>

                    <div className={styles.field}>
                      <label
                        htmlFor="ps-concierge-max"
                        className={styles.label}
                      >
                        Maximum concierge cap (₦, 0 = uncapped)
                      </label>
                      <input
                        id="ps-concierge-max"
                        type="number"
                        step="100"
                        min="0"
                        className={styles.input}
                        value={draft.personalShopperConciergeMaxNaira}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            personalShopperConciergeMaxNaira: e.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>

                  {(() => {
                    const totalPct = parseNumberField(
                      draft.personalShopperConciergePercent,
                    );
                    const storePct = parseNumberField(
                      draft.personalShopperStoreSharePercent,
                    );
                    const minN = parseNumberField(
                      draft.personalShopperConciergeMinNaira,
                    );
                    const maxN = parseNumberField(
                      draft.personalShopperConciergeMaxNaira,
                    );
                    if (
                      !Number.isFinite(totalPct) ||
                      !Number.isFinite(storePct) ||
                      !Number.isFinite(minN) ||
                      !Number.isFinite(maxN) ||
                      totalPct < 0 ||
                      totalPct > 100 ||
                      storePct < 0 ||
                      storePct > 100 ||
                      minN < 0 ||
                      maxN < 0
                    ) {
                      return null;
                    }
                    const minKobo = nairaToKobo(minN);
                    const maxKobo = nairaToKobo(maxN);
                    const floorPreview = computePersonalShopperPricing({
                      basketTotalKobo: 0,
                      conciergePercent: totalPct,
                      storeSharePercent: storePct,
                      minConciergeKobo: minKobo,
                      maxConciergeKobo: maxKobo,
                      deliveryFeeKobo: 0,
                    });
                    const capPreview =
                      maxKobo > 0
                        ? computePersonalShopperPricing({
                            basketTotalKobo: 100_000_000,
                            conciergePercent: totalPct,
                            storeSharePercent: storePct,
                            minConciergeKobo: minKobo,
                            maxConciergeKobo: maxKobo,
                            deliveryFeeKobo: 0,
                          })
                        : null;
                    const storeRatioPct =
                      totalPct > 0
                        ? Math.round(
                            (Math.min(storePct, totalPct) / totalPct) * 100,
                          )
                        : 0;
                    const gumdrupRatioPct = 100 - storeRatioPct;
                    return (
                      <p
                        className={styles.cardDesc}
                        style={{ marginTop: "10px" }}
                      >
                        <strong>Live proportional split:</strong> Store keeps{" "}
                        {storeRatioPct}% (
                        {formatKobo(floorPreview.storeConciergeShareKobo)}
                        {capPreview
                          ? `–${formatKobo(capPreview.storeConciergeShareKobo)}`
                          : "+"}
                        ) · Gumdrup keeps {gumdrupRatioPct}% (
                        {formatKobo(floorPreview.gumdrupConciergeShareKobo)}
                        {capPreview
                          ? `–${formatKobo(capPreview.gumdrupConciergeShareKobo)}`
                          : "+"}
                        ) · Distance delivery passes 100% to store.
                      </p>
                    );
                  })()}
                </section>
              </div>

              {/* Distance Tiers Card */}
              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <div>
                    <h2 className={styles.cardTitle}>
                      Default store delivery allowances
                    </h2>
                    <p className={styles.cardDesc}>
                      Road-adjusted (1.35×) rider allowance paid 100% to stores
                      unless overridden per store. Stores keep any surplus.
                    </p>
                  </div>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        deliveryAllowanceTiers: [
                          ...prev.deliveryAllowanceTiers,
                          { maxKm: "8", allowanceNaira: "4000" },
                        ],
                      }))
                    }
                  >
                    + Add distance tier
                  </button>
                </div>

                <div className={styles.stack} style={{ gap: "10px" }}>
                  {draft.deliveryAllowanceTiers.map((tier, idx) => (
                    <div key={idx} className={styles.tierRow}>
                      <div className={styles.field}>
                        <label
                          htmlFor={`tier-km-${idx}`}
                          className={styles.label}
                        >
                          Up to distance (km)
                        </label>
                        <input
                          id={`tier-km-${idx}`}
                          type="number"
                          min="1"
                          max="200"
                          className={styles.input}
                          value={tier.maxKm}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              deliveryAllowanceTiers:
                                prev.deliveryAllowanceTiers.map((t, i) =>
                                  i === idx
                                    ? { ...t, maxKm: e.target.value }
                                    : t,
                                ),
                            }))
                          }
                        />
                      </div>

                      <div className={styles.field}>
                        <label
                          htmlFor={`tier-amt-${idx}`}
                          className={styles.label}
                        >
                          Flat delivery allowance (₦)
                        </label>
                        <input
                          id={`tier-amt-${idx}`}
                          type="number"
                          step="100"
                          min="0"
                          className={styles.input}
                          value={tier.allowanceNaira}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              deliveryAllowanceTiers:
                                prev.deliveryAllowanceTiers.map((t, i) =>
                                  i === idx
                                    ? { ...t, allowanceNaira: e.target.value }
                                    : t,
                                ),
                            }))
                          }
                        />
                      </div>

                      {draft.deliveryAllowanceTiers.length > 1 && (
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              deliveryAllowanceTiers:
                                prev.deliveryAllowanceTiers.filter(
                                  (_, i) => i !== idx,
                                ),
                            }))
                          }
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div
                  className={styles.fieldGrid}
                  style={{ marginTop: "14px" }}
                >
                  <div className={styles.field}>
                    <label
                      htmlFor="rider-adjustment-cap"
                      className={styles.label}
                    >
                      Rider fare adjustment cap (₦)
                    </label>
                    <input
                      id="rider-adjustment-cap"
                      type="number"
                      step="100"
                      min="0"
                      className={styles.input}
                      value={draft.riderFareAdjustmentCapNaira}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          riderFareAdjustmentCapNaira: e.target.value,
                        }))
                      }
                    />
                    <span className={styles.cardDesc}>
                      Max receipt-backed Bolt/inDrive top-up Gumdrup can approve
                      per delivery (₦0 disables requests).
                    </span>
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === "stores" && (
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>
                  Partner stores &amp; basket rules
                </h2>
                <span className={styles.appliesTag}>
                  Store discovery &amp; lists
                </span>
              </div>

              <div className={styles.fieldGrid}>
                <div className={styles.field}>
                  <label htmlFor="store-radius" className={styles.label}>
                    Store discovery radius (km)
                  </label>
                  <input
                    id="store-radius"
                    type="number"
                    min="1"
                    max="200"
                    className={styles.input}
                    value={draft.storeDiscoveryRadiusKm}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        storeDiscoveryRadiusKm: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="store-slots" className={styles.label}>
                    Default partner store product slots
                  </label>
                  <input
                    id="store-slots"
                    type="number"
                    min="1"
                    max="100"
                    className={styles.input}
                    value={draft.defaultStoreProductSlots}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        defaultStoreProductSlots: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="items-per-list" className={styles.label}>
                    Max distinct items per care basket
                  </label>
                  <input
                    id="items-per-list"
                    type="number"
                    min="1"
                    max="50"
                    className={styles.input}
                    value={draft.itemsPerList}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        itemsPerList: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="items-per-basket" className={styles.label}>
                    Max items per single checkout
                  </label>
                  <input
                    id="items-per-basket"
                    type="number"
                    min="1"
                    max="50"
                    className={styles.input}
                    value={draft.itemsPerBasket}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        itemsPerBasket: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>
            </section>
          )}

          {activeTab === "cycle" && (
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>
                  Cycle timing, holds &amp; account limits
                </h2>
                <span className={styles.appliesTag}>
                  Schedules &amp; checkouts
                </span>
              </div>

              <div className={styles.fieldGrid}>
                <div className={styles.field}>
                  <label htmlFor="cutoff-days" className={styles.label}>
                    Gifting cutoff before period (days)
                  </label>
                  <input
                    id="cutoff-days"
                    type="number"
                    min="0"
                    max="14"
                    className={styles.input}
                    value={draft.giftingCutoffDaysBeforePeriod}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        giftingCutoffDaysBeforePeriod: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="reminder-lead" className={styles.label}>
                    Reminder lead time (days)
                  </label>
                  <input
                    id="reminder-lead"
                    type="number"
                    min="1"
                    max="30"
                    className={styles.input}
                    value={draft.reminderLeadTimeDays}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        reminderLeadTimeDays: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="hold-initial" className={styles.label}>
                    Initial cart hold (minutes)
                  </label>
                  <input
                    id="hold-initial"
                    type="number"
                    min="1"
                    max="120"
                    className={styles.input}
                    value={draft.holdInitialMinutes}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        holdInitialMinutes: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="hold-ext" className={styles.label}>
                    Payment hold extension (minutes)
                  </label>
                  <input
                    id="hold-ext"
                    type="number"
                    min="1"
                    max="180"
                    className={styles.input}
                    value={draft.holdExtensionMinutes}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        holdExtensionMinutes: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="header-max-mb" className={styles.label}>
                    Header image size limit (MB)
                  </label>
                  <input
                    id="header-max-mb"
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="10"
                    className={styles.input}
                    value={draft.headerImageMaxSizeMb}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        headerImageMaxSizeMb: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="username-days" className={styles.label}>
                    Username change cooldown (days)
                  </label>
                  <input
                    id="username-days"
                    type="number"
                    min="1"
                    max="365"
                    className={styles.input}
                    value={draft.usernameChangeLimitDays}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        usernameChangeLimitDays: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>
            </section>
          )}

          <div className={styles.submitRow}>
            <span className={styles.cardDesc}>
              Changes apply across all tabs when you save and propagate within
              60 seconds.
            </span>
            <button
              type="submit"
              className={styles.saveButton}
              disabled={isPending}
            >
              {isPending ? "Saving settings…" : "Save all settings"}
            </button>
          </div>
        </form>
      )}

      {activeTab === "audit" && (
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Recent settings changes</h2>
            <span className={styles.appliesTag}>
              Last {auditLogs.length} entries
            </span>
          </div>

          {auditLogs.length === 0 ? (
            <p className={styles.emptyState}>
              No settings changes recorded yet.
            </p>
          ) : (
            <>
              <ul className={styles.auditCards}>
                {auditLogs.map((entry) => (
                  <li key={entry.id} className={styles.auditCard}>
                    <div className={styles.auditCardTop}>
                      <strong>
                        {SETTING_METADATA[entry.settingKey]?.label ??
                          entry.settingKey}
                      </strong>
                      <span className={styles.auditActor}>
                        {entry.actorEmail}
                      </span>
                      <span className={styles.auditTime}>
                        {formatTimestamp(entry.changedAt)}
                      </span>
                    </div>
                    <div className={styles.auditDiff}>
                      <div>
                        <span className={styles.diffLabel}>Before</span>
                        <span className={styles.diffCode}>
                          {formatAuditValue(entry.settingKey, entry.oldValue)}
                        </span>
                      </div>
                      <div>
                        <span className={styles.diffLabel}>After</span>
                        <strong className={styles.diffCode}>
                          {formatAuditValue(entry.settingKey, entry.newValue)}
                        </strong>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              <div className={styles.auditTableWrap}>
                <table className={styles.auditTable}>
                  <thead>
                    <tr>
                      <th>Setting</th>
                      <th>Previous</th>
                      <th>New value</th>
                      <th>Changed by</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.map((entry) => (
                      <tr key={entry.id}>
                        <td>
                          <strong>
                            {SETTING_METADATA[entry.settingKey]?.label ??
                              entry.settingKey}
                          </strong>
                        </td>
                        <td>
                          <span className={styles.diffCode}>
                            {formatAuditValue(entry.settingKey, entry.oldValue)}
                          </span>
                        </td>
                        <td>
                          <strong className={styles.diffCode}>
                            {formatAuditValue(entry.settingKey, entry.newValue)}
                          </strong>
                        </td>
                        <td>{entry.actorEmail}</td>
                        <td>{formatTimestamp(entry.changedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
