import { beforeAll, describe, expect, it } from "vitest";
import { createInMemoryAuditLogStore } from "@/lib/audit/log";
import type { StoreSetupEmailPayload } from "@/lib/notifications/channel";
import { createFakePaymentProvider } from "@/lib/payments/fake";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/schema";
import type { SettingsStore } from "@/lib/settings/service";
import { MERCHANT_AGREEMENT_VERSION } from "@/lib/legal/merchant-agreement";
import { createInMemoryPartnerStoreRepository } from "./in-memory";
import {
  acceptMerchantAgreement,
  activateStore,
  approveBankChange,
  businessNamesMatch,
  completeStoreSetup,
  hasAcceptedCurrentMerchantAgreement,
  sendStoreWhatsAppCode,
  verifyStoreWhatsAppCode,
  findNearbyPartnerStores,
  inviteStore,
  isStoreSelectable,
  processStoreSetupReminders,
  recreateStoreSubaccount,
  requestBankChange,
  setStoreWalkIns,
  updateStoreAddress,
} from "./service";
import { seedActiveStore } from "./test-fixtures";

beforeAll(() => {
  process.env.FIELD_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
});

function settingsStore(overrides: Partial<AppSettings> = {}): SettingsStore {
  const merged = { ...DEFAULT_SETTINGS, ...overrides };
  return {
    async readAll() {
      return Object.entries(merged).map(([key, value]) => ({ key, value }));
    },
    async upsertMany() {},
    async insertAuditLogs() {},
    async listAuditLogs() {
      return [];
    },
  };
}

function setup(accountNames: Record<string, string> = {}) {
  let now = new Date("2026-12-01T09:00:00Z");
  const repo = createInMemoryPartnerStoreRepository();
  const audit = createInMemoryAuditLogStore();
  const provider = createFakePaymentProvider({ accountNames });
  const emails: StoreSetupEmailPayload[] = [];
  const deps = {
    store: repo,
    audit,
    provider,
    settingsDeps: { store: settingsStore() },
    notifications: { sendStoreSetupEmail: async (p: StoreSetupEmailPayload) => void emails.push(p) },
    now: () => now,
    appOrigin: "https://gumdrup.test",
    // WhatsApp codes: fixed and "sent" without Meta.
    generateCode: () => "123456",
    whatsapp: { send: async () => ({ sent: true, provider: "meta_cloud_api" as const }) },
  };
  return {
    repo,
    audit,
    provider,
    emails,
    deps,
    advanceDays(days: number) {
      now = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
    },
  };
}

const setupInput = (accountNumber = "0123456789") => ({
  address: {
    placeId: "ChIJ-wuse",
    formattedAddress: "12 Aminu Kano Crescent, Wuse II, Abuja",
    area: "Wuse II",
    city: "Abuja",
    countryCode: "NG",
    lat: 9.0765,
    lng: 7.4828,
  },
  phone: "+2348011112222",
  whatsappPhone: "+2348011112222",
  bank: { bankCode: "058", bankName: "GTBank", accountNumber },
  confirmedAccountName: true as const,
  confirmedDeliveries: true as const,
  acceptsWalkIns: true,
  merchantAgreement: {
    accepted: true as const,
    version: MERCHANT_AGREEMENT_VERSION,
    signatoryName: "Chidinma Okafor",
    signatoryRole: "Managing Director",
  },
});

/** Store setup now requires the WhatsApp number to be confirmed by code first, as for users. */
async function setupWithVerifiedWhatsApp(
  storeId: string,
  input: ReturnType<typeof setupInput>,
  actorEmail: string,
  deps: Parameters<typeof completeStoreSetup>[3],
) {
  await sendStoreWhatsAppCode(storeId, input.whatsappPhone, deps);
  await verifyStoreWhatsAppCode(storeId, "123456", deps);
  return completeStoreSetup(storeId, input, actorEmail, deps);
}

