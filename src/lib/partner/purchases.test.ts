import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { createInMemoryAuditLogStore } from "@/lib/audit/log";
import type {
  BasketDocument,
  OrderDocument,
  OrderLine,
  PackageDocument,
  PartnerStoreDocument,
  PersonalShopperOrderDocument,
  StoreProductDocument,
  StoreProductStatusDocument,
  WishlistDocument,
} from "@/lib/db/collections";
import type { CannotSourceEmailPayload, StorePurchasesDigestPayload } from "@/lib/notifications/channel";
import { buildBasket } from "@/lib/lists/test-fixtures";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import {
  getFulfilmentStatusesForProducts,
  getStorePurchaseOrders,
  getStorePurchases,
  mondayOf,
  sendStorePurchaseDigests,
  setPurchaseOnHand,
  setPurchaseProductStatus,
  weekBucketOf,
  type PurchasesRepository,
} from "./purchases";

// Wednesday 2 December 2026, 10:00 Lagos.
const NOW = new Date("2026-12-02T09:00:00Z");

function product(storeId: string, name: string, priceKobo = 500_000): StoreProductDocument {
  return {
    _id: new ObjectId(),
    storeId,
    categoryId: "skincare",
    name,
    description: "",
    brandName: null,
    photoUrl: "",
    priceKobo,
    approvalStatus: "approved",
    active: true,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function world() {
  const store = buildActiveStore({ name: "Glow Beauty" });
  const other = buildActiveStore({ name: "Other Store" });
  const storeId = store._id!.toHexString();
  const otherId = other._id!.toHexString();
  const retinol = product(storeId, "Retinol serum");
  const cleanser = product(storeId, "Cleanser", 300_000);
  const toner = product(storeId, "Toner", 200_000);
  const elsewhere = product(otherId, "Shampoo");
  const db = {
    stores: [store, other] as PartnerStoreDocument[],
    orders: [] as OrderDocument[],
    packages: [] as PackageDocument[],
    baskets: [] as BasketDocument[],
    wishlists: [] as WishlistDocument[],
    profiles: [] as Array<{ userId: string; name: string }>,
    passes: [] as Array<{ userId: string; code: string }>,
    redemptions: [] as Array<{ ownerUserId: string; storeId: string; completedAt: Date }>,
    psOrders: [] as PersonalShopperOrderDocument[],
    products: [retinol, cleanser, toner, elsewhere],
    statuses: [] as StoreProductStatusDocument[],
    emails: new Map<string, string>(),
  };
  const repo: PurchasesRepository = {
    async findStore(id) {
      return db.stores.find((s) => s._id!.toHexString() === id) ?? null;
    },
    async listPaidGiftOrders(id) {
      return db.orders.filter((o) => o.storeId === id && o.status === "paid" && o.kind === "gift");
    },
    async listPackages(ids) {
      return db.packages.filter((p) => ids.includes(p._id!.toHexString()));
    },
    async listBasketsForStore(id) {
      return db.baskets.filter((b) => b.storeId === id);
    },
    async listWishlists(userIds) {
      return db.wishlists.filter((w) => userIds.includes(w.userId));
    },
    async listProfiles(userIds) {
      return db.profiles.filter((p) => userIds.includes(p.userId));
    },
    async listCarePasses(userIds) {
      return db.passes.filter((p) => userIds.includes(p.userId));
    },
    async listCompletedRedemptions(id, userIds) {
      return db.redemptions.filter((r) => r.storeId === id && userIds.includes(r.ownerUserId));
    },
    async listPersonalShopperOrders(id, packageIds) {
      return db.psOrders.filter((o) => o.storeId === id && packageIds.includes(o.packageId));
    },
    async listStoreProducts(id) {
      return db.products.filter((p) => p.storeId === id);
    },
    async listStatuses(id) {
      return db.statuses.filter((s) => s.storeId === id);
    },
    async upsertStatus(id, productId, patch) {
      let doc = db.statuses.find((s) => s.storeId === id && s.productId === productId);
      if (!doc) {
        doc = { storeId: id, productId, fulfilmentStatus: "unmarked", updatedAt: NOW, updatedBy: "", cannotSourceNotifiedRecipientIds: [] };
        db.statuses.push(doc);
      }
      Object.assign(doc, patch);
      return doc;
    },
    async claimCannotSourceNotice(id, productId, recipientId) {
      const doc = db.statuses.find((s) => s.storeId === id && s.productId === productId)!;
      if (doc.cannotSourceNotifiedRecipientIds?.includes(recipientId)) return false;
      doc.cannotSourceNotifiedRecipientIds = [...(doc.cannotSourceNotifiedRecipientIds ?? []), recipientId];
      return true;
    },
    async findUserEmails(userIds) {
      return new Map([...db.emails].filter(([id]) => userIds.includes(id)));
    },
    async claimDigest(id, date) {
      const s = db.stores.find((x) => x._id!.toHexString() === id)!;
      if (s.purchasesDigestSentOn === date) return false;
      s.purchasesDigestSentOn = date;
      return true;
    },
    async listActiveStores() {
      return db.stores.filter((s) => s.status === "active");
    },
    async listStatusesForProducts(ids) {
      return db.statuses.filter((s) => ids.includes(s.productId));
    },
  };
  const audit = createInMemoryAuditLogStore();
  const cannotSource: CannotSourceEmailPayload[] = [];
  const digests: StorePurchasesDigestPayload[] = [];
  const deps = {
    repo,
    audit,
    now: () => NOW,
    appOrigin: "https://gumdrup.test",
    storeAppOrigin: "https://store.gumdrup.test",
    notifications: {
      sendCannotSourceEmail: async (p: CannotSourceEmailPayload) => void cannotSource.push(p),
      sendStorePurchasesDigest: async (p: StorePurchasesDigestPayload) => void digests.push(p),
    },
  };

  /** A woman with one basket at `forStoreId` whose restock day is `restockDay`. */
  function woman(name: string, restockDay: string, items: Array<{ p: StoreProductDocument; qty?: number }>, forStoreId = storeId) {
    const userId = new ObjectId().toHexString();
    const basket = buildBasket({ recipientId: userId, storeId: forStoreId, storeName: "Glow Beauty" });
    const pkg: PackageDocument = {
      _id: new ObjectId(),
      userId,
      cycleStartDate: restockDay,
      shipDate: restockDay,
      giftingCutoffDate: restockDay,
      city: "Abuja",
      citySlug: "abuja",
      zone: "",
      status: "open",
      totalValueKobo: 0,
      createdAt: NOW,
      updatedAt: NOW,
    };
    db.baskets.push(basket);
    db.packages.push(pkg);
    db.profiles.push({ userId, name: `${name} Surname` });
    db.passes.push({ userId, code: `GD${name.slice(0, 4).toUpperCase()}` });
    db.emails.set(userId, `${name.toLowerCase()}@x.example`);
    db.wishlists.push({
      userId,
      updatedAt: NOW,
      items: items.map(({ p, qty }, i) => ({
        basketId: basket._id!.toHexString(),
        productId: p._id!.toHexString(),
        quantity: qty ?? 1,
        addedAt: new Date(NOW.getTime() - (100 - i) * 1000),
      })),
    });
    return { userId, basket, pkg };
  }

  function pay(
    w: ReturnType<typeof woman>,
    lines: Array<{ p: StoreProductDocument; qty?: number; status?: OrderLine["status"] }>,
    opts: { status?: OrderDocument["status"]; paidAt?: Date; forStoreId?: string } = {},
  ): OrderDocument {
    const order = {
      _id: new ObjectId(),
      reference: `ref_${db.orders.length}`,
      kind: "gift",
      packageId: w.pkg._id!.toHexString(),
      basketId: w.basket._id!.toHexString(),
      basketName: w.basket.name,
      ownerUserId: w.userId,
      storeId: opts.forStoreId ?? storeId,
      storeName: "Glow Beauty",
      payerType: "giver",
      status: opts.status ?? "paid",
      holdToken: "t",
      giver: { displayName: "Secret Giver", anonymous: false, note: null, email: "giver@x.example" },
      lines: lines.map(({ p, qty, status }) => ({
        productId: p._id!.toHexString(),
        quantity: qty ?? 1,
        name: p.name,
        priceKobo: p.priceKobo * (qty ?? 1),
        status: status ?? "gifted",
        packageId: w.pkg._id!.toHexString(),
      })),
      paidAt: opts.status === "pending" || opts.status === "needs_review" ? null : (opts.paidAt ?? new Date(NOW.getTime() - 3600_000)),
      createdAt: NOW,
    } as unknown as OrderDocument;
    db.orders.push(order);
    return order;
  }

  return { db, deps, audit, cannotSource, digests, storeId, otherId, retinol, cleanser, toner, elsewhere, woman, pay };
}

const pid = (p: StoreProductDocument) => p._id!.toHexString();

describe("purchase weeks (Monday to Sunday, Lagos)", () => {
  it("buckets dates into this week, next week, and week 3 and later", () => {
    expect(mondayOf("2026-12-02")).toBe("2026-11-30");
    expect(mondayOf("2026-12-06")).toBe("2026-11-30"); // Sunday
    expect(weekBucketOf("2026-11-20", "2026-12-02")).toBe("this_week"); // past still due
    expect(weekBucketOf("2026-12-06", "2026-12-02")).toBe("this_week");
    expect(weekBucketOf("2026-12-07", "2026-12-02")).toBe("next_week");
    expect(weekBucketOf("2026-12-13", "2026-12-02")).toBe("next_week");
    expect(weekBucketOf("2026-12-14", "2026-12-02")).toBe("later");
  });
});

describe("store Purchases tab", () => {
  it("groups 300 paid units of one product into one row", async () => {
    const t = world();
    for (let i = 0; i < 100; i += 1) {
      const w = t.woman(`W${i}`, "2026-12-10", [{ p: t.retinol, qty: 3 }]);
      t.pay(w, [{ p: t.retinol, qty: 3 }]);
    }
    const view = await getStorePurchases(t.storeId, t.deps);
    expect(view.products).toHaveLength(1);
    expect(view.products[0]).toMatchObject({ productId: pid(t.retinol), totalQuantity: 300, womenCount: 100 });
  });

  it("shows totals, women, earliest/latest dates sorted by earliest, and weekly buckets that add up", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-04", [{ p: t.retinol }, { p: t.cleanser }]);
    const bisi = t.woman("Bisi", "2026-12-09", [{ p: t.retinol, qty: 2 }]);
    const chi = t.woman("Chi", "2026-12-20", [{ p: t.cleanser }]);
    const dayo = t.woman("Dayo", "2026-11-25", [{ p: t.cleanser }]);
    t.pay(ada, [{ p: t.retinol }, { p: t.cleanser }]);
    t.pay(bisi, [{ p: t.retinol, qty: 2 }]);
    t.pay(chi, [{ p: t.cleanser }]);
    t.pay(dayo, [{ p: t.cleanser }]);

    const view = await getStorePurchases(t.storeId, t.deps);
    expect(view.products.map((p) => p.productId)).toEqual([pid(t.cleanser), pid(t.retinol)]);
    const cleanser = view.products[0]!;
    expect(cleanser).toMatchObject({
      totalQuantity: 3,
      womenCount: 3,
      earliestExpectedDate: "2026-11-25",
      latestExpectedDate: "2026-12-20",
      hasPast: true,
      weeks: { this_week: 2, next_week: 0, later: 1 },
    });
    const retinol = view.products[1]!;
    expect(retinol.weeks).toEqual({ this_week: 1, next_week: 2, later: 0 });
    for (const row of view.products) {
      expect(row.weeks.this_week + row.weeks.next_week + row.weeks.later).toBe(row.totalQuantity);
    }
  });

  it("shows a paid gift only once the split payment is verified", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol }]);
    t.pay(ada, [{ p: t.retinol }], { status: "pending" });
    t.pay(ada, [{ p: t.retinol }], { status: "needs_review" });
    expect((await getStorePurchases(t.storeId, t.deps)).products).toEqual([]);
    t.pay(ada, [{ p: t.retinol }]);
    expect((await getStorePurchases(t.storeId, t.deps)).products[0]!.totalQuantity).toBe(1);
  });

  it("drill-down shows first name, Care Pass code, quantity and expected date, never giver names", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol, qty: 2 }]);
    t.pay(ada, [{ p: t.retinol, qty: 2 }]);
    const orders = await getStorePurchaseOrders(t.storeId, pid(t.retinol), t.deps);
    expect(orders).toEqual([
      {
        firstName: "Ada",
        carePassCode: "GDADA",
        quantity: 2,
        expectedDate: "2026-12-10",
        past: false,
        indicative: false,
        redeemMode: "both",
      },
    ]);
    const json = JSON.stringify([orders, await getStorePurchases(t.storeId, t.deps)]);
    expect(json).not.toContain("Secret Giver");
    expect(json).not.toContain("giver@x.example");
    expect(json).not.toContain("Surname");
  });

  it("a store sees only purchases for its own baskets", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.elsewhere }], t.otherId);
    t.pay(ada, [{ p: t.elsewhere }], { forStoreId: t.otherId });
    expect((await getStorePurchases(t.storeId, t.deps)).products).toEqual([]);
    expect((await getStorePurchases(t.otherId, t.deps)).products).toHaveLength(1);
  });

  it("drops an item once she redeems at the store, or swaps it out of her basket", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol }]);
    const bisi = t.woman("Bisi", "2026-12-10", [{ p: t.retinol }, { p: t.cleanser }]);
    t.pay(ada, [{ p: t.retinol }]);
    t.pay(bisi, [{ p: t.retinol }, { p: t.cleanser }]);
    expect((await getStorePurchases(t.storeId, t.deps)).products.find((p) => p.productId === pid(t.retinol))!.totalQuantity).toBe(2);

    // Ada redeems in store (before or after her date: the date never matters).
    t.db.redemptions.push({ ownerUserId: ada.userId, storeId: t.storeId, completedAt: NOW });
    // Bisi swaps the retinol for something else.
    const wl = t.db.wishlists.find((w) => w.userId === bisi.userId)!;
    wl.items = wl.items.filter((i) => i.productId !== pid(t.retinol));

    const view = await getStorePurchases(t.storeId, t.deps);
    expect(view.products.map((p) => p.productId)).toEqual([pid(t.cleanser)]);
  });

  it("a delivery date replaces the restock day once she has sent the delivery", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-20", [{ p: t.retinol }]);
    t.pay(ada, [{ p: t.retinol }]);
    t.db.psOrders.push({
      storeId: t.storeId,
      packageId: ada.pkg._id!.toHexString(),
      basketId: ada.basket._id!.toHexString(),
      status: "open",
      dispatchedAt: new Date("2026-12-03T10:00:00Z"),
    } as unknown as PersonalShopperOrderDocument);
    const [row] = await getStorePurchaseOrders(t.storeId, pid(t.retinol), t.deps);
    expect(row!.expectedDate).toBe("2026-12-03");
  });

  it("spreads plain credit over her basket in order, marked indicative", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol }, { p: t.cleanser }, { p: t.toner }]);
    // ₦5,000 retinol gifted; ₦5,000 of plain credit covers the cleanser (₦3,000) and toner (₦2,000).
    t.pay(ada, [{ p: t.retinol }, { p: { ...t.retinol, priceKobo: 500_000 }, status: "credited" }]);
    const view = await getStorePurchases(t.storeId, t.deps);
    expect(view.products.map((p) => [p.productName, p.totalQuantity])).toEqual(
      expect.arrayContaining([["Retinol serum", 1], ["Cleanser", 1], ["Toner", 1]]),
    );
    const [cleanserRow] = await getStorePurchaseOrders(t.storeId, pid(t.cleanser), t.deps);
    expect(cleanserRow!.indicative).toBe(true);
  });

  it("still to order = paid units due in the next 14 days minus on hand, never negative, unset shows nothing", async () => {
    const t = world();
    for (const [name, date, qty] of [["A", "2026-12-05", 3], ["B", "2026-12-15", 4], ["C", "2026-12-16", 5]] as const) {
      const w = t.woman(name, date, [{ p: t.retinol, qty }]);
      t.pay(w, [{ p: t.retinol, qty }]);
    }
    let row = (await getStorePurchases(t.storeId, t.deps)).products[0]!;
    expect(row.stillToOrder).toBeNull();

    await setPurchaseOnHand(t.storeId, pid(t.retinol), 2, "staff@store.example", t.deps);
    row = (await getStorePurchases(t.storeId, t.deps)).products[0]!;
    // Due by 2026-12-15 (today + 13): 3 + 4 = 7, minus 2 on hand.
    expect(row.stillToOrder).toBe(5);

    await setPurchaseOnHand(t.storeId, pid(t.retinol), 50, "staff@store.example", t.deps);
    expect((await getStorePurchases(t.storeId, t.deps)).products[0]!.stillToOrder).toBe(0);
    // On hand is advisory: the quantities themselves do not change.
    expect((await getStorePurchases(t.storeId, t.deps)).products[0]!.totalQuantity).toBe(12);
  });

  it("logs status changes and emails each affected woman once on cannot_source", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol }]);
    const bisi = t.woman("Bisi", "2026-12-12", [{ p: t.retinol }]);
    t.pay(ada, [{ p: t.retinol }]);
    t.pay(bisi, [{ p: t.retinol }]);

    await setPurchaseProductStatus(t.storeId, pid(t.retinol), "sourcing", "Staff@Store.example", t.deps);
    await setPurchaseProductStatus(t.storeId, pid(t.retinol), "ready", "staff@store.example", t.deps);
    expect(t.cannotSource).toHaveLength(0);

    const first = await setPurchaseProductStatus(t.storeId, pid(t.retinol), "cannot_source", "staff@store.example", t.deps);
    expect(first.notified).toBe(2);
    expect(t.cannotSource.map((e) => e.recipientEmail).sort()).toEqual(["ada@x.example", "bisi@x.example"]);
    expect(t.cannotSource[0]).toMatchObject({ productName: "Retinol serum", storeName: "Glow Beauty" });

    await setPurchaseProductStatus(t.storeId, pid(t.retinol), "sourcing", "staff@store.example", t.deps);
    await setPurchaseProductStatus(t.storeId, pid(t.retinol), "cannot_source", "staff@store.example", t.deps);
    expect(t.cannotSource).toHaveLength(2);

    const logs = t.audit.entries.filter((e) => e.action === "store_product.status_changed");
    expect(logs).toHaveLength(5);
    expect(logs[0]).toMatchObject({ actorEmail: "staff@store.example", entityType: "store_product" });
    const view = await getStorePurchases(t.storeId, t.deps);
    expect(view.products[0]!.status).toBe("cannot_source");
    // She sees it on her basket page.
    expect(await getFulfilmentStatusesForProducts([pid(t.retinol), pid(t.cleanser)], t.deps)).toEqual({
      [pid(t.retinol)]: "cannot_source",
    });
  });

  it("refuses a status for a product from another store's catalogue", async () => {
    const t = world();
    await expect(
      setPurchaseProductStatus(t.storeId, pid(t.elsewhere), "ready", "staff@store.example", t.deps),
    ).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
  });

  it("counts baskets by how they can be redeemed", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol }]);
    t.woman("Bisi", "2026-12-10", [{ p: t.retinol }]);
    ada.basket.allowShopper = false;
    const view = await getStorePurchases(t.storeId, t.deps);
    expect(view.baskets).toEqual({ both: 1, in_store_only: 1, delivery_only: 0 });
  });

  it("sends one digest a day per store, and none to a store with nothing open", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol }]);
    t.pay(ada, [{ p: t.retinol }]);
    expect(await sendStorePurchaseDigests(t.deps)).toEqual({ sent: 1 });
    expect(await sendStorePurchaseDigests(t.deps)).toEqual({ sent: 0 });
    expect(t.digests).toHaveLength(1);
    expect(t.digests[0]).toMatchObject({
      recipientEmail: "manager@store.example",
      newPurchases: [{ productName: "Retinol serum", quantity: 1 }],
      nearest: [{ productName: "Retinol serum", quantity: 1, expectedDate: "2026-12-10", past: false }],
      purchasesUrl: "https://store.gumdrup.test/purchases",
    });
    expect(JSON.stringify(t.digests)).not.toContain("Secret Giver");

  });
});

