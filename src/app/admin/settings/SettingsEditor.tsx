"use client";

import { useState, useTransition, type FormEvent } from "react";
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

interface FormDraft {
  firstTierLimitNaira: string;
  firstTierRatePercent: string;
  aboveTierRatePercent: string;
  roundingStepNaira: string;
  deliveryFeePerZoneNaira: string;
  itemsPerBasket: string;
  basketsPerCycle: string;
  itemsPerList: string;
  holdInitialMinutes: string;
  holdExtensionMinutes: string;
  giftingCutoffDaysBeforeShip: string;
  shipDateDaysBeforePeriod: string;
  reminderLeadTimeDays: string;
  commissionMode: "flat" | "percentage";
  commissionFlatNaira: string;
  commissionPercentage: string;
  headerImageMaxSizeMb: string;
  usernameChangeLimitDays: string;
  emailRootOnNewOpenPackages: boolean;
  openCitiesText: string;
}

function toDraft(settings: AppSettings): FormDraft {
  return {
    firstTierLimitNaira: String(
      koboToNaira(settings.serviceFeeTiers.firstTierLimitKobo),
    ),
    firstTierRatePercent: String(settings.serviceFeeTiers.firstTierRatePercent),
    aboveTierRatePercent: String(settings.serviceFeeTiers.aboveTierRatePercent),
    roundingStepNaira: String(
      koboToNaira(settings.serviceFeeTiers.roundingStepKobo),
    ),
    deliveryFeePerZoneNaira: String(
      koboToNaira(settings.deliveryFeePerZoneKobo),
    ),
    itemsPerBasket: String(settings.itemsPerBasket),
    basketsPerCycle: String(settings.basketsPerCycle),
    itemsPerList: String(settings.itemsPerList),
    holdInitialMinutes: String(settings.holdDurations.initialMinutes),
    holdExtensionMinutes: String(
      settings.holdDurations.paymentExtensionMinutes,
    ),
    giftingCutoffDaysBeforeShip: String(settings.giftingCutoffDaysBeforeShip),
    shipDateDaysBeforePeriod: String(settings.shipDateDaysBeforePeriod),
    reminderLeadTimeDays: String(settings.reminderLeadTimeDays),
    commissionMode: settings.defaultAdminCommission.mode,
    commissionFlatNaira: String(
      koboToNaira(settings.defaultAdminCommission.flatAmountKobo),
    ),
    commissionPercentage: String(
      settings.defaultAdminCommission.percentageOfServiceFee,
    ),
    headerImageMaxSizeMb: String(
      Number((settings.headerImageMaxSizeBytes / (1024 * 1024)).toFixed(2)),
    ),
    usernameChangeLimitDays: String(settings.usernameChangeLimitDays),
    emailRootOnNewOpenPackages: settings.emailRootOnNewOpenPackages,
    openCitiesText: settings.openCities.join(", "),
  };
}

