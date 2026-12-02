"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatKobo } from "@/lib/money";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import { saveCycleAction } from "../actions";
import styles from "../my-list.module.css";

interface CycleSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
}

/** "12,500" or "₦12,500.50" -> kobo, without float maths. Null when empty, NaN when invalid. */
function parseNairaToKobo(raw: string): number | null {
  const cleaned = raw.replace(/[₦,\s]/g, "");
  if (cleaned === "") return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return Number.NaN;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

function koboToInput(kobo: number | null): string {
  if (kobo === null) return "";
  const naira = Math.floor(kobo / 100);
  const rest = kobo % 100;
  return rest === 0 ? String(naira) : `${naira}.${String(rest).padStart(2, "0")}`;
}

export function CycleSectionClient({ initialProfile }: CycleSectionClientProps) {
  const router = useRouter();
  const [profile, setProfile] = useState<ProfileSummaryForOwner>(initialProfile);
  const [restockDate, setRestockDate] = useState(initialProfile.restockDate ?? "");
  const [restockIntervalCycles, setRestockIntervalCycles] = useState<1 | 2>(
    initialProfile.restockIntervalCycles ?? 1,
  );
  const [goalInput, setGoalInput] = useState(koboToInput(initialProfile.monthlyGoalKobo));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setProfile(initialProfile);
  }, [initialProfile]);

  const goalKobo = parseNairaToKobo(goalInput);

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    if (Number.isNaN(goalKobo)) {
      setErrorMessage("Enter your monthly goal in naira, for example 25000.");
      return;
    }
    startTransition(async () => {
      const res = await saveCycleAction({ restockDate, restockIntervalCycles, monthlyGoalKobo: goalKobo });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setSuccessMessage("Saved. Your next gifting cutoff is shown below.");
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

      <section className={styles.card} aria-labelledby="restock-step">
        <h2 id="restock-step" className={styles.cardTitle}>
          Your restock day
        </h2>
        <p className={styles.hint}>
          Pick the day you like to restock. It repeats on the same day each
          month, and you can change it anytime. Friends can chip in until your
          gifting cutoff shortly before it.
        </p>

        <form onSubmit={handleSave} className={styles.form}>
          <div className={styles.field}>
            <label htmlFor="restock-date" className={styles.label}>
              Restock day
            </label>
            <input
              id="restock-date"
              type="date"
              required
              className={styles.input}
              value={restockDate}
              onChange={(e) => setRestockDate(e.target.value)}
            />
          </div>

          <div className={styles.field}>
            <span className={styles.label}>How often do you restock?</span>
            <div
              className={`${styles.fundingGrid} ${styles.twoOptionGrid}`}
              role="radiogroup"
              aria-label="Restock frequency"
            >
              {(
                [
                  { value: 1, title: "Every month", desc: "On your restock day each month." },
                  { value: 2, title: "Every 2 months", desc: "Stock up every other month." },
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
                    className={`${styles.fundingOption} ${active ? styles.fundingOptionSelected : ""}`}
                  >
                    <strong className={styles.fundingTitle}>{opt.title}</strong>
                    <span className={styles.fundingDesc}>{opt.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.field}>
            <label htmlFor="monthly-goal" className={styles.label}>
              Monthly goal (optional)
            </label>
            <input
              id="monthly-goal"
              inputMode="decimal"
              placeholder="e.g. 25000"
              className={styles.input}
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
            />
            <span className={styles.hint}>
              {goalKobo !== null && !Number.isNaN(goalKobo)
                ? `Your page shows progress toward ${formatKobo(goalKobo)}. Your baskets can add up to more.`
                : "Your page shows friends how close you are to your goal. Your baskets can add up to more. Leave blank for no goal."}
            </span>
          </div>

          {profile.schedule && (
            <div className={styles.scheduleBox}>
              <div>
                <span className={styles.metaLabel}>Next restock day</span>
                <strong>{profile.schedule.restockDate}</strong>
              </div>
              <div>
                <span className={styles.metaLabel}>Gifting cutoff</span>
                <strong>{profile.schedule.giftingCutoffDate}</strong>
              </div>
            </div>
          )}

          <button type="submit" className={styles.primaryButton} disabled={isPending || !restockDate}>
            {isPending ? "Saving…" : "Save"}
          </button>
        </form>
      </section>
    </div>
  );
}