describe("business name matching", () => {
  it("ignores case, punctuation and Ltd/Limited", () => {
    expect(businessNamesMatch("H-Medix Pharmacy", "H MEDIX PHARMACY LTD.")).toBe(true);
    expect(businessNamesMatch("HealthPlus Limited", "healthplus")).toBe(true);
    expect(businessNamesMatch("H-Medix", "Medplus")).toBe(false);
  });

  it("treats apostrophes as nothing and & as 'and'", () => {
    expect(businessNamesMatch("Jay's Store", "JAYS STORE")).toBe(true);
    expect(businessNamesMatch("Jay\u2019s Store", "Jay's Store")).toBe(true);
    expect(businessNamesMatch("Ade & Sons", "ADE AND SONS LTD")).toBe(true);
    expect(businessNamesMatch("Ade&Sons", "Ade and Sons")).toBe(true);
    // Banks often leave the "&" out entirely.
    expect(businessNamesMatch("Heracules Design & Tech Ltd", "HERACULES DESIGN TECH LTD")).toBe(true);
    expect(businessNamesMatch("Ade & Sons", "ADE SONS")).toBe(true);
  });

  it("still needs the same words in the same order", () => {
    expect(businessNamesMatch("Jay's Store", "Justice El-Roy Sainte")).toBe(false);
    expect(businessNamesMatch("Glow Beauty", "Glow Beauty Stores")).toBe(false);
    expect(businessNamesMatch("Glow Beauty", "Beauty Glow")).toBe(false);
    expect(businessNamesMatch("", "")).toBe(false);
  });
});

