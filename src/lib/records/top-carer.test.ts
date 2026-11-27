import { describe, expect, it } from "vitest";
import {
  computeGiverStreak,
  computeTopCarer,
  type CycleGiftEvent,
} from "./top-carer";

function gift(
  overrides: Partial<CycleGiftEvent> & { cycleStartDate: string },
): CycleGiftEvent {
  return {
    payerType: "giver",
    giverEmail: "tunde@example.com",
    giverDisplayName: "Tunde",
    anonymous: false,
    topCarerOptIn: false,
    paidAt: new Date(`${overrides.cycleStartDate}T10:00:00.000Z`),
    amountKobo: 500_000,
    ...overrides,
  };
}

describe("computeTopCarer (table of test cases)", () => {
  const cases: Array<{
    name: string;
    events: CycleGiftEvent[];
    expected: { displayName: string; cyclesCount: number } | null;
  }> = [
    {
      name: "returns null when there are no paid gifts",
      events: [],
      expected: null,
    },
    {
      name: "counts distinct cycles rather than naira spent",
      events: [
        gift({
          cycleStartDate: "2026-07-01",
          giverEmail: "chidi@example.com",
          giverDisplayName: "Chidi",
          amountKobo: 100_000,
        }),
        gift({
          cycleStartDate: "2026-08-01",
          giverEmail: "chidi@example.com",
          giverDisplayName: "Chidi",
          amountKobo: 100_000,
        }),
        gift({
          cycleStartDate: "2026-09-01",
          giverEmail: "rich@example.com",
          giverDisplayName: "Big Spender",
          amountKobo: 5_000_000,
        }),
        gift({
          cycleStartDate: "2026-09-01",
          giverEmail: "rich@example.com",
          giverDisplayName: "Big Spender",
          amountKobo: 5_000_000,
        }),
      ],
      expected: { displayName: "Chidi", cyclesCount: 2 },
    },
    {
      name: "breaks ties in favour of the more recent giver",
      events: [
        gift({
          cycleStartDate: "2026-07-01",
          giverEmail: "a@example.com",
          giverDisplayName: "Amaka",
          paidAt: new Date("2026-07-02T10:00:00.000Z"),
        }),
        gift({
          cycleStartDate: "2026-08-01",
          giverEmail: "a@example.com",
          giverDisplayName: "Amaka",
          paidAt: new Date("2026-08-02T10:00:00.000Z"),
        }),
        gift({
          cycleStartDate: "2026-08-01",
          giverEmail: "b@example.com",
          giverDisplayName: "Bola",
          paidAt: new Date("2026-08-03T10:00:00.000Z"),
        }),
        gift({
          cycleStartDate: "2026-09-01",
          giverEmail: "b@example.com",
          giverDisplayName: "Bola",
          paidAt: new Date("2026-09-05T10:00:00.000Z"),
        }),
      ],
      expected: { displayName: "Bola", cyclesCount: 2 },
    },
    {
      name: "excludes anonymous givers by default",
      events: [
        gift({
          cycleStartDate: "2026-07-01",
          giverEmail: "secret@example.com",
          giverDisplayName: null,
          anonymous: true,
        }),
        gift({
          cycleStartDate: "2026-08-01",
          giverEmail: "secret@example.com",
          giverDisplayName: null,
          anonymous: true,
        }),
        gift({
          cycleStartDate: "2026-09-01",
          giverEmail: "kemi@example.com",
          giverDisplayName: "Kemi",
          anonymous: false,
        }),
      ],
      expected: { displayName: "Kemi", cyclesCount: 1 },
    },
    {
      name: "includes anonymous giver only if they opted in",
      events: [
        gift({
          cycleStartDate: "2026-07-01",
          giverEmail: "secret@example.com",
          giverDisplayName: null,
          anonymous: true,
          topCarerOptIn: true,
        }),
        gift({
          cycleStartDate: "2026-08-01",
          giverEmail: "secret@example.com",
          giverDisplayName: null,
          anonymous: true,
          topCarerOptIn: true,
        }),
        gift({
          cycleStartDate: "2026-09-01",
          giverEmail: "kemi@example.com",
          giverDisplayName: "Kemi",
        }),
      ],
      expected: { displayName: "Someone kind", cyclesCount: 2 },
    },
    {
      name: "restricts calculation to her last 6 cycles (ignores 7th and older)",
      events: [
        // Older cycles (7 & 8) for OldGiver should fall out of the 6-cycle window
        gift({ cycleStartDate: "2026-01-01", giverEmail: "old@example.com", giverDisplayName: "Old Friend" }),
        gift({ cycleStartDate: "2026-02-01", giverEmail: "old@example.com", giverDisplayName: "Old Friend" }),
        gift({ cycleStartDate: "2026-03-01", giverEmail: "old@example.com", giverDisplayName: "Old Friend" }),
        // Recent 6 cycles (03..08)
        gift({ cycleStartDate: "2026-04-01", giverEmail: "new@example.com", giverDisplayName: "New Friend" }),
        gift({ cycleStartDate: "2026-05-01", giverEmail: "new@example.com", giverDisplayName: "New Friend" }),
        gift({ cycleStartDate: "2026-06-01", giverEmail: "other@example.com", giverDisplayName: "Other" }),
        gift({ cycleStartDate: "2026-07-01", giverEmail: "other@example.com", giverDisplayName: "Other" }),
        gift({ cycleStartDate: "2026-08-01", giverEmail: "new@example.com", giverDisplayName: "New Friend" }),
      ],
      expected: { displayName: "New Friend", cyclesCount: 3 },
    },
    {
      name: "excludes owner self-purchases from Top Carer",
      events: [
        gift({
          cycleStartDate: "2026-07-01",
          payerType: "owner",
          giverEmail: "ada@example.com",
          giverDisplayName: "Ada",
        }),
        gift({
          cycleStartDate: "2026-08-01",
          payerType: "owner",
          giverEmail: "ada@example.com",
          giverDisplayName: "Ada",
        }),
        gift({
          cycleStartDate: "2026-09-01",
          payerType: "giver",
          giverEmail: "tunde@example.com",
          giverDisplayName: "Tunde",
        }),
      ],
      expected: { displayName: "Tunde", cyclesCount: 1 },
    },
  ];

  it.each(cases)("$name", ({ events, expected }) => {
    const result = computeTopCarer(events);
    if (expected === null) {
      expect(result).toBeNull();
    } else {
      expect(result).not.toBeNull();
      expect(result?.displayName).toBe(expected.displayName);
      expect(result?.cyclesCount).toBe(expected.cyclesCount);
    }
  });
});

