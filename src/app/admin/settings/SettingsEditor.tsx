"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatKobo, koboToNaira, nairaToKobo } from "@/lib/money";
import {
  SETTING_METADATA,
  type AppSettings,
  type SettingKey,
} from "@/lib/settings/schema";
import {
  saveSettingsAction,
  type SerializedAuditEntry,
} from "./actions";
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
  personalShopperFeeNaira: string;
  storeConciergeFeeNaira: string;
  deliveryAllowanceTiers: DeliveryTierDraft[];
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
    personalShopperFeeNaira: String(
      koboToNaira(settings.personalShopperFeeKobo),
    ),
    storeConciergeFeeNaira: String(koboToNaira(settings.storeConciergeFeeKobo)),
    deliveryAllowanceTiers: settings.deliveryAllowanceTiers.map((tier) => ({
      maxKm: String(tier.maxKm),
      allowanceNaira: String(koboToNaira(tier.allowanceKobo)),
    })),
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
      key === "deliveryFeePerZoneKobo") &&
    typeof value === "number"
  ) {
    return formatKobo(value);
  }
  if (key === "serviceFeePercent" && typeof value === "number") {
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

export function SettingsEditor({
  initialSettings,
  initialAuditLogs,
}: SettingsEditorProps) {
  const router = useRouter();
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
    const personalShopperFeeNaira = parseNumberField(
      draft.personalShopperFeeNaira,
    );
    const storeConciergeFeeNaira = parseNumberField(
      draft.storeConciergeFeeNaira,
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
      personalShopperFeeKobo: Number.isFinite(personalShopperFeeNaira)
        ? nairaToKobo(personalShopperFeeNaira)
        : Number.NaN,
      storeConciergeFeeKobo: Number.isFinite(storeConciergeFeeNaira)
        ? nairaToKobo(storeConciergeFeeNaira)
        : Number.NaN,
      deliveryAllowanceTiers: parsedDeliveryTiers,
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

      <form onSubmit={handleSubmit} className={styles.form} noValidate>
        {/* Care Credits Pricing */}
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Care Credits service charge</h2>
            <span className={styles.appliesTag}>New contributions</span>
          </div>
          <p className={styles.cardDesc}>
            100% of every gifted item subtotal converts into Care Credits (0%
            taken from partner stores, ₦0 packaging/delivery fees). Contributors
            pay this service charge with a minimum floor so gateway fees stay
            covered on small gifts.
          </p>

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
                Minimum service charge floor (₦)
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
              Personal Shopper &amp; Store Concierge
            </h2>
            <span className={styles.appliesTag}>
              New Personal Shopper orders
            </span>
          </div>
          <p className={styles.cardDesc}>
            Optional single-store doorstep upgrade. Partner stores receive the
            concierge fee plus the matching distance-tiered flat delivery
            allowance when marked delivered.
          </p>

          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label htmlFor="ps-fee" className={styles.label}>
                Personal Shopper upgrade fee (₦)
              </label>
              <input
                id="ps-fee"
                type="number"
                step="500"
                min="0"
                className={styles.input}
                value={draft.personalShopperFeeNaira}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    personalShopperFeeNaira: e.target.value,
                  }))
                }
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="concierge-fee" className={styles.label}>
                Store concierge payout (₦)
              </label>
              <input
                id="concierge-fee"
                type="number"
                step="500"
                min="0"
                className={styles.input}
                value={draft.storeConciergeFeeNaira}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    storeConciergeFeeNaira: e.target.value,
                  }))
                }
              />
            </div>
          </div>

          <div className={styles.field}>
            <span className={styles.label}>
              Distance-tiered store delivery allowances
            </span>
            <div className={styles.stack} style={{ gap: "10px" }}>
              {draft.deliveryAllowanceTiers.map((tier, idx) => (
                <div key={idx} className={styles.fieldGrid}>
                  <div className={styles.field}>
                    <label
                      htmlFor={`tier-km-${idx}`}
                      className={styles.cardDesc}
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
                              i === idx ? { ...t, maxKm: e.target.value } : t,
                            ),
                        }))
                      }
                    />
                  </div>
                  <div className={styles.field}>
                    <label
                      htmlFor={`tier-amt-${idx}`}
                      className={styles.cardDesc}
                    >
                      Flat delivery allowance (₦)
                    </label>
                    <div style={{ display: "flex", gap: "8px" }}>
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
                  </div>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      deliveryAllowanceTiers: [
                        ...prev.deliveryAllowanceTiers,
                        { maxKm: "35", allowanceNaira: "7500" },
                      ],
                    }))
                  }
                >
                  + Add distance tier
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Partner Stores & Basket Caps */}
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>
              Partner stores &amp; basket rules
            </h2>
            <span className={styles.appliesTag}>Store discovery &amp; lists</span>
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
                Max items per care basket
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

        {/* Cycle Window, Holds & Account Limits */}
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>
              Cycle timing, holds &amp; account limits
            </h2>
            <span className={styles.appliesTag}>Schedules &amp; checkouts</span>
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

        <div className={styles.submitRow}>
          <button
            type="submit"
            className={styles.saveButton}
            disabled={isPending}
          >
            {isPending ? "Saving settings…" : "Save settings"}
          </button>
        </div>
      </form>

      {/* Audit log */}
      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Recent settings changes</h2>
        {auditLogs.length === 0 ? (
          <p className={styles.cardDesc}>No settings changes recorded yet.</p>
        ) : (
          <div className={styles.auditList}>
            {auditLogs.map((entry) => (
              <div key={entry.id} className={styles.auditRow}>
                <div>
                  <strong>
                    {SETTING_METADATA[entry.settingKey]?.label ??
                      entry.settingKey}
                  </strong>
                  <div className={styles.cardDesc}>
                    {formatAuditValue(entry.settingKey, entry.oldValue)} →{" "}
                    <strong>
                      {formatAuditValue(entry.settingKey, entry.newValue)}
                    </strong>
                  </div>
                </div>
                <div className={styles.cardDesc}>
                  {entry.actorEmail} · {formatTimestamp(entry.changedAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