describe("store onboarding and activation", () => {
  it("admin invites with name + email only; the store sets itself up; Root activates", async () => {
    const t = setup({ "0123456789": "H-MEDIX PHARMACY LTD" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "Owner@HMedix.example" }, "admin@gumdrup.com", t.deps);
    expect(invited.status).toBe("invited");
    expect(invited.formattedAddress).toBe("");
    expect(invited.bankLast4).toBe("");
    expect(t.emails).toEqual([expect.objectContaining({ kind: "invite", recipientEmail: "owner@hmedix.example" })]);

    const pending = await setupWithVerifiedWhatsApp(invited.id, setupInput(), "owner@hmedix.example", t.deps);
    expect(pending.status).toBe("pending_activation");
    expect(pending.resolvedAccountName).toBe("H-MEDIX PHARMACY LTD");
    expect(pending.nameMatch).toBe(true);
    expect(pending.selectable).toBe(false);
    expect(t.repo.stores[0]!.bankDetailsEncrypted).not.toContain("0123456789");
    expect(t.repo.stores[0]!.placeId).toBe("ChIJ-wuse");

    const { activated, store } = await activateStore(invited.id, {}, "root@gumdrup.com", t.deps);
    expect(activated).toBe(true);
    expect(store.status).toBe("active");
    expect(store.subaccountStatus).toBe("verified");
    expect(store.selectable).toBe(true);
    expect(t.repo.stores[0]!.subaccountCode).toMatch(/^RS_/);

    const nearby = await findNearbyPartnerStores({ lat: 9.07, lng: 7.48 }, t.deps);
    expect(nearby.stores.map((s) => s.id)).toEqual([invited.id]);
  });

  it("re-checks the names at activation: a stale saved 'no match' doesn't block names that now match", async () => {
    const t = setup({ "0123456789": "HERACULES DESIGN TECH LTD" });
    const invited = await inviteStore({ name: "Heracules Design & Tech Ltd", email: "owner@hmedix.example" }, "admin@gumdrup.com", t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "owner@hmedix.example", t.deps);
    // Saved at setup, under rules that were stricter than today's.
    t.repo.stores[0]!.nameMatch = false;
    const { activated, store } = await activateStore(invited.id, {}, "root@gumdrup.com", t.deps);
    expect(activated).toBe(true);
    expect(store.nameMatch).toBe(true);
  });

  it("a name mismatch blocks verification until Root overrides with a note", async () => {
    const t = setup({ "0123456789": "SOMEONE ELSE ENTERPRISES" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "owner@hmedix.example" }, "admin@gumdrup.com", t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "owner@hmedix.example", t.deps);

    const blocked = await activateStore(invited.id, {}, "root@gumdrup.com", t.deps);
    expect(blocked.activated).toBe(false);
    expect(blocked.store.subaccountStatus).toBe("failed");
    expect(blocked.store.subaccountFailureReason).toContain("does not match");
    expect(blocked.store.status).toBe("pending_activation");
    expect(isStoreSelectable(t.repo.stores[0]!)).toBe(false);
    expect(t.provider.subaccounts).toHaveLength(0);

    const overridden = await activateStore(
      invited.id,
      { overrideNote: "Trading name; CAC certificate checked." },
      "root@gumdrup.com",
      t.deps,
    );
    expect(overridden.activated).toBe(true);
    expect(overridden.store.nameMatchOverrideNote).toBe("Trading name; CAC certificate checked.");
    const overrideLog = t.audit.entries.find((e) => e.action === "store.name_mismatch_override");
    expect(overrideLog?.note).toBe("Trading name; CAC certificate checked.");
  });

  it("reuses the existing subaccount when the bank account already has one", async () => {
    const t = setup({ "0123456789": "H-Medix Pharmacy" });
    const existing = await t.provider.createSubaccount({
      businessName: "x",
      bankCode: "058",
      accountNumber: "0123456789",
      businessMobile: "0",
      businessEmail: "x@y.z",
    });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "o@h.example" }, "admin@gumdrup.com", t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "o@h.example", t.deps);
    const { activated } = await activateStore(invited.id, {}, "root@gumdrup.com", t.deps);
    expect(activated).toBe(true);
    expect(t.repo.stores[0]!.subaccountCode).toBe(existing.subaccountCode);
  });

  it("a bank change keeps the old details active until Root approves", async () => {
    const t = setup({ "0123456789": "H-Medix Pharmacy", "9999999999": "H-Medix Pharmacy Ltd" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "o@h.example" }, "admin@gumdrup.com", t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "o@h.example", t.deps);
    await activateStore(invited.id, {}, "root@gumdrup.com", t.deps);
    const oldCode = t.repo.stores[0]!.subaccountCode;

    const requested = await requestBankChange(
      invited.id,
      { bankCode: "044", bankName: "Access Bank", accountNumber: "9999999999", confirmedAccountName: true },
      "o@h.example",
      t.deps,
    );
    expect(requested.pendingBankChange?.bankLast4).toBe("9999");
    expect(requested.bankLast4).toBe("6789");
    expect(t.repo.stores[0]!.subaccountCode).toBe(oldCode);
    expect(requested.selectable).toBe(true);

    const approved = await approveBankChange(invited.id, {}, "root@gumdrup.com", t.deps);
    expect(approved.pendingBankChange).toBeNull();
    expect(approved.bankLast4).toBe("9999");
    expect(t.repo.stores[0]!.subaccountCode).not.toBe(oldCode);
    expect(t.audit.entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(["store.bank_change_requested", "store.bank_change_approved"]),
    );
  });

  it("address changes apply immediately and are audit-logged", async () => {
    const t = setup({ "0123456789": "H-Medix Pharmacy" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "o@h.example" }, "admin@gumdrup.com", t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "o@h.example", t.deps);
    const moved = await updateStoreAddress(
      invited.id,
      { ...setupInput().address, placeId: "ChIJ-garki", formattedAddress: "Garki, Abuja", area: "Garki" },
      { email: "root@gumdrup.com", asRoot: true },
      t.deps,
    );
    expect(moved.area).toBe("Garki");
    expect(t.audit.entries.at(-1)?.action).toBe("store.address_changed_by_root");
  });
});

