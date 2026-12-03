import { describe, expect, it } from "vitest";
import type {
  RecipientProfileDocument,
  StoreCreditEntryDocument,
} from "@/lib/db/collections";
import {
  confirmOrResumeRecipientAccount,
  evaluateDormancyState,
  isGiftingPaused,
  processDormancySweep,
  type DormancySweepStore,
} from "./dormancy";

const DAY_MS = 24 * 60 * 60 * 1000;

function makeProfile(
  overrides: Partial<RecipientProfileDocument> = {},
): RecipientProfileDocument {
  const created = new Date("2026-08-01T10:00:00.000Z");
  return {
    userId: "user-1",
    name: "Ada Okonkwo",
    phone: "+2348031234567",
    whatsappPhone: "+2348031234567",
    whatsappVerified: true,
    username: "ada",
    usernameNormalized: "ada",
    usernameChangedAt: null,
    restockDate: "2026-11-29",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Wuse II",
    address: { street: "10 Aminu Kano", area: "Wuse II" },
    waitlistedCity: null,
    headerImage: null,
    createdAt: created,
    updatedAt: created,
    ...overrides,
  };
}

function goodsCredit(cycleId: string, amountKobo: number, createdAt: Date): StoreCreditEntryDocument {
  return {
    idempotencyKey: `credit:${cycleId}`,
    recipientId: "user-1",
    storeId: "store-a",
    cycleId,
    kind: "goods",
    type: "credit",
    amountKobo,
    note: "Gift",
    createdAt,
  };
}