describe("Purchases drill-down paging", () => {
  it("pages 25 at a time and searches by first name or Care Pass code", async () => {
    const { pageStorePurchaseOrders } = await import("./purchases");
    const t = world();
    for (let i = 0; i < 30; i += 1) {
      const w = t.woman(`W${String(i).padStart(2, "0")}`, "2026-12-10", [{ p: t.retinol }]);
      t.pay(w, [{ p: t.retinol }]);
    }
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol }]);
    t.pay(ada, [{ p: t.retinol }]);

    const first = await pageStorePurchaseOrders(t.storeId, pid(t.retinol), {}, t.deps);
    expect(first).toMatchObject({ total: 31, nextOffset: 25 });
    expect(first.orders).toHaveLength(25);
    const second = await pageStorePurchaseOrders(t.storeId, pid(t.retinol), { offset: 25 }, t.deps);
    expect(second).toMatchObject({ total: 31, nextOffset: null });
    expect(second.orders).toHaveLength(6);

    expect((await pageStorePurchaseOrders(t.storeId, pid(t.retinol), { q: "ada" }, t.deps)).orders.map((o) => o.firstName)).toEqual(["Ada"]);
    expect((await pageStorePurchaseOrders(t.storeId, pid(t.retinol), { q: "gdada" }, t.deps)).total).toBe(1);
  });
});