describe("store setup reminders", () => {
  it("sends one reminder at each interval, then stops and marks the store stalled", async () => {
    const t = setup();
    const invited = await inviteStore({ name: "Slow Store", email: "slow@store.example" }, "admin@gumdrup.com", t.deps);
    t.emails.length = 0;

    t.advanceDays(2);
    expect(await processStoreSetupReminders(t.deps)).toEqual({ firstSent: 0, secondSent: 0 });

    t.advanceDays(1); // day 3
    expect(await processStoreSetupReminders(t.deps)).toEqual({ firstSent: 1, secondSent: 0 });
    // The hourly schedule runs again: never a second email for the same interval.
    expect(await processStoreSetupReminders(t.deps)).toEqual({ firstSent: 0, secondSent: 0 });

    t.advanceDays(4); // day 7
    expect(await processStoreSetupReminders(t.deps)).toEqual({ firstSent: 0, secondSent: 1 });

    t.advanceDays(10);
    expect(await processStoreSetupReminders(t.deps)).toEqual({ firstSent: 0, secondSent: 0 });

    expect(t.emails.map((e) => e.kind)).toEqual(["first_reminder", "second_reminder"]);
    // Invites open the store app, whose sign-in leads straight into setup.
    expect(t.emails[0]!.signInUrl).toBe("https://gumdrup.test/");
    const [dto] = await (await import("./service")).listPartnerStores(t.deps);
    expect(dto!.id).toBe(invited.id);
    expect(dto!.setupStalled).toBe(true);
  });

  it("stops reminding once the store reaches pending_activation", async () => {
    const t = setup({ "0123456789": "Quick Store" });
    const invited = await inviteStore({ name: "Quick Store", email: "q@store.example" }, "admin@gumdrup.com", t.deps);
    t.emails.length = 0;
    t.advanceDays(3);
    await processStoreSetupReminders(t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "q@store.example", t.deps);
    t.advanceDays(5);
    await processStoreSetupReminders(t.deps);
    expect(t.emails.map((e) => e.kind)).toEqual(["first_reminder"]);
  });
});

describe("store setup phone and WhatsApp validation", () => {
  it("rejects invalid numbers and normalizes valid ones to +234", async () => {
    const t = setup({ "0123456789": "H-MEDIX PHARMACY LTD" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "o@h.example" }, "admin@gumdrup.com", t.deps);
    await expect(
      completeStoreSetup(invited.id, { ...setupInput(), phone: "12345" }, "o@h.example", t.deps),
    ).rejects.toThrow(/Store phone: Enter a valid Nigeria phone number/);

    await sendStoreWhatsAppCode(invited.id, "0801 111 2222", t.deps);
    await verifyStoreWhatsAppCode(invited.id, "123456", t.deps);
    const done = await completeStoreSetup(
      invited.id,
      { ...setupInput(), phone: "0801 111 2222", whatsappPhone: "08011112222" },
      "o@h.example",
      t.deps,
    );
    expect(done.status).toBe("pending_activation");
    const stored = await t.repo.findById(invited.id);
    expect(stored?.phone).toBe("+2348011112222");
    expect(stored?.whatsappPhone).toBe("+2348011112222");
  });

  it("refuses setup until the WhatsApp number is confirmed by code, and only that number", async () => {
    const t = setup({ "0123456789": "H-MEDIX PHARMACY LTD" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "o@h.example" }, "admin@gumdrup.com", t.deps);
    await expect(completeStoreSetup(invited.id, setupInput(), "o@h.example", t.deps)).rejects.toMatchObject({
      code: "WHATSAPP_NOT_VERIFIED",
    });

    await sendStoreWhatsAppCode(invited.id, "+2348011112222", t.deps);
    await expect(verifyStoreWhatsAppCode(invited.id, "000000", t.deps)).rejects.toMatchObject({ code: "WRONG_CODE" });
    await verifyStoreWhatsAppCode(invited.id, "123456", t.deps);

    // A different WhatsApp number than the one confirmed is refused.
    await expect(
      completeStoreSetup(invited.id, { ...setupInput(), whatsappPhone: "+2348031234567" }, "o@h.example", t.deps),
    ).rejects.toMatchObject({ code: "WHATSAPP_NOT_VERIFIED" });
    expect((await completeStoreSetup(invited.id, setupInput(), "o@h.example", t.deps)).status).toBe("pending_activation");
  });

  it("expires codes after 10 minutes and locks after 5 wrong tries", async () => {
    const t = setup();
    const invited = await inviteStore({ name: "Glow", email: "g@glow.example" }, "admin@gumdrup.com", t.deps);
    await sendStoreWhatsAppCode(invited.id, "+2348011112222", t.deps);
    for (let i = 0; i < 4; i += 1) {
      await expect(verifyStoreWhatsAppCode(invited.id, "999999", t.deps)).rejects.toMatchObject({ code: "WRONG_CODE" });
    }
    await expect(verifyStoreWhatsAppCode(invited.id, "999999", t.deps)).rejects.toMatchObject({
      code: "TOO_MANY_ATTEMPTS",
    });
    await expect(verifyStoreWhatsAppCode(invited.id, "123456", t.deps)).rejects.toMatchObject({ code: "NO_ACTIVE_CODE" });

    await sendStoreWhatsAppCode(invited.id, "+2348011112222", t.deps);
    t.advanceDays(1);
    await expect(verifyStoreWhatsAppCode(invited.id, "123456", t.deps)).rejects.toMatchObject({ code: "CODE_EXPIRED" });
  });
});

