import type { OrderPayerType } from "@/lib/db/collections";

export const DEFAULT_TOP_CARER_WINDOW_CYCLES = 6;

export interface CycleGiftEvent {
  cycleStartDate: string;
  payerType: OrderPayerType;
  giverEmail: string;
  giverDisplayName: string | null;
  anonymous: boolean;
  topCarerOptIn?: boolean;
  paidAt: Date;
  /** Included solely to prove Top Carer ignores naira amounts. */
  amountKobo?: number;
}

export interface TopCarerResult {
  displayName: string;
  cyclesCount: number;
  lastGiftedAt: Date;
}

export interface GiverStreakResult {
  streakCycles: number;
  totalCycles: number;
  message: string | null;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Pure Top Carer calculation (PRD: Records and Top Carer).
 *
 * Rules:
 * - Looks only at her last `windowCycles` (default 6) distinct cycles (newest first).
 * - Counts distinct cycles in which a giver gave at least 1 paid item (cycles, never naira).
 * - Excludes owner self-purchases (`payerType === "owner"`).
 * - Excludes anonymous givers unless `topCarerOptIn === true`.
 * - Ties go to the more recent giver (latest `paidAt`, then latest `cycleStartDate`).
 */
export function computeTopCarer(
  events: CycleGiftEvent[],
  options: { windowCycles?: number } = {},
): TopCarerResult | null {
  const windowCycles = options.windowCycles ?? DEFAULT_TOP_CARER_WINDOW_CYCLES;
  if (events.length === 0 || windowCycles <= 0) return null;

  // Determine her most recent N distinct cycle start dates.
  const distinctCycles = Array.from(
    new Set(events.map((e) => e.cycleStartDate)),
  ).sort((a, b) => b.localeCompare(a));
  const allowedCycles = new Set(distinctCycles.slice(0, windowCycles));

  interface Tally {
    cycles: Set<string>;
    latestPaidAt: Date;
    latestCycleStartDate: string;
    displayName: string;
  }

  const byGiver = new Map<string, Tally>();

  for (const event of events) {
    if (!allowedCycles.has(event.cycleStartDate)) continue;
    if (event.payerType === "owner") continue;
    if (event.anonymous && !event.topCarerOptIn) continue;

    const cleanName = event.giverDisplayName?.trim() || "";
    if (!cleanName && !event.topCarerOptIn) continue;

    const displayName = cleanName || "Someone kind";
    const key =
      normalizeEmail(event.giverEmail) || `name:${normalizeName(displayName)}`;

    const existing = byGiver.get(key);
    if (!existing) {
      byGiver.set(key, {
        cycles: new Set([event.cycleStartDate]),
        latestPaidAt: event.paidAt,
        latestCycleStartDate: event.cycleStartDate,
        displayName,
      });
      continue;
    }

    existing.cycles.add(event.cycleStartDate);
    const isNewer =
      event.paidAt.getTime() > existing.latestPaidAt.getTime() ||
      (event.paidAt.getTime() === existing.latestPaidAt.getTime() &&
        event.cycleStartDate > existing.latestCycleStartDate);
    if (isNewer) {
      existing.latestPaidAt = event.paidAt;
      existing.latestCycleStartDate = event.cycleStartDate;
      if (cleanName) {
        existing.displayName = cleanName;
      }
    }
  }

  let winner: Tally | null = null;
  for (const candidate of byGiver.values()) {
    if (!winner) {
      winner = candidate;
      continue;
    }
    if (candidate.cycles.size > winner.cycles.size) {
      winner = candidate;
    } else if (candidate.cycles.size === winner.cycles.size) {
      const timeDiff =
        candidate.latestPaidAt.getTime() - winner.latestPaidAt.getTime();
      if (
        timeDiff > 0 ||
        (timeDiff === 0 &&
          candidate.latestCycleStartDate > winner.latestCycleStartDate)
      ) {
        winner = candidate;
      }
    }
  }

  if (!winner) return null;

  return {
    displayName: winner.displayName,
    cyclesCount: winner.cycles.size,
    lastGiftedAt: winner.latestPaidAt,
  };
}

/**
 * Computes a giver's consecutive-cycle care streak for a specific recipient,
 * e.g. "You have cared for Ada 3 cycles in a row".
 */
export function computeGiverStreak(params: {
  allCycleStartDates: string[];
  events: CycleGiftEvent[];
  giverEmail: string;
  recipientDisplayName: string;
}): GiverStreakResult {
  const targetEmail = normalizeEmail(params.giverEmail);
  if (!targetEmail) {
    return { streakCycles: 0, totalCycles: 0, message: null };
  }

  const giverCycles = new Set<string>();
  for (const event of params.events) {
    if (event.payerType !== "giver") continue;
    if (normalizeEmail(event.giverEmail) === targetEmail) {
      giverCycles.add(event.cycleStartDate);
    }
  }

  if (giverCycles.size === 0) {
    return { streakCycles: 0, totalCycles: 0, message: null };
  }

  const orderedCycles = Array.from(
    new Set([...params.allCycleStartDates, ...giverCycles]),
  ).sort((a, b) => b.localeCompare(a));

  let streak = 0;
  for (const cycle of orderedCycles) {
    if (giverCycles.has(cycle)) {
      streak += 1;
    } else {
      break;
    }
  }

  const message =
    streak >= 2
      ? `You have cared for ${params.recipientDisplayName} ${streak} cycles in a row`
      : streak === 1
        ? `You cared for ${params.recipientDisplayName} last cycle`
        : null;

  return {
    streakCycles: streak,
    totalCycles: giverCycles.size,
    message,
  };
}