describe("what customers see", () => {
  it("only Can't source reaches customers' baskets; Ready and Sourcing stay internal", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-10", [{ p: t.retinol }, { p: t.cleanser }, { p: t.toner }]);
    t.pay(ada, [{ p: t.retinol }, { p: t.cleanser }, { p: t.toner }]);
    await setPurchaseProductStatus(t.storeId, pid(t.retinol), "ready", "staff@store.example", t.deps);
    await setPurchaseProductStatus(t.storeId, pid(t.cleanser), "sourcing", "staff@store.example", t.deps);
    await setPurchaseProductStatus(t.storeId, pid(t.toner), "cannot_source", "staff@store.example", t.deps);
    expect(await getFulfilmentStatusesForProducts([pid(t.retinol), pid(t.cleanser), pid(t.toner)], t.deps)).toEqual({
      [pid(t.toner)]: "cannot_source",
    });
    // The store still sees all three.
    const view = await getStorePurchases(t.storeId, t.deps);
    expect(view.products.map((p) => p.status).sort()).toEqual(["cannot_source", "ready", "sourcing"]);
  });
});

describe("daily digest is never empty", () => {
  it("skips a store with nothing new since yesterday and nothing due within 7 days", async () => {
    const t = world();
    const ada = t.woman("Ada", "2027-01-20", [{ p: t.retinol }]);
    // Paid three days ago, expected next month: already known, nothing to act on today.
    t.pay(ada, [{ p: t.retinol }], { paidAt: new Date(NOW.getTime() - 3 * 24 * 3600_000) });
    expect(await sendStorePurchaseDigests(t.deps)).toEqual({ sent: 0 });
    expect(t.digests).toHaveLength(0);
  });

  it("still sends when an older order is expected within the week", async () => {
    const t = world();
    const ada = t.woman("Ada", "2026-12-06", [{ p: t.retinol }]);
    t.pay(ada, [{ p: t.retinol }], { paidAt: new Date(NOW.getTime() - 3 * 24 * 3600_000) });
    expect(await sendStorePurchaseDigests(t.deps)).toEqual({ sent: 1 });
    expect(t.digests[0]!.newPurchases).toEqual([]);
    expect(t.digests[0]!.nearest[0]).toMatchObject({ expectedDate: "2026-12-06" });
  });
});