describe("walk-ins and deliveries", () => {
  it("setup requires the delivery confirmation and records it", async () => {
    const t = setup({ "0123456789": "H-MEDIX PHARMACY LTD" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "owner@hmedix.example" }, "admin@gumdrup.com", t.deps);
    const { confirmedDeliveries: _omit, ...withoutConfirm } = setupInput();
    await sendStoreWhatsAppCode(invited.id, withoutConfirm.whatsappPhone, t.deps);
    await verifyStoreWhatsAppCode(invited.id, "123456", t.deps);
    await expect(completeStoreSetup(invited.id, withoutConfirm, "owner@hmedix.example", t.deps)).rejects.toThrow();

    const done = await completeStoreSetup(invited.id, { ...setupInput(), acceptsWalkIns: false }, "owner@hmedix.example", t.deps);
    expect(done.deliveryConfirmedAt).not.toBeNull();
    expect(done.acceptsWalkIns).toBe(false);
    expect(t.audit.entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(["store.deliveries_confirmed", "store.walk_ins_changed"]),
    );
  });

  it("a store cannot become active without deliveryConfirmedAt", async () => {
    const t = setup({ "0123456789": "H-MEDIX PHARMACY LTD" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "owner@hmedix.example" }, "admin@gumdrup.com", t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "owner@hmedix.example", t.deps);
    // A store whose setup predates the confirmation.
    await t.repo.update(invited.id, { deliveryConfirmedAt: null });
    await expect(activateStore(invited.id, {}, "root@gumdrup.com", t.deps)).rejects.toMatchObject({
      code: "DELIVERY_NOT_CONFIRMED",
    });
    expect(t.repo.stores[0]!.status).toBe("pending_activation");
  });

  it("refuses walk-ins off while a shopper-off basket is open; Root overrides with a note", async () => {
    const t = setup();
    const { id } = seedActiveStore(t.repo);
    const deps = { ...t.deps, countShopperOffBaskets: async () => 2 };
    await expect(
      setStoreWalkIns(id, { acceptsWalkIns: false }, { email: "manager@store.example", asRoot: false }, deps),
    ).rejects.toMatchObject({ code: "BASKETS_NEED_WALK_INS", message: expect.stringContaining("2 open baskets") });
    // A note from the store is ignored: only Root can override.
    await expect(
      setStoreWalkIns(id, { acceptsWalkIns: false, overrideNote: "please" }, { email: "manager@store.example", asRoot: false }, deps),
    ).rejects.toMatchObject({ code: "BASKETS_NEED_WALK_INS" });

    const overridden = await setStoreWalkIns(
      id,
      { acceptsWalkIns: false, overrideNote: "Store closed its counter; baskets contacted" },
      { email: "root@gumdrup.com", asRoot: true },
      deps,
    );
    expect(overridden.acceptsWalkIns).toBe(false);
    const entry = t.audit.entries.find((e) => e.action === "store.walk_ins_changed_override");
    expect(entry).toMatchObject({ actorEmail: "root@gumdrup.com", note: "Store closed its counter; baskets contacted" });
    expect(entry!.details).toMatchObject({ from: true, to: false, affectedBaskets: 2 });
  });

  it("lets the store turn walk-ins off when no basket depends on them, and logs it", async () => {
    const t = setup();
    const { id } = seedActiveStore(t.repo);
    const deps = { ...t.deps, countShopperOffBaskets: async () => 0 };
    const off = await setStoreWalkIns(id, { acceptsWalkIns: false }, { email: "manager@store.example", asRoot: false }, deps);
    expect(off.acceptsWalkIns).toBe(false);
    const on = await setStoreWalkIns(id, { acceptsWalkIns: true }, { email: "manager@store.example", asRoot: false }, deps);
    expect(on.acceptsWalkIns).toBe(true);
    expect(t.audit.entries.filter((e) => e.action === "store.walk_ins_changed")).toHaveLength(2);
  });

  it("finds delivery-only stores within their own radius and never returns their address", async () => {
    const t = setup();
    t.deps.settingsDeps = { store: settingsStore({ storeDiscoveryRadiusKm: 5, deliveryOnlyDiscoveryRadiusKm: 12 }) };
    // ~9 km north of the search point.
    const far = seedActiveStore(t.repo, {
      name: "Far Delivery",
      acceptsWalkIns: false,
      lat: 9.15,
      lng: 7.48,
      area: "Secret Close",
      formattedAddress: "7 Secret Close, Kubwa, Abuja",
    });
    const farWalkIn = seedActiveStore(t.repo, { name: "Far Walk-in", lat: 9.15, lng: 7.48 });
    const near = seedActiveStore(t.repo, { name: "Near", lat: 9.071, lng: 7.481 });
    const result = await findNearbyPartnerStores({ lat: 9.07, lng: 7.48 }, t.deps);
    const ids = result.stores.map((s) => s.id);
    expect(ids).toContain(far.id);
    expect(ids).toContain(near.id);
    expect(ids).not.toContain(farWalkIn.id);
    const deliveryOnly = result.stores.find((s) => s.id === far.id)!;
    expect(deliveryOnly.acceptsWalkIns).toBe(false);
    expect(deliveryOnly).toMatchObject({ formattedAddress: "", area: "", lat: null, lng: null });
    expect(JSON.stringify(result)).not.toContain("Secret Close");
    expect(result.stores.find((s) => s.id === near.id)!.formattedAddress).toBe("Wuse II, Abuja");
  });
});

