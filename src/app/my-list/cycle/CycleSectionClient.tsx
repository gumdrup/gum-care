"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import { saveCycleAction } from "../actions";
import styles from "../my-list.module.css";

interface CycleSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
}

export function CycleSectionClient({
  initialProfile,
}: CycleSectionClientProps) {
  const router = useRouter();
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [lastPeriodStartDate, setLastPeriodStartDate] = useState(
    initialProfile.lastPeriodStartDate ?? "",
  );
  const [cycleLengthDays, setCycleLengthDays] = useState(
    String(initialProfile.cycleLengthDays ?? 28),
  );
  const [restockIntervalCycles, setRestockIntervalCycles] = useState<1 | 2 | 3>(
    initialProfile.restockIntervalCycles ?? 1,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSaveCycle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    startTransition(async () => {
      const res = await saveCycleAction({
        lastPeriodStartDate,
        cycleLengthDays: Number(cycleLengthDays),
        restockIntervalCycles,
      });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setSuccessMessage(
        "Updated your cycle and calculated your next gifting cutoff date.",
      );
      router.refresh();
    });
  }

  return (
    <div className={styles.stack}>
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

      <section className={styles.card} aria-labelledby="cycle-step">
        <h2 id="cycle-step" className={styles.cardTitle}>
          Your cycle
        </h2>
        <p className={styles.hint}>
          Private to you. Your public page shows only your gifting cutoff date —
          never your cycle dates or location.
        </p>

        <form onSubmit={handleSaveCycle} className={styles.form}>
          <div className={styles.field}>
            <label htmlFor="last-period" className={styles.label}>
              Last period start date
            </label>
            <input
              id="last-period"
              type="date"
              required
              className={styles.input}
              value={lastPeriodStartDate}
              onChange={(e) => setLastPeriodStartDate(e.target.value)}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="cycle-length" className={styles.label}>
              Usual cycle length (days)
            </label>
            <input
              id="cycle-length"
              type="number"
              min={21}
              max={45}
              required
              className={styles.input}
              value={cycleLengthDays}
              onChange={(e) => setCycleLengthDays(e.target.value)}
            />
          </div>

          <div className={styles.field}>
            <span className={styles.label}>How often do you restock?</span>
            <div
              className={styles.fundingGrid}
              role="radiogroup"
              aria-label="Restock frequency"
            >
              {(
                [
                  {
                    value: 1,
                    title: "Every cycle",
                    desc: "Monthly restock (~1 month).",
                  },
                  {
                    value: 2,
                    title: "Every 2 cycles",
                    desc: "Stock up every ~2 months.",
                  },
                  {
                    value: 3,
                    title: "Every 3 cycles",
                    desc: "Bulk restock every ~3 months.",
                  },
                ] as const
              ).map((opt) => {
                const active = restockIntervalCycles === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setRestockIntervalCycles(opt.value)}
                    className={`${styles.fundingOption} ${
                      active ? styles.fundingOptionSelected : ""
                    }`}
                  >
                    <strong className={styles.fundingTitle}>{opt.title}</strong>
                    <span className={styles.fundingDesc}>{opt.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {profile.schedule && (
            <div className={styles.scheduleBox}>
              <div>
                <span className={styles.metaLabel}>Gifting cutoff</span>
                <strong>{profile.schedule.giftingCutoffDate}</strong>
              </div>
            </div>
          )}

          <button
            type="submit"
            className={styles.primaryButton}
            disabled={isPending || !lastPeriodStartDate}
          >
            Save cycle
          </button>
        </form>
      </section>
    </div>
  );
}
