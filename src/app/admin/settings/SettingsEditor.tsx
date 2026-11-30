"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatKobo, koboToNaira, nairaToKobo } from "@/lib/money";
import { computeConciergeFee } from "@/lib/pricing/fees";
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

interface FormDraft {
  serviceFeePercent: string;
  serviceFeeMinNaira: string;
  personalShopperConciergePercent: string;
  personalShopperStoreSharePercent: string;
  personalShopperConciergeMinNaira: string;
  personalShopperConciergeMaxNaira: string;
  deliveryBaseNaira: string;
  deliveryPerStepNaira: string;
  deliveryStepKm: string;
  processingFeePaidBy: AppSettings["processingFeePaidBy"];
  storeSetupReminderFirstDays: string;
  maxBasketsPerCycle: string;
  providerFeePercent: string;
  providerFeeCapKobo: string;
  providerFeeFlatKobo: string;
  stampDutyKobo: string;
  stampDutyThresholdKobo: string;
  feeSafetyMarginKobo: string;
  storeSetupReminderSecondDays: string;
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
    deliveryBaseNaira: String(koboToNaira(settings.deliveryBaseKobo)),
    deliveryPerStepNaira: String(koboToNaira(settings.deliveryPerStepKobo)),
    deliveryStepKm: String(settings.deliveryStepKm),
    processingFeePaidBy: settings.processingFeePaidBy,
    storeSetupReminderFirstDays: String(settings.storeSetupReminderFirstDays),
    maxBasketsPerCycle: String(settings.maxBasketsPerCycle),
    providerFeePercent: String(settings.providerFeePercent),
    providerFeeCapKobo: String(koboToNaira(settings.providerFeeCapKobo)),
    providerFeeFlatKobo: String(koboToNaira(settings.providerFeeFlatKobo)),
    stampDutyKobo: String(koboToNaira(settings.stampDutyKobo)),
    stampDutyThresholdKobo: String(koboToNaira(settings.stampDutyThresholdKobo)),
    feeSafetyMarginKobo: String(koboToNaira(settings.feeSafetyMarginKobo)),
    storeSetupReminderSecondDays: String(settings.storeSetupReminderSecondDays),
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
      key === "personalShopperConciergeMinKobo" ||
      key === "personalShopperConciergeMaxKobo" ||
      key === "riderFareAdjustmentCapKobo" ||
      key === "deliveryBaseKobo" ||
      key === "providerFeeCapKobo" ||
      key === "providerFeeFlatKobo" ||
      key === "stampDutyKobo" ||
      key === "stampDutyThresholdKobo" ||
      key === "feeSafetyMarginKobo" ||
      key === "deliveryPerStepKobo") &&
    typeof value === "number"
  ) {
    return formatKobo(value);
  }
  if (
    (key === "serviceFeePercent" ||
      key === "personalShopperConciergePercent" ||
      key === "personalShopperStoreSharePercent" ||
      key === "providerFeePercent") &&
    typeof value === "number"
  ) {
    return `${value}%`;
  }
  if (key === "storeDiscoveryRadiusKm" && typeof value === "number") {
    return `${value} km`;
  }
  if (key === "deliveryStepKm" && typeof value === "number") {
    return `${value} km`;
  }
  if (key === "processingFeePaidBy") {
    return value === "giver" ? "Giver" : "Gumdrup";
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
    const deliveryBaseNaira = parseNumberField(draft.deliveryBaseNaira);
    const deliveryPerStepNaira = parseNumberField(draft.deliveryPerStepNaira);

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
      deliveryBaseKobo: Number.isFinite(deliveryBaseNaira) ? nairaToKobo(deliveryBaseNaira) : Number.NaN,
      deliveryPerStepKobo: Number.isFinite(deliveryPerStepNaira) ? nairaToKobo(deliveryPerStepNaira) : Number.NaN,
      deliveryStepKm: parseNumberField(draft.deliveryStepKm),
      processingFeePaidBy: draft.processingFeePaidBy,
      storeSetupReminderFirstDays: parseNumberField(draft.storeSetupReminderFirstDays),
      maxBasketsPerCycle: parseNumberField(draft.maxBasketsPerCycle),
      providerFeePercent: parseNumberField(draft.providerFeePercent),
      providerFeeCapKobo: Number.isFinite(parseNumberField(draft.providerFeeCapKobo)) ? nairaToKobo(parseNumberField(draft.providerFeeCapKobo)) : Number.NaN,
      providerFeeFlatKobo: Number.isFinite(parseNumberField(draft.providerFeeFlatKobo)) ? nairaToKobo(parseNumberField(draft.providerFeeFlatKobo)) : Number.NaN,
      stampDutyKobo: Number.isFinite(parseNumberField(draft.stampDutyKobo)) ? nairaToKobo(parseNumberField(draft.stampDutyKobo)) : Number.NaN,
      stampDutyThresholdKobo: Number.isFinite(parseNumberField(draft.stampDutyThresholdKobo)) ? nairaToKobo(parseNumberField(draft.stampDutyThresholdKobo)) : Number.NaN,
      feeSafetyMarginKobo: Number.isFinite(parseNumberField(draft.feeSafetyMarginKobo)) ? nairaToKobo(parseNumberField(draft.feeSafetyMarginKobo)) : Number.NaN,
      storeSetupReminderSecondDays: parseNumberField(draft.storeSetupReminderSecondDays),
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
            { id: "pricing", label: "Pricing" },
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
                {/* Service charge */}
                <section className={styles.card}>
                  <div className={styles.cardHeader}>
                    <h2 className={styles.cardTitle}>
                      Service charge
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

                {/* Personal Shopper concierge */}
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
                    const rule = {
                      conciergePercent: totalPct,
                      storeSharePercent: storePct,
                      minKobo,
                      maxKobo,
                    };
                    const floorPreview = computeConciergeFee(0, rule);
                    const capPreview =
                      maxKobo > 0 ? computeConciergeFee(100_000_000, rule) : null;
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
                        {formatKobo(floorPreview.storeShareKobo)}
                        {capPreview
                          ? `–${formatKobo(capPreview.storeShareKobo)}`
                          : "+"}
                        ) · Gumdrup keeps {gumdrupRatioPct}% (
                        {formatKobo(floorPreview.gumdrupShareKobo)}
                        {capPreview
                          ? `–${formatKobo(capPreview.gumdrupShareKobo)}`
                          : "+"}
                        ) · Delivery cost goes 100% to the store.
                      </p>
                    );
                  })()}
                </section>
              </div>

              {/* Split payment safety check */}
              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <div>
                    <h2 className={styles.cardTitle}>Split payment safety check</h2>
                    <p className={styles.cardDesc}>
                      The provider takes its fee and stamp duty out of Gumdrup&apos;s share before
                      the split. A payment is blocked, and Root is emailed, if Gumdrup&apos;s share
                      cannot cover the estimated fees plus the margin. Confirm these values from the
                      live Flutterwave pricing.
                    </p>
                  </div>
                </div>
                <div className={styles.fieldGrid}>
                  <div className={styles.field}>
                    <label htmlFor="providerFeePercent" className={styles.label}>Provider fee (%)</label>
                    <input
                      id="providerFeePercent"
                      type="number"
                      step="0.1"
                      min="0"
                      className={styles.input}
                      value={draft.providerFeePercent}
                      onChange={(e) => setDraft((prev) => ({ ...prev, providerFeePercent: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="providerFeeCapKobo" className={styles.label}>Provider fee cap (₦, 0 = none)</label>
                    <input
                      id="providerFeeCapKobo"
                      type="number"
                      step="1"
                      min="0"
                      className={styles.input}
                      value={draft.providerFeeCapKobo}
                      onChange={(e) => setDraft((prev) => ({ ...prev, providerFeeCapKobo: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="providerFeeFlatKobo" className={styles.label}>Provider flat fee (₦)</label>
                    <input
                      id="providerFeeFlatKobo"
                      type="number"
                      step="1"
                      min="0"
                      className={styles.input}
                      value={draft.providerFeeFlatKobo}
                      onChange={(e) => setDraft((prev) => ({ ...prev, providerFeeFlatKobo: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="stampDutyKobo" className={styles.label}>Stamp duty (₦)</label>
                    <input
                      id="stampDutyKobo"
                      type="number"
                      step="1"
                      min="0"
                      className={styles.input}
                      value={draft.stampDutyKobo}
                      onChange={(e) => setDraft((prev) => ({ ...prev, stampDutyKobo: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="stampDutyThresholdKobo" className={styles.label}>Stamp duty threshold (₦)</label>
                    <input
                      id="stampDutyThresholdKobo"
                      type="number"
                      step="1"
                      min="0"
                      className={styles.input}
                      value={draft.stampDutyThresholdKobo}
                      onChange={(e) => setDraft((prev) => ({ ...prev, stampDutyThresholdKobo: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="feeSafetyMarginKobo" className={styles.label}>Fee safety margin (₦)</label>
                    <input
                      id="feeSafetyMarginKobo"
                      type="number"
                      step="1"
                      min="0"
                      className={styles.input}
                      value={draft.feeSafetyMarginKobo}
                      onChange={(e) => setDraft((prev) => ({ ...prev, feeSafetyMarginKobo: e.target.value }))}
                    />
                  </div>
                </div>
              </section>

              {/* Delivery cost card */}
              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <div>
                    <h2 className={styles.cardTitle}>Delivery cost</h2>
                    <p className={styles.cardDesc}>
                      Base cost plus one step charge for every started step
                      between the store and her address. Quoted on her list,
                      recomputed at dispatch, and paid 100% to the store.
                    </p>
                  </div>
                </div>
                <div className={styles.fieldGrid}>
                  <div className={styles.field}>
                    <label htmlFor="delivery-base" className={styles.label}>
                      Base cost (₦)
                    </label>
                    <input
                      id="delivery-base"
                      type="number"
                      step="100"
                      min="0"
                      className={styles.input}
                      value={draft.deliveryBaseNaira}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, deliveryBaseNaira: e.target.value }))
                      }
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="delivery-step-cost" className={styles.label}>
                      Cost per step (₦)
                    </label>
                    <input
                      id="delivery-step-cost"
                      type="number"
                      step="100"
                      min="0"
                      className={styles.input}
                      value={draft.deliveryPerStepNaira}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, deliveryPerStepNaira: e.target.value }))
                      }
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="delivery-step-km" className={styles.label}>
                      Step length (km)
                    </label>
                    <input
                      id="delivery-step-km"
                      type="number"
                      step="0.1"
                      min="0.5"
                      className={styles.input}
                      value={draft.deliveryStepKm}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, deliveryStepKm: e.target.value }))
                      }
                    />
                  </div>
                </div>
                {(() => {
                  const base = parseNumberField(draft.deliveryBaseNaira);
                  const step = parseNumberField(draft.deliveryPerStepNaira);
                  const km = parseNumberField(draft.deliveryStepKm);
                  if (![base, step, km].every(Number.isFinite) || km <= 0) return null;
                  const steps = Math.ceil(4 / km);
                  return (
                    <p className={styles.cardDesc} style={{ marginTop: "10px" }}>
                      Example: a 4 km drop costs {formatKobo(nairaToKobo(base + steps * step))}.
                    </p>
                  );
                })()}

                <div className={styles.field} style={{ marginTop: "14px" }}>
                  <label htmlFor="fee-bearer" className={styles.label}>
                    Processing fee paid by
                  </label>
                  <select
                    id="fee-bearer"
                    className={styles.input}
                    value={draft.processingFeePaidBy}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        processingFeePaidBy: e.target.value === "giver" ? "giver" : "gumdrup",
                      }))
                    }
                  >
                    <option value="gumdrup">Gumdrup (default)</option>
                    <option value="giver">Giver</option>
                  </select>
                  <span className={styles.cardDesc}>
                    {SETTING_METADATA.processingFeePaidBy.description}
                  </span>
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
                      Max receipt-backed rider top-up Root can approve per
                      delivery. Drawn from her delivery credit first, then paid
                      by her (₦0 disables requests).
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
                    <label htmlFor="store-reminder-1" className={styles.label}>
                      First setup reminder (days after invite)
                    </label>
                    <input
                      id="store-reminder-1"
                      type="number"
                      step="1"
                      min="1"
                      className={styles.input}
                      value={draft.storeSetupReminderFirstDays}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, storeSetupReminderFirstDays: e.target.value }))
                      }
                    />
                </div>
                <div className={styles.field}>
                    <label htmlFor="store-reminder-2" className={styles.label}>
                      Second setup reminder (days after invite)
                    </label>
                    <input
                      id="store-reminder-2"
                      type="number"
                      step="1"
                      min="2"
                      className={styles.input}
                      value={draft.storeSetupReminderSecondDays}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, storeSetupReminderSecondDays: e.target.value }))
                      }
                    />
                </div>

                <div className={styles.field}>
                  <label htmlFor="max-baskets" className={styles.label}>
                    Max baskets per cycle
                  </label>
                  <input
                    id="max-baskets"
                    type="number"
                    min="1"
                    max="20"
                    className={styles.input}
                    value={draft.maxBasketsPerCycle}
                    onChange={(e) => setDraft((prev) => ({ ...prev, maxBasketsPerCycle: e.target.value }))}
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="items-per-list" className={styles.label}>
                    Max items per basket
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