describe("moving a store to the current payment provider", () => {
  it("creates a new subaccount from the bank details on file and logs it", async () => {
    const t = setup({ "0123456789": "H-MEDIX PHARMACY LTD" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "owner@hmedix.example" }, "admin@gumdrup.com", t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "owner@hmedix.example", t.deps);
    await activateStore(invited.id, {}, "root@gumdrup.com", t.deps);
    // As if this store had been set up on another provider.
    await t.repo.update(invited.id, { subaccountCode: "RS_OLDPROVIDER" });

    const moved = await recreateStoreSubaccount(invited.id, "root@gumdrup.com", t.deps);
    expect(t.repo.stores[0]!.subaccountCode).not.toBe("RS_OLDPROVIDER");
    expect(moved.subaccountStatus).toBe("verified");
    const entry = t.audit.entries.find((e) => e.action === "store.subaccount_recreated");
    expect(entry?.details).toMatchObject({ fromSubaccount: "RS_OLDPROVIDER" });
  });

  it("refuses a store that has not been activated", async () => {
    const t = setup();
    const invited = await inviteStore({ name: "New Store", email: "n@x.example" }, "admin@gumdrup.com", t.deps);
    await expect(recreateStoreSubaccount(invited.id, "root@gumdrup.com", t.deps)).rejects.toMatchObject({ code: "NOT_ACTIVE" });
  });
});

