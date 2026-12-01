import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type {
  BasketFundingMode,
  OrderDocument,
  PackageDocument,
  RecipientProfileDocument,
  ReminderConsentDocument,
  ReminderDeliveryDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import type {
  GiverReminderEmailPayload,
  ReminderChannel,
  SelfBuyReminderEmailPayload,
} from "./channel";
import {
  WHATSAPP_TEMPLATES,
  type WhatsAppAlertPayload,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import { createWhatsAppReminderChannel } from "./whatsapp-channel";
import {
  confirmCancelReminder,
  inspectCancelToken,
  processDueReminders,
  type ReminderServiceDeps,
  type ReminderStore,
} from "./service";
import { verifyReminderToken } from "./tokens";

const SECRET = "test-reminder-secret-32-characters";

function makeReminderFixture(options: {
  selfBuyOptedIn?: boolean;
  selfBuyWhatsappOptedIn?: boolean;
  giverWhatsappPhone?: string | null;
  basketFundingMode?: BasketFundingMode;
  giftedCount?: number;
  nowIso?: string;
  enableWhatsapp?: boolean;
} = {}) {
  // Restock day 2026-11-29; gifting closes (and the basket is ready) 2 days before, 2026-11-27.
  // reminderLeadTimeDays sets how early before that reminders start.
  const now = new Date(options.nowIso ?? "2026-11-17T10:00:00.000Z");
  const pkgId = new ObjectId();

  const profiles: RecipientProfileDocument[] = [
    {
      _id: new ObjectId(),
      userId: "user-ada",
      name: "Ada",
      phone: "+2348031234567",
      username: "ada",
      usernameNormalized: "ada",
      usernameChangedAt: null,
      restockDate: "2026-11-29",
      city: "Abuja",
      citySlug: "abuja",
      zone: "Wuse II",
      address: { street: "10 Crescent", area: "Wuse II" },
      waitlistedCity: null,
      headerImage: null,
      basketFundingMode:
        options.basketFundingMode ??
        (options.selfBuyOptedIn ? "both" : "friends_family"),
      selfBuyReminderConsent: options.selfBuyOptedIn
        ? {
            optedIn: true,
            ...(options.selfBuyWhatsappOptedIn !== undefined
              ? { whatsappOptedIn: options.selfBuyWhatsappOptedIn }
              : {}),
            textVersion: "2026-11-self-buy-v1",
            consentedAt: new Date("2026-11-01T10:00:00.000Z"),
            cancelledAt: null,
          }
        : null,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const wishlists = new Map<string, WishlistDocument>([
    [
      "user-ada",
      {
        userId: "user-ada",
        items: [
          { basketId: "basket-1", productId: "prod-1", addedAt: now },
          { basketId: "basket-1", productId: "prod-2", addedAt: now },
        ],
        updatedAt: now,
      },
    ],
  ]);

  const packages: PackageDocument[] = [];
  const orders: OrderDocument[] = [];
  let consents: ReminderConsentDocument[] = [
    {
      _id: new ObjectId(),
      orderId: "ord-prev-1",
      email: "tunde@example.com",
      emailNormalized: "tunde@example.com",
      whatsappPhone: options.giverWhatsappPhone ?? null,
      ownerUserId: "user-ada",
      lastProductIds: ["prod-1"],
      textVersion: "2026-11-v1",
      consentedAt: new Date("2026-10-15T10:00:00.000Z"),
      cancelledAt: null,
    },
  ];
  const deliveryKeys = new Set<string>();
  const sentGiver: GiverReminderEmailPayload[] = [];
  const sentSelfBuy: SelfBuyReminderEmailPayload[] = [];

  const store: ReminderStore = {
    async listReadyProfiles() {
      return profiles.map((p) => ({ ...p }));
    },
    async findUserEmailById(userId) {
      return userId === "user-ada" ? "ada@example.com" : null;
    },
    async findWishlist(userId) {
      return wishlists.get(userId) ?? null;
    },
    async upsertPackage(input) {
      let existing = packages.find(
        (p) => p.userId === input.userId && p.cycleStartDate === input.cycleStartDate,
      );
      if (!existing) {
        existing = {
          _id: pkgId,
          userId: input.userId,
          cycleStartDate: input.cycleStartDate,
          shipDate: input.shipDate,
          giftingCutoffDate: input.giftingCutoffDate,
          city: input.city,
          citySlug: input.citySlug,
          zone: input.zone,
          status: "open",
          fulfilmentStatus: "collecting",
          totalValueKobo: 0,
          createdAt: input.now,
          updatedAt: input.now,
        };
        packages.push(existing);
      }
      return existing;
    },
    async countGiftedItems() {
      return options.giftedCount ?? 0;
    },
    async listPackagesForOwner(ownerUserId) {
      return packages.filter((p) => p.userId === ownerUserId);
    },
    async listPaidOrdersForOwner(ownerUserId) {
      return orders.filter((o) => o.ownerUserId === ownerUserId);
    },
    async listActiveGiverConsents(ownerUserId) {
      return consents.filter(
        (c) => c.ownerUserId === ownerUserId && !c.cancelledAt,
      );
    },
    async recordDeliveryOnce(doc: ReminderDeliveryDocument) {
      const key = `${doc.packageId}::${doc.kind}::${doc.channel}::${doc.recipientEmailNormalized}`;
      if (deliveryKeys.has(key)) return false;
      deliveryKeys.add(key);
      return true;
    },
    async deleteGiverReminders(ownerUserId, emailNormalized) {
      const before = consents.length;
      consents = consents.filter(
        (c) =>
          !(
            c.ownerUserId === ownerUserId &&
            (c.emailNormalized ?? c.email.toLowerCase()) === emailNormalized
          ),
      );
      return before - consents.length;
    },
    async cancelOwnerSelfBuyReminder(ownerUserId, ts) {
      const profile = profiles.find((p) => p.userId === ownerUserId);
      if (!profile?.selfBuyReminderConsent) return false;
      profile.selfBuyReminderConsent = {
        ...profile.selfBuyReminderConsent,
        optedIn: false,
        cancelledAt: ts,
      };
      return true;
    },
  };

  const channel: ReminderChannel = {
    name: "test-email",
    async sendGiverReminder(payload) {
      sentGiver.push(payload);
    },
    async sendSelfBuyReminder(payload) {
      sentSelfBuy.push(payload);
    },
  };

  const settingsDeps: SettingsServiceDeps = {
    store: {
      readAll: async () =>
        Object.entries({
          ...DEFAULT_SETTINGS,
          reminderLeadTimeDays: 10,
        }).map(([key, value]) => ({ key, value })),
      upsertMany: async () => {},
      insertAuditLogs: async () => {},
      listAuditLogs: async () => [],
    },
    useCache: false,
  };

  const sentWhatsapp: WhatsAppAlertPayload[] = [];
  const whatsappSender: WhatsAppSender = {
    async send(payload) {
      sentWhatsapp.push(payload);
      return { sent: true, provider: "meta_cloud_api", messageId: "wamid.test" };
    },
  };
  const whatsappChannel = options.enableWhatsapp
    ? createWhatsAppReminderChannel({ sender: whatsappSender, configured: true })
    : createWhatsAppReminderChannel({ sender: whatsappSender, configured: false });

  const deps: ReminderServiceDeps = {
    store,
    channel,
    whatsappChannel,
    settingsDeps,
    tokenSecret: SECRET,
    appOrigin: "https://gumdrup.com",
    now: () => now,
  };

  return {
    deps,
    sentGiver,
    sentSelfBuy,
    sentWhatsapp,
    getConsents: () => consents,
    clearDeliveries: () => deliveryKeys.clear(),
  };
}

describe("Phase 5 scheduled reminders & safe cancellation", () => {
  it("does not send reminders before the 10-day lead time window", async () => {
    const early = makeReminderFixture({
      selfBuyOptedIn: true,
      nowIso: "2026-11-16T10:00:00.000Z", // 11 days before 2026-11-27 ship date
    });
    const res = await processDueReminders(early.deps);
    expect(res.giverRemindersSent).toBe(0);
    expect(res.selfBuyRemindersSent).toBe(0);
  });

  it("sends giver reminder with signed Fill basket and Cancel links, ignores GET inspect, and deletes contact on POST confirm", async () => {
    const { deps, sentGiver, getConsents, clearDeliveries } = makeReminderFixture({
      selfBuyOptedIn: false,
    });

    const firstRun = await processDueReminders(deps);
    expect(firstRun.giverRemindersSent).toBe(1);
    expect(firstRun.selfBuyRemindersSent).toBe(0);
    expect(sentGiver).toHaveLength(1);

    const email = sentGiver[0]!;
    const fillToken = new URL(email.fillBasketUrl).searchParams.get("fill")!;
    const cancelToken = new URL(email.cancelUrl).searchParams.get("token")!;

    const parsedFill = verifyReminderToken(fillToken, "fill_basket", {
      secret: SECRET,
      now: deps.now!(),
    });
    expect(parsedFill?.giverEmail).toBe("tunde@example.com");
    expect(parsedFill?.productIds).toEqual(["prod-1"]);

    // Opening the cancel link (GET -> inspectCancelToken) changes NOTHING.
    const inspected = inspectCancelToken(cancelToken, {
      secret: SECRET,
      now: deps.now!(),
    });
    expect(inspected?.kind).toBe("giver");
    expect(getConsents()).toHaveLength(1);

    // Repeat hourly run does not duplicate the reminder for the same package.
    const repeatRun = await processDueReminders(deps);
    expect(repeatRun.giverRemindersSent).toBe(0);

    // Explicitly confirming cancellation (POST) deletes the giver's contact & pending reminders.
    const confirmed = await confirmCancelReminder(cancelToken, deps);
    expect(confirmed).toEqual({ ok: true, kind: "giver" });
    expect(getConsents()).toHaveLength(0);

    // Even in a future cycle, the cancelled giver gets NO reminder.
    clearDeliveries();
    const afterCancel = await processDueReminders(deps);
    expect(afterCancel.giverRemindersSent).toBe(0);
  });

  it("sends one self-buy email when opted in, and skips when package is full or cancelled", async () => {
    // 1. Opted in + unpaid items -> gets 1 email with payment & cancel links.
    const active = makeReminderFixture({ selfBuyOptedIn: true, giftedCount: 1 });
    const run1 = await processDueReminders(active.deps);
    expect(run1.selfBuyRemindersSent).toBe(1);
    expect(active.sentSelfBuy).toHaveLength(1);
    const selfEmail = active.sentSelfBuy[0]!;
    expect(selfEmail.unpaidItemCount).toBe(1);
    expect(selfEmail.selfBuyUrl).toContain("/self-buy?token=");
    expect(selfEmail.cancelUrl).toContain("/reminders/cancel?token=");

    // Cancel self-buy reminders -> no future emails.
    const cancelToken = new URL(selfEmail.cancelUrl).searchParams.get("token")!;
    const cancelled = await confirmCancelReminder(cancelToken, active.deps);
    expect(cancelled).toEqual({ ok: true, kind: "owner" });
    active.clearDeliveries();
    const afterCancel = await processDueReminders(active.deps);
    expect(afterCancel.selfBuyRemindersSent).toBe(0);

    // 2. Package already full -> skipped (0 emails).
    const full = makeReminderFixture({ selfBuyOptedIn: true, giftedCount: 2 });
    const runFull = await processDueReminders(full.deps);
    expect(runFull.selfBuyRemindersSent).toBe(0);
    expect(runFull.giverRemindersSent).toBe(0);
  });

  it("respects basketFundingMode: 'me' pauses giver reminders, 'friends_family' skips owner reminders, 'both' sends both", async () => {
    // 1. "me" + opted in -> owner gets reminder, past givers are paused
    const meOnly = makeReminderFixture({
      basketFundingMode: "me",
      selfBuyOptedIn: true,
      giftedCount: 0,
    });
    const meRes = await processDueReminders(meOnly.deps);
    expect(meRes.giverRemindersSent).toBe(0);
    expect(meRes.selfBuyRemindersSent).toBe(1);

    // 2. "friends_family" -> givers get reminder, owner does not even if previously opted in
    const friendsOnly = makeReminderFixture({
      basketFundingMode: "friends_family",
      selfBuyOptedIn: true,
      giftedCount: 0,
    });
    const friendsRes = await processDueReminders(friendsOnly.deps);
    expect(friendsRes.giverRemindersSent).toBe(1);
    expect(friendsRes.selfBuyRemindersSent).toBe(0);

    // 3. "both" + opted in -> both givers and owner get reminders
    const both = makeReminderFixture({
      basketFundingMode: "both",
      selfBuyOptedIn: true,
      giftedCount: 0,
    });
    const bothRes = await processDueReminders(both.deps);
    expect(bothRes.giverRemindersSent).toBe(1);
    expect(bothRes.selfBuyRemindersSent).toBe(1);
  });

  it("Phase Delta: dispatches Meta WhatsApp templates alongside email for both giver and owner, deduplicates per channel, and respects WhatsApp opt-out", async () => {
    const multi = makeReminderFixture({
      basketFundingMode: "both",
      selfBuyOptedIn: true,
      selfBuyWhatsappOptedIn: true,
      giverWhatsappPhone: "+2348091112222",
      giftedCount: 1,
      enableWhatsapp: true,
    });

    const first = await processDueReminders(multi.deps);
    expect(first.giverRemindersSent).toBe(1);
    expect(first.selfBuyRemindersSent).toBe(1);
    expect(first.giverWhatsappRemindersSent).toBe(1);
    expect(first.selfBuyWhatsappRemindersSent).toBe(1);
    expect(multi.sentWhatsapp).toHaveLength(2);

    const giverWa = multi.sentWhatsapp.find(
      (msg) => msg.templateName === WHATSAPP_TEMPLATES.giverCycleReminder,
    );
    const ownerWa = multi.sentWhatsapp.find(
      (msg) => msg.templateName === WHATSAPP_TEMPLATES.ownerCycleReminder,
    );

    expect(giverWa?.toPhone).toBe("+2348091112222");
    expect(giverWa?.templateParams).toHaveLength(3);
    expect(giverWa?.templateParams?.[0]).toBe("Ada");
    expect(giverWa?.templateParams?.[2]).toContain("https://gumdrup.com/ada?fill=");

    expect(ownerWa?.toPhone).toBe("+2348031234567");
    expect(ownerWa?.templateParams).toHaveLength(4);
    expect(ownerWa?.templateParams?.[0]).toBe("Ada");
    expect(ownerWa?.templateParams?.[1]).toBe("1 item");
    expect(ownerWa?.templateParams?.[3]).toContain("https://gumdrup.com/self-buy?token=");

    // Every WhatsApp reminder carries a "Stop reminders" button with a valid cancel token.
    const kinds: string[] = [];
    for (const msg of [giverWa, ownerWa]) {
      const button = msg?.templateButtons?.[0];
      expect(button).toMatchObject({ index: 0, subType: "url" });
      const inspected = inspectCancelToken(decodeURIComponent(button!.text), {
        secret: SECRET,
        now: multi.deps.now!(),
      });
      expect(inspected).not.toBeNull();
      kinds.push(inspected!.kind);
    }
    expect(kinds).toEqual(["giver", "owner"]);

    // Repeat cron run is strictly idempotent across both email & WhatsApp
    const repeat = await processDueReminders(multi.deps);
    expect(repeat.giverRemindersSent).toBe(0);
    expect(repeat.selfBuyRemindersSent).toBe(0);
    expect(repeat.giverWhatsappRemindersSent).toBe(0);
    expect(repeat.selfBuyWhatsappRemindersSent).toBe(0);

    // Owner opts out of WhatsApp while keeping email reminders -> only email sends
    const ownerEmailOnly = makeReminderFixture({
      basketFundingMode: "me",
      selfBuyOptedIn: true,
      selfBuyWhatsappOptedIn: false,
      giftedCount: 0,
      enableWhatsapp: true,
    });
    const emailOnlyRes = await processDueReminders(ownerEmailOnly.deps);
    expect(emailOnlyRes.selfBuyRemindersSent).toBe(1);
    expect(emailOnlyRes.selfBuyWhatsappRemindersSent).toBe(0);
    expect(ownerEmailOnly.sentWhatsapp).toHaveLength(0);
  });
});