function formatAuditValue(key: SettingKey, value: unknown): string {
  if (key === "deliveryFeePerZoneKobo" && typeof value === "number") {
    return formatKobo(value);
  }
  if (key === "headerImageMaxSizeBytes" && typeof value === "number") {
    return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (key === "emailRootOnNewOpenPackages" && typeof value === "boolean") {
    return value ? "On" : "Off";
  }
  if (key === "openCities" && Array.isArray(value)) {
    return value.join(", ");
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

    const openCities = draft.openCitiesText
      .split(",")
      .map((city) => city.trim())
      .filter((city) => city.length > 0);

    const mb = parseNumberField(draft.headerImageMaxSizeMb);
    const headerImageMaxSizeBytes = Number.isFinite(mb)
      ? Math.round(mb * 1024 * 1024)
      : Number.NaN;

    const firstTierLimitNaira = parseNumberField(draft.firstTierLimitNaira);
    const roundingStepNaira = parseNumberField(draft.roundingStepNaira);
    const deliveryFeeNaira = parseNumberField(draft.deliveryFeePerZoneNaira);
    const commissionFlatNaira = parseNumberField(draft.commissionFlatNaira);

    const patch: Partial<Record<SettingKey, unknown>> = {
      serviceFeeTiers: {
        firstTierLimitKobo: Number.isFinite(firstTierLimitNaira)
          ? nairaToKobo(firstTierLimitNaira)
          : Number.NaN,
        firstTierRatePercent: parseNumberField(draft.firstTierRatePercent),
        aboveTierRatePercent: parseNumberField(draft.aboveTierRatePercent),
        roundingStepKobo: Number.isFinite(roundingStepNaira)
          ? nairaToKobo(roundingStepNaira)
          : Number.NaN,
      },
      deliveryFeePerZoneKobo: Number.isFinite(deliveryFeeNaira)
        ? nairaToKobo(deliveryFeeNaira)
        : Number.NaN,
      itemsPerBasket: parseNumberField(draft.itemsPerBasket),
      basketsPerCycle: parseNumberField(draft.basketsPerCycle),
      itemsPerList: parseNumberField(draft.itemsPerList),
      holdDurations: {
        initialMinutes: parseNumberField(draft.holdInitialMinutes),
        paymentExtensionMinutes: parseNumberField(draft.holdExtensionMinutes),
      },
      giftingCutoffDaysBeforeShip: parseNumberField(
        draft.giftingCutoffDaysBeforeShip,
      ),
      shipDateDaysBeforePeriod: parseNumberField(draft.shipDateDaysBeforePeriod),
      reminderLeadTimeDays: parseNumberField(draft.reminderLeadTimeDays),
      defaultAdminCommission: {
        mode: draft.commissionMode,
        flatAmountKobo: Number.isFinite(commissionFlatNaira)
          ? nairaToKobo(commissionFlatNaira)
          : Number.NaN,
        percentageOfServiceFee: parseNumberField(draft.commissionPercentage),
      },
      headerImageMaxSizeBytes,
      usernameChangeLimitDays: parseNumberField(draft.usernameChangeLimitDays),
      emailRootOnNewOpenPackages: draft.emailRootOnNewOpenPackages,
      openCities,
    };

    startTransition(async () => {
      const result = await saveSettingsAction(patch);

      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }

      setDraft(toDraft(result.settings));
      setAuditLogs(result.auditLogs);

      if (result.changedKeys.length === 0) {
        setSuccessMessage("No settings changed.");
      } else {
        const labels = result.changedKeys.map(
          (key) => SETTING_METADATA[key].label,
        );
        setSuccessMessage(
          `Saved ${result.changedKeys.length} setting(s): ${labels.join(", ")}.`,
        );
      }
    });
  }

  return (
    <div className={styles.layoutStack}>
      {errorMessage && (
        <div role="alert" className={styles.bannerWarning}>
          {errorMessage}
        </div>
      )}

      {successMessage && (
        <div role="status" className={styles.bannerSuccess}>
          {successMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className={styles.form} noValidate>
        <div className={styles.cardsGrid}>
          {/* Section 1: Pricing & Commission */}
          <section className={styles.card} aria-labelledby="pricing-heading">
            <div className={styles.cardHeader}>
              <h2 id="pricing-heading" className={styles.cardTitle}>
                Pricing &amp; commission
              </h2>
              <p className={styles.cardHint}>
                Money is stored as integer kobo on the server.
              </p>
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="firstTierLimitNaira" className={styles.label}>
                Service fee tier threshold (₦)
              </label>
              <input
                id="firstTierLimitNaira"
                type="number"
                min={0}
                step={50}
                className={styles.input}
                value={draft.firstTierLimitNaira}
                onChange={(e) =>
                  setDraft({ ...draft, firstTierLimitNaira: e.target.value })
                }
              />
            </div>

            <div className={styles.twoColFields}>
              <div className={styles.fieldGroup}>
                <label htmlFor="firstTierRatePercent" className={styles.label}>
                  First tier rate (%)
                </label>
                <input
                  id="firstTierRatePercent"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  className={styles.input}
                  value={draft.firstTierRatePercent}
                  onChange={(e) =>
                    setDraft({ ...draft, firstTierRatePercent: e.target.value })
                  }
                />
              </div>

              <div className={styles.fieldGroup}>
                <label htmlFor="aboveTierRatePercent" className={styles.label}>
                  Above-threshold rate (%)
                </label>
                <input
                  id="aboveTierRatePercent"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  className={styles.input}
                  value={draft.aboveTierRatePercent}
                  onChange={(e) =>
                    setDraft({ ...draft, aboveTierRatePercent: e.target.value })
                  }
                />
              </div>
            </div>

            <div className={styles.twoColFields}>
              <div className={styles.fieldGroup}>
                <label htmlFor="roundingStepNaira" className={styles.label}>
                  Fee rounding step (₦)
                </label>
                <input
                  id="roundingStepNaira"
                  type="number"
                  min={1}
                  step={10}
                  className={styles.input}
                  value={draft.roundingStepNaira}
                  onChange={(e) =>
                    setDraft({ ...draft, roundingStepNaira: e.target.value })
                  }
                />
              </div>

              <div className={styles.fieldGroup}>
                <label
                  htmlFor="deliveryFeePerZoneNaira"
                  className={styles.label}
                >
                  Default delivery fee (₦)
                </label>
                <input
                  id="deliveryFeePerZoneNaira"
                  type="number"
                  min={0}
                  step={50}
                  className={styles.input}
                  value={draft.deliveryFeePerZoneNaira}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      deliveryFeePerZoneNaira: e.target.value,
                    })
                  }
                />
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="commissionMode" className={styles.label}>
                Default admin commission type
              </label>
              <select
                id="commissionMode"
                className={styles.input}
                value={draft.commissionMode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    commissionMode:
                      e.target.value === "percentage" ? "percentage" : "flat",
                  })
                }
              >
                <option value="flat">Flat amount per delivered package (₦)</option>
                <option value="percentage">Percentage of service fee (%)</option>
              </select>
            </div>

            <div className={styles.twoColFields}>
              <div className={styles.fieldGroup}>
                <label htmlFor="commissionFlatNaira" className={styles.label}>
                  Flat commission (₦)
                </label>
                <input
                  id="commissionFlatNaira"
                  type="number"
                  min={0}
                  step={50}
                  className={styles.input}
                  value={draft.commissionFlatNaira}
                  onChange={(e) =>
                    setDraft({ ...draft, commissionFlatNaira: e.target.value })
                  }
                />
              </div>

              <div className={styles.fieldGroup}>
                <label htmlFor="commissionPercentage" className={styles.label}>
                  Commission rate (%)
                </label>
                <input
                  id="commissionPercentage"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  className={styles.input}
                  value={draft.commissionPercentage}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      commissionPercentage: e.target.value,
                    })
                  }
                />
              </div>
            </div>
          </section>

          {/* Section 2: Basket & List Limits */}
          <section className={styles.card} aria-labelledby="limits-heading">
            <div className={styles.cardHeader}>
              <h2 id="limits-heading" className={styles.cardTitle}>
                Basket &amp; list limits
              </h2>
              <p className={styles.cardHint}>
                Applied to new lists and checkouts without altering past orders.
              </p>
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="itemsPerBasket" className={styles.label}>
                Items per basket
              </label>
              <input
                id="itemsPerBasket"
                type="number"
                min={1}
                max={50}
                step={1}
                className={styles.input}
                value={draft.itemsPerBasket}
                onChange={(e) =>
                  setDraft({ ...draft, itemsPerBasket: e.target.value })
                }
              />
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="basketsPerCycle" className={styles.label}>
                Baskets per cycle
              </label>
              <input
                id="basketsPerCycle"
                type="number"
                min={1}
                max={10}
                step={1}
                className={styles.input}
                value={draft.basketsPerCycle}
                onChange={(e) =>
                  setDraft({ ...draft, basketsPerCycle: e.target.value })
                }
              />
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="itemsPerList" className={styles.label}>
                Items per list
              </label>
              <input
                id="itemsPerList"
                type="number"
                min={1}
                max={50}
                step={1}
                className={styles.input}
                value={draft.itemsPerList}
                onChange={(e) =>
                  setDraft({ ...draft, itemsPerList: e.target.value })
                }
              />
            </div>
          </section>

          {/* Section 3: Cycle, Holds & Reminders */}
          <section className={styles.card} aria-labelledby="timing-heading">
            <div className={styles.cardHeader}>
              <h2 id="timing-heading" className={styles.cardTitle}>
                Holds, cutoffs &amp; reminders
              </h2>
              <p className={styles.cardHint}>
                Controls cart reservation windows and cycle scheduling lead
                times.
              </p>
            </div>

            <div className={styles.twoColFields}>
              <div className={styles.fieldGroup}>
                <label htmlFor="holdInitialMinutes" className={styles.label}>
                  Cart hold (minutes)
                </label>
                <input
                  id="holdInitialMinutes"
                  type="number"
                  min={1}
                  max={120}
                  step={1}
                  className={styles.input}
                  value={draft.holdInitialMinutes}
                  onChange={(e) =>
                    setDraft({ ...draft, holdInitialMinutes: e.target.value })
                  }
                />
              </div>

              <div className={styles.fieldGroup}>
                <label htmlFor="holdExtensionMinutes" className={styles.label}>
                  Payment hold (minutes)
                </label>
                <input
                  id="holdExtensionMinutes"
                  type="number"
                  min={1}
                  max={180}
                  step={1}
                  className={styles.input}
                  value={draft.holdExtensionMinutes}
                  onChange={(e) =>
                    setDraft({ ...draft, holdExtensionMinutes: e.target.value })
                  }
                />
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <label
                htmlFor="giftingCutoffDaysBeforeShip"
                className={styles.label}
              >
                Gifting cutoff before ship date (days)
              </label>
              <input
                id="giftingCutoffDaysBeforeShip"
                type="number"
                min={1}
                max={30}
                step={1}
                className={styles.input}
                value={draft.giftingCutoffDaysBeforeShip}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    giftingCutoffDaysBeforeShip: e.target.value,
                  })
                }
              />
            </div>

            <div className={styles.twoColFields}>
              <div className={styles.fieldGroup}>
                <label
                  htmlFor="shipDateDaysBeforePeriod"
                  className={styles.label}
                >
                  Ship before period (days)
                </label>
                <input
                  id="shipDateDaysBeforePeriod"
                  type="number"
                  min={1}
                  max={14}
                  step={1}
                  className={styles.input}
                  value={draft.shipDateDaysBeforePeriod}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      shipDateDaysBeforePeriod: e.target.value,
                    })
                  }
                />
              </div>

              <div className={styles.fieldGroup}>
                <label htmlFor="reminderLeadTimeDays" className={styles.label}>
                  Reminder lead time (days)
                </label>
                <input
                  id="reminderLeadTimeDays"
                  type="number"
                  min={1}
                  max={30}
                  step={1}
                  className={styles.input}
                  value={draft.reminderLeadTimeDays}
                  onChange={(e) =>
                    setDraft({ ...draft, reminderLeadTimeDays: e.target.value })
                  }
                />
              </div>
            </div>
          </section>

          {/* Section 4: Media, Access & Cities */}
          <section className={styles.card} aria-labelledby="platform-heading">
            <div className={styles.cardHeader}>
              <h2 id="platform-heading" className={styles.cardTitle}>
                Media, alerts &amp; open cities
              </h2>
              <p className={styles.cardHint}>
                Open cities control which addresses proceed versus joining the
                waitlist.
              </p>
            </div>

            <div className={styles.twoColFields}>
              <div className={styles.fieldGroup}>
                <label htmlFor="headerImageMaxSizeMb" className={styles.label}>
                  Header image limit (MB)
                </label>
                <input
                  id="headerImageMaxSizeMb"
                  type="number"
                  min={0.1}
                  max={10}
                  step="0.1"
                  className={styles.input}
                  value={draft.headerImageMaxSizeMb}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      headerImageMaxSizeMb: e.target.value,
                    })
                  }
                />
              </div>

              <div className={styles.fieldGroup}>
                <label
                  htmlFor="usernameChangeLimitDays"
                  className={styles.label}
                >
                  Username cooldown (days)
                </label>
                <input
                  id="usernameChangeLimitDays"
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  className={styles.input}
                  value={draft.usernameChangeLimitDays}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      usernameChangeLimitDays: e.target.value,
                    })
                  }
                />
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="openCitiesText" className={styles.label}>
                Open cities (comma-separated)
              </label>
              <input
                id="openCitiesText"
                type="text"
                className={styles.input}
                placeholder="Abuja, Lagos, Port Harcourt"
                value={draft.openCitiesText}
                onChange={(e) =>
                  setDraft({ ...draft, openCitiesText: e.target.value })
                }
              />
            </div>

            <label className={styles.toggleRow}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={draft.emailRootOnNewOpenPackages}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    emailRootOnNewOpenPackages: e.target.checked,
                  })
                }
              />
              <span className={styles.toggleText}>
                <strong>Email root on new open packages</strong>
                <span className={styles.toggleSubtext}>
                  Send an alert to root admins whenever a package becomes Open.
                </span>
              </span>
            </label>
          </section>
        </div>

        <div className={styles.saveBar}>
          <button
            type="submit"
            className={styles.saveButton}
            disabled={isPending}
          >
            {isPending ? "Saving changes..." : "Save settings"}
          </button>
        </div>
      </form>

      {/* Audit Log: stacked cards on mobile (<768px), clean table on desktop (>=768px) */}
      <section className={styles.card} aria-labelledby="audit-heading">
        <div className={styles.cardHeader}>
          <h2 id="audit-heading" className={styles.cardTitle}>
            Recent settings audit log
          </h2>
          <p className={styles.cardHint}>
            Every saved change records who made it, when, and the old and new
            values.
          </p>
        </div>

        {auditLogs.length === 0 ? (
          <p className={styles.emptyState}>
            No settings changes have been recorded yet.
          </p>
        ) : (
          <>
            {/* Mobile stacked cards */}
            <ul className={styles.auditCards}>
              {auditLogs.map((entry) => (
                <li key={entry.id} className={styles.auditCard}>
                  <div className={styles.auditCardTop}>
                    <strong>{SETTING_METADATA[entry.settingKey].label}</strong>
                    <span className={styles.auditTime}>
                      {formatTimestamp(entry.changedAt)}
                    </span>
                  </div>
                  <p className={styles.auditActor}>By {entry.actorEmail}</p>
                  <div className={styles.auditDiff}>
                    <div>
                      <span className={styles.diffLabel}>Before</span>
                      <code className={styles.diffCode}>
                        {formatAuditValue(entry.settingKey, entry.oldValue)}
                      </code>
                    </div>
                    <div>
                      <span className={styles.diffLabel}>After</span>
                      <code className={styles.diffCode}>
                        {formatAuditValue(entry.settingKey, entry.newValue)}
                      </code>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            {/* Desktop table */}
            <div className={styles.auditTableWrap}>
              <table className={styles.auditTable}>
                <thead>
                  <tr>
                    <th>Setting</th>
                    <th>Changed by</th>
                    <th>When</th>
                    <th>Old value</th>
                    <th>New value</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((entry) => (
                    <tr key={entry.id}>
                      <td>{SETTING_METADATA[entry.settingKey].label}</td>
                      <td>{entry.actorEmail}</td>
                      <td>{formatTimestamp(entry.changedAt)}</td>
                      <td>
                        <code className={styles.diffCode}>
                          {formatAuditValue(entry.settingKey, entry.oldValue)}
                        </code>
                      </td>
                      <td>
                        <code className={styles.diffCode}>
                          {formatAuditValue(entry.settingKey, entry.newValue)}
                        </code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
