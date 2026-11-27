"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { OverviewRangePreset } from "@/lib/fulfilment/overview";
import styles from "./admin.module.css";

interface OverviewRangeFilterProps {
  activePreset: OverviewRangePreset;
  fromIso: string | null;
  toIso: string | null;
}

const PRESETS: Array<{ value: Exclude<OverviewRangePreset, "custom">; label: string }> = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

export function OverviewRangeFilter({
  activePreset,
  fromIso,
  toIso,
}: OverviewRangeFilterProps) {
  const router = useRouter();
  const [customOpen, setCustomOpen] = useState(activePreset === "custom");
  const [from, setFrom] = useState(fromIso ?? "");
  const [to, setTo] = useState(toIso ?? "");

  function selectPreset(preset: Exclude<OverviewRangePreset, "custom">) {
    setCustomOpen(false);
    if (preset === "30d") {
      router.replace("/admin");
    } else {
      router.replace(`/admin?range=${preset}`);
    }
  }

  function handleCustomSubmit(event: FormEvent) {
    event.preventDefault();
    if (!from || !to) return;
    const params = new URLSearchParams({
      range: "custom",
      from,
      to,
    });
    router.replace(`/admin?${params.toString()}`);
  }

  return (
    <div className={styles.filterBar}>
      <div className={styles.filterPills} role="group" aria-label="Duration filter">
        {PRESETS.map((preset) => {
          const isActive = activePreset === preset.value && !customOpen;
          return (
            <button
              key={preset.value}
              type="button"
              className={isActive ? styles.filterPillActive : styles.filterPill}
              aria-pressed={isActive}
              onClick={() => selectPreset(preset.value)}
            >
              {preset.label}
            </button>
          );
        })}

        <button
          type="button"
          className={
            customOpen || activePreset === "custom"
              ? styles.filterPillActive
              : styles.filterPill
          }
          aria-expanded={customOpen}
          onClick={() => setCustomOpen((prev) => !prev)}
        >
          Custom
        </button>
      </div>

      {customOpen && (
        <form className={styles.customRangeForm} onSubmit={handleCustomSubmit}>
          <label className={styles.dateField}>
            <span className={styles.dateLabel}>From</span>
            <input
              type="date"
              required
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className={styles.dateInput}
            />
          </label>
          <label className={styles.dateField}>
            <span className={styles.dateLabel}>To</span>
            <input
              type="date"
              required
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className={styles.dateInput}
            />
          </label>
          <button type="submit" className={styles.applyRangeBtn}>
            Apply
          </button>
        </form>
      )}
    </div>
  );
}