describe("merchant agreement acceptance", () => {
  it("requires valid Merchant Agreement acceptance during store setup and records full audit trail", async () => {
    const t = setup({ "0123456789": "H-MEDIX PHARMACY LTD" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "owner@hmedix.example" }, "admin@gumdrup.com", t.deps);
    await sendStoreWhatsAppCode(invited.id, "+2348011112222", t.deps);
    await verifyStoreWhatsAppCode(invited.id, "123456", t.deps);

    // Missing agreement is rejected
    const { merchantAgreement: _omit, ...withoutAgreement } = setupInput();
    void _omit;
    await expect(completeStoreSetup(invited.id, withoutAgreement, "owner@hmedix.example", t.deps)).rejects.toThrow();

    // Outdated version is rejected
    await expect(
      completeStoreSetup(
        invited.id,
        {
          ...setupInput(),
          merchantAgreement: { ...setupInput().merchantAgreement, version: "2020-01-01-old" },
        },
        "owner@hmedix.example",
        t.deps,
      ),
    ).rejects.toThrow();

    // Missing signatory name is rejected
    await expect(
      completeStoreSetup(
        invited.id,
        {
          ...setupInput(),
          merchantAgreement: { ...setupInput().merchantAgreement, signatoryName: " " },
        },
        "owner@hmedix.example",
        t.deps,
      ),
    ).rejects.toThrow();

    // Valid signature succeeds and logs IP + user-agent + audit entry
    const pending = await completeStoreSetup(
      invited.id,
      setupInput(),
      { email: "owner@hmedix.example", ip: "102.89.1.42", userAgent: "Mozilla/5.0 TestBrowser" },
      t.deps,
    );
    expect(pending.merchantAgreement).toMatchObject({
      version: MERCHANT_AGREEMENT_VERSION,
      signatoryName: "Chidinma Okafor",
      signatoryRole: "Managing Director",
      acceptedByEmail: "owner@hmedix.example",
      acceptedCurrent: true,
    });
    expect(t.repo.stores[0]!.merchantAgreement?.acceptedIp).toBe("102.89.1.42");
    expect(t.repo.stores[0]!.merchantAgreement?.userAgent).toBe("Mozilla/5.0 TestBrowser");
    const agreementAudit = t.audit.entries.find((e) => e.action === "store.merchant_agreement_accepted");
    expect(agreementAudit?.details).toMatchObject({
      version: MERCHANT_AGREEMENT_VERSION,
      signatoryName: "Chidinma Okafor",
      signatoryRole: "Managing Director",
      ip: "102.89.1.42",
      during: "setup",
    });
  });

  it("blocks activation when agreement is missing and allows pre-existing pending or active stores to sign", async () => {
    const t = setup({ "0123456789": "H-MEDIX PHARMACY LTD" });
    const invited = await inviteStore({ name: "H-Medix Pharmacy", email: "owner@hmedix.example" }, "admin@gumdrup.com", t.deps);
    await setupWithVerifiedWhatsApp(invited.id, setupInput(), "owner@hmedix.example", t.deps);

    // Simulate a legacy pending_activation store submitted before Merchant Agreement existed
    await t.repo.update(invited.id, { merchantAgreement: null });
    expect(hasAcceptedCurrentMerchantAgreement(t.repo.stores[0]!)).toBe(false);

    await expect(activateStore(invited.id, {}, "root@gumdrup.com", t.deps)).rejects.toMatchObject({
      status: 409,
      code: "MERCHANT_AGREEMENT_REQUIRED",
    });

    // Store manager signs the agreement
    const signed = await acceptMerchantAgreement(
      invited.id,
      {
        accepted: true,
        version: MERCHANT_AGREEMENT_VERSION,
        signatoryName: "Amina Bello",
        signatoryRole: "Owner",
      },
      { email: "owner@hmedix.example", ip: "197.210.0.10" },
      t.deps,
    );
    expect(signed.merchantAgreement?.acceptedCurrent).toBe(true);
    expect(hasAcceptedCurrentMerchantAgreement(t.repo.stores[0]!)).toBe(true);

    // Activation now succeeds
    const { activated } = await activateStore(invited.id, {}, "root@gumdrup.com", t.deps);
    expect(activated).toBe(true);
  });
});