describe("computeGiverStreak", () => {
  it("counts consecutive most-recent cycles and formats streak message", () => {
    const streak = computeGiverStreak({
      allCycleStartDates: ["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01"],
      events: [
        gift({ cycleStartDate: "2026-08-01", giverEmail: "tunde@example.com" }),
        gift({ cycleStartDate: "2026-09-01", giverEmail: "tunde@example.com" }),
        gift({ cycleStartDate: "2026-10-01", giverEmail: "tunde@example.com" }),
      ],
      giverEmail: "TUNDE@example.com",
      recipientDisplayName: "Ada",
    });

    expect(streak.streakCycles).toBe(3);
    expect(streak.totalCycles).toBe(3);
    expect(streak.message).toBe("You have cared for Ada 3 cycles in a row");
  });

  it("resets streak when the giver missed the most recent cycle", () => {
    const streak = computeGiverStreak({
      allCycleStartDates: ["2026-08-01", "2026-09-01", "2026-10-01"],
      events: [
        gift({ cycleStartDate: "2026-08-01", giverEmail: "tunde@example.com" }),
        gift({ cycleStartDate: "2026-09-01", giverEmail: "tunde@example.com" }),
      ],
      giverEmail: "tunde@example.com",
      recipientDisplayName: "Ada",
    });

    expect(streak.streakCycles).toBe(0);
    expect(streak.totalCycles).toBe(2);
    expect(streak.message).toBeNull();
  });
});