describe("dormancy auto-pause and self-resume", () => {
  it("nudges first after 2+ unredeemed funded cycles and 60+ days inactive, then pauses after 7-day grace window", () => {
    const t0 = new Date("2026-08-01T10:00:00.000Z");
    const c1 = new Date("2026-08-15T10:00:00.000Z");
    const c2 = new Date("2026-09-15T10:00:00.000Z");
    const entries = [goodsCredit("cycle-1", 200_000, c1), goodsCredit("cycle-2", 300_000, c2)];
    const profile = makeProfile({ createdAt: t0 });

    // Only 1 funded cycle -> none
    expect(
      evaluateDormancyState({
        now: new Date(t0.getTime() + 70 * DAY_MS),
        profile,
        lastUserActiveAt: t0,
        creditEntries: [entries[0]!],
        lastRedemptionAt: null,
        lastDispatchAt: null,
      }),
    ).toEqual({ action: "none" });

    // 2 funded cycles, only 50 days inactive -> none
    expect(
      evaluateDormancyState({
        now: new Date(t0.getTime() + 50 * DAY_MS),
        profile,
        lastUserActiveAt: t0,
        creditEntries: entries,
        lastRedemptionAt: null,
        lastDispatchAt: null,
      }),
    ).toEqual({ action: "none" });

    // 2 funded cycles + 65 days inactive, never nudged -> nudge
    const day65 = new Date(t0.getTime() + 65 * DAY_MS);
    expect(
      evaluateDormancyState({
        now: day65,
        profile,
        lastUserActiveAt: t0,
        creditEntries: entries,
        lastRedemptionAt: null,
        lastDispatchAt: null,
      }),
    ).toMatchObject({ action: "nudge", unredeemedGoodsKobo: 500_000, unredeemedFundedCycles: 2 });

    // 3 days after nudge -> still in 7-day grace window
    const nudgedProfile = makeProfile({ createdAt: t0, dormancyNudgedAt: day65 });
    expect(
      evaluateDormancyState({
        now: new Date(day65.getTime() + 3 * DAY_MS),
        profile: nudgedProfile,
        lastUserActiveAt: t0,
        creditEntries: entries,
        lastRedemptionAt: null,
        lastDispatchAt: null,
      }),
    ).toEqual({ action: "none" });

    // 8 days after nudge -> pause
    expect(
      evaluateDormancyState({
        now: new Date(day65.getTime() + 8 * DAY_MS),
        profile: nudgedProfile,
        lastUserActiveAt: t0,
        creditEntries: entries,
        lastRedemptionAt: null,
        lastDispatchAt: null,
      }),
    ).toMatchObject({ action: "pause", unredeemedGoodsKobo: 500_000 });
  });

  it("sweeps nudge -> pause and lets recipient self-resume paused_dormant but NOT frozen or closed", async () => {
    const t0 = new Date("2026-08-01T10:00:00.000Z");
    const profile = makeProfile({ createdAt: t0 });
    const entries = [
      goodsCredit("cycle-1", 250_000, new Date("2026-08-15T10:00:00.000Z")),
      goodsCredit("cycle-2", 250_000, new Date("2026-09-15T10:00:00.000Z")),
    ];
    const emails: string[] = [];
    const whatsapps: string[] = [];

    const store: DormancySweepStore = {
      async listActiveProfiles() {
        return (profile.accountStatus ?? "active") === "active" ? [profile] : [];
      },
      async findUserMeta() {
        return { email: "ada@example.com", lastActiveAt: t0 };
      },
      async listCreditEntries() {
        return entries;
      },
      async findLastRedemptionAt() {
        return null;
      },
      async findLastDispatchAt() {
        return null;
      },
      async markDormancyNudged(_id, now) {
        profile.dormancyNudgedAt = now;
      },
      async pauseAccountDormant(_id, reason, now) {
        profile.accountStatus = "paused_dormant";
        profile.accountStatusReason = reason;
        profile.accountStatusChangedAt = now;
        profile.accountStatusChangedBy = "system:dormancy";
      },
      async findProfileByUserId() {
        return profile;
      },
      async resumeOrConfirmActive(_id, now) {
        profile.accountStatus = "active";
        profile.accountStatusReason = null;
        profile.dormancyNudgedAt = null;
        profile.lastConfirmedActiveAt = now;
        return profile;
      },
    };

    const emailSender = {
      async sendEmail(p: { to: string; subject: string; text: string }) {
        emails.push(p.subject);
        return true;
      },
    };
    const whatsapp = {
      async send(p: { toPhone: string; bodyText: string }) {
        whatsapps.push(p.toPhone);
        return { sent: true as const, provider: "meta_cloud_api" as const };
      },
    };

    const day65 = new Date(t0.getTime() + 65 * DAY_MS);
    const first = await processDormancySweep({ store, emailSender, whatsapp, now: () => day65 });
    expect(first).toEqual({ evaluated: 1, nudged: 1, paused: 0 });
    expect(isGiftingPaused(profile)).toBe(false);
    expect(emails).toHaveLength(1);
    expect(whatsapps).toHaveLength(1);

    const day73 = new Date(day65.getTime() + 8 * DAY_MS);
    const second = await processDormancySweep({ store, emailSender, whatsapp, now: () => day73 });
    expect(second).toEqual({ evaluated: 1, nudged: 0, paused: 1 });
    expect(isGiftingPaused(profile)).toBe(true);

    // Recipient can self-resume a dormant-paused account.
    const resumed = await confirmOrResumeRecipientAccount("user-1", { store, now: () => day73 });
    expect(resumed).toEqual({ status: "active" });
    expect(isGiftingPaused(profile)).toBe(false);

    // Admin-frozen or closed accounts cannot self-resume.
    profile.accountStatus = "frozen";
    await expect(
      confirmOrResumeRecipientAccount("user-1", { store, now: () => day73 }),
    ).rejects.toMatchObject({ status: 403, code: "ACCOUNT_LOCKED" });

    profile.accountStatus = "closed";
    await expect(
      confirmOrResumeRecipientAccount("user-1", { store, now: () => day73 }),
    ).rejects.toMatchObject({ status: 403, code: "ACCOUNT_LOCKED" });
  });
});
