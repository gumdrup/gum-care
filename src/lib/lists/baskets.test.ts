import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { BasketDocument, PackageDocument, PartnerStoreDocument, WishlistDocument } from "@/lib/db/collections";
import { createInMemoryAuditLogStore } from "@/lib/audit/log";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { StoreProductDto } from "@/lib/stores/products";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import {
  createBasket,
  deleteBasket,
  moveBasket,
  setBasketShopper,
  setBasketStore,
  updateBasket,
  type BasketRepository,
} from "./baskets";

function product(storeId: string, name: string): StoreProductDto {
  return {
    id: new ObjectId().toHexString(),
    storeId,
    storeName: "",
    categoryId: "cat",
    categoryName: "Care",
    name,
    description: "",
    brandName: null,
    photoUrl: "",
    priceKobo: 100_000,
    inStock: true,
    sku: null,
    photoFlagged: false,
    approvalStatus: "approved",
    rejectionReason: null,
    active: true,
    createdAt: "",
    updatedAt: "",
  };
}

function setup(maxBasketsPerCycle = DEFAULT_SETTINGS.maxBasketsPerCycle) {
  const now = new Date("2026-11-10T10:00:00Z");
  const a = buildActiveStore({ name: "Store A" });
  const b = buildActiveStore({ name: "Store B" });
  const failed = buildActiveStore({ name: "Failed", subaccountStatus: "failed" });
  const deliveryOnly = buildActiveStore({ name: "Delivery Co", acceptsWalkIns: false });
  const stores: PartnerStoreDocument[] = [a, b, failed, deliveryOnly];
  const aId = a._id!.toHexString();
  const bId = b._id!.toHexString();
  const padsA = product(aId, "Pads");
  const teaA = product(aId, "Tea");
  const padsB = product(bId, "Pads");
  const products = [padsA, teaA, padsB];

  const baskets: BasketDocument[] = [];
  let wishlist: WishlistDocument = { userId: "u1", items: [], updatedAt: now };
  const pkg: PackageDocument = {
    _id: new ObjectId(),
    userId: "u1",
    cycleStartDate: "2026-11-29",
    shipDate: "2026-11-28",
    giftingCutoffDate: "2026-11-27",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Wuse",
    status: "open",
    totalValueKobo: 0,
    createdAt: now,
    updatedAt: now,
  };

  const repo: BasketRepository = {
    async listBaskets() {
      return [...baskets].sort((x, y) => x.priority - y.priority);
    },
    async insertBasket(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      baskets.push(inserted);
      return inserted;
    },
    async updateBasket(_r, id, patch) {
      const found = baskets.find((x) => x._id!.toHexString() === id);
      if (!found) return null;
      // Mirrors the unique (recipientId, storeId) index.
      if (patch.storeId && baskets.some((x) => x !== found && x.storeId === patch.storeId)) {
        throw Object.assign(new Error("dup"), { code: 11000 });
      }
      Object.assign(found, patch);
      return found;
    },
    async deleteBasket(_r, id) {
      const i = baskets.findIndex((x) => x._id!.toHexString() === id && !x.hasPaidGifts);
      if (i < 0) return false;
      baskets.splice(i, 1);
      return true;
    },
    async findWishlist() {
      return wishlist;
    },
    async saveWishlistItems(_u, items) {
      wishlist = { ...wishlist, items };
    },
    async findCurrentPackage() {
      return pkg;
    },
    async findStore(id) {
      return stores.find((s) => s._id!.toHexString() === id) ?? null;
    },
    async listStoreProducts(storeId) {
      return products.filter((p) => p.storeId === storeId);
    },
  };
  const settingsDeps = {
    store: {
      readAll: async () => Object.entries({ ...DEFAULT_SETTINGS, maxBasketsPerCycle }).map(([key, value]) => ({ key, value })),
      upsertMany: async () => {},
      insertAuditLogs: async () => {},
      listAuditLogs: async () => [],
    },
    useCache: false,
  };
  const audit = createInMemoryAuditLogStore();
  const deps = { repo, settingsDeps, now: () => now, audit };
  return {
    deps,
    audit,
    deliveryOnlyId: deliveryOnly._id!.toHexString(),
    baskets,
    pkg,
    aId,
    bId,
    failedId: failed._id!.toHexString(),
    padsA,
    teaA,
    padsB,
    wishlist: () => wishlist,
    setWishlist: (w: WishlistDocument) => {
      wishlist = w;
    },
  };
}

const idOf = (b: BasketDocument) => b._id!.toHexString();

describe("baskets", () => {
  it("creates up to the maximum number of baskets and no more", async () => {
    const t = setup(2);
    await createBasket("u1", { name: "Period care" }, t.deps);
    await createBasket("u1", { name: "Skincare" }, t.deps);
    await expect(createBasket("u1", { name: "Hair" }, t.deps)).rejects.toMatchObject({ code: "BASKET_LIMIT" });
    expect(t.baskets.map((b) => [b.name, b.slug, b.priority])).toEqual([
      ["Period care", "period_care", 1],
      ["Skincare", "skincare", 2],
    ]);
  });

  it("places a newly created basket at the top when position is top", async () => {
    const t = setup(4);
    await createBasket("u1", { name: "Period care" }, t.deps);
    await createBasket("u1", { name: "Skincare" }, t.deps);
    const top = await createBasket("u1", { name: "Haircare", position: "top" }, t.deps);
    const ordered = [...t.baskets].sort((a, b) => a.priority - b.priority);
    expect(top.priority).toBe(1);
    expect(ordered.map((b) => [b.name, b.priority])).toEqual([
      ["Haircare", 1],
      ["Period care", 2],
      ["Skincare", 3],
    ]);
  });

  it("each basket gets a different store; a store already used by another basket is rejected", async () => {
    const t = setup();
    const one = await createBasket("u1", { name: "Period care" }, t.deps);
    const two = await createBasket("u1", { name: "Skincare" }, t.deps);
    await setBasketStore("u1", { basketId: idOf(one), storeId: t.aId }, t.deps);
    await expect(setBasketStore("u1", { basketId: idOf(two), storeId: t.aId }, t.deps)).rejects.toMatchObject({
      code: "STORE_IN_OTHER_BASKET",
    });
    const saved = await setBasketStore("u1", { basketId: idOf(two), storeId: t.bId }, t.deps);
    expect(saved).toMatchObject({ status: "saved" });
    expect(t.baskets.map((b) => b.storeId)).toEqual([t.aId, t.bId]);
  });

  it("rejects unselectable stores", async () => {
    const t = setup();
    const one = await createBasket("u1", { name: "Period care" }, t.deps);
    await expect(setBasketStore("u1", { basketId: idOf(one), storeId: t.failedId }, t.deps)).rejects.toMatchObject({
      code: "STORE_NOT_SELECTABLE",
    });
  });

  it("changes a basket's store before its first paid gift (warning about unstocked items) and rejects it after", async () => {
    const t = setup();
    const one = await createBasket("u1", { name: "Period care" }, t.deps);
    const basketId = idOf(one);
    await setBasketStore("u1", { basketId, storeId: t.aId }, t.deps);
    t.setWishlist({
      userId: "u1",
      items: [
        { basketId, productId: t.padsA.id, addedAt: new Date() },
        { basketId, productId: t.teaA.id, addedAt: new Date() },
      ],
      updatedAt: new Date(),
    });

    const warn = await setBasketStore("u1", { basketId, storeId: t.bId }, t.deps);
    expect(warn).toEqual({ status: "confirm_drop", storeName: "Store B", droppedNames: ["Tea"] });
    const done = await setBasketStore("u1", { basketId, storeId: t.bId, confirmDropUnstocked: true }, t.deps);
    expect(done).toMatchObject({ status: "saved", keptCount: 1, droppedNames: ["Tea"] });
    expect(t.wishlist().items.map((i) => i.productId)).toEqual([t.padsB.id]);

    // First paid gift this cycle locks it.
    Object.assign(t.baskets[0]!, { storeLockedAt: new Date(), lockedCycleId: t.pkg._id!.toHexString() });
    await expect(
      setBasketStore("u1", { basketId, storeId: t.aId, confirmDropUnstocked: true }, t.deps),
    ).rejects.toMatchObject({ code: "STORE_LOCKED" });

    // A lock from an earlier cycle does not apply: the next cycle starts unlocked.
    t.baskets[0]!.lockedCycleId = "an-earlier-cycle";
    await expect(
      setBasketStore("u1", { basketId, storeId: t.aId, confirmDropUnstocked: true }, t.deps),
    ).resolves.toMatchObject({ status: "saved" });
  });

  it("reordering swaps neighbours and renumbers priorities, nothing else", async () => {
    const t = setup();
    const one = await createBasket("u1", { name: "Period care" }, t.deps);
    const two = await createBasket("u1", { name: "Skincare" }, t.deps);
    await setBasketStore("u1", { basketId: idOf(one), storeId: t.aId }, t.deps);
    const before = t.baskets.map((b) => ({ id: idOf(b), storeId: b.storeId, name: b.name }));
    const after = await moveBasket("u1", { basketId: idOf(two), direction: "up" }, t.deps);
    expect(after.map((b) => b.name)).toEqual(["Skincare", "Period care"]);
    expect(after.map((b) => b.priority)).toEqual([1, 2]);
    expect(t.baskets.map((b) => ({ id: idOf(b), storeId: b.storeId, name: b.name }))).toEqual(before);
    // Moving the first basket up is a no-op.
    expect((await moveBasket("u1", { basketId: idOf(two), direction: "up" }, t.deps)).map((b) => b.name)).toEqual([
      "Skincare",
      "Period care",
    ]);
  });

  it("a slug can be edited before the first paid gift and is rejected after", async () => {
    const t = setup();
    const one = await createBasket("u1", { name: "Period care" }, t.deps);
    await createBasket("u1", { name: "Skincare" }, t.deps);
    const renamed = await updateBasket("u1", { basketId: idOf(one), slug: "monthly" }, t.deps);
    expect(renamed.slug).toBe("monthly");
    await expect(updateBasket("u1", { basketId: idOf(one), slug: "skincare" }, t.deps)).rejects.toMatchObject({
      code: "SLUG_TAKEN",
    });
    await expect(updateBasket("u1", { basketId: idOf(one), slug: "admin" }, t.deps)).rejects.toMatchObject({
      code: "INVALID_SLUG",
    });
    t.baskets[0]!.slugLockedAt = new Date();
    await expect(updateBasket("u1", { basketId: idOf(one), slug: "other" }, t.deps)).rejects.toMatchObject({
      code: "SLUG_LOCKED",
    });
    // Renaming still works after the link is fixed.
    expect((await updateBasket("u1", { basketId: idOf(one), name: "Monthly care" }, t.deps)).name).toBe("Monthly care");
  });

  it("a basket with paid gifts cannot be deleted; an empty one can", async () => {
    const t = setup();
    const one = await createBasket("u1", { name: "Period care" }, t.deps);
    const two = await createBasket("u1", { name: "Skincare" }, t.deps);
    t.baskets[0]!.hasPaidGifts = true;
    await expect(deleteBasket("u1", idOf(one), t.deps)).rejects.toMatchObject({ code: "BASKET_HAS_GIFTS" });
    await deleteBasket("u1", idOf(two), t.deps);
    expect(t.baskets.map((b) => b.name)).toEqual(["Period care"]);
  });
});

describe("personal shopper switch", () => {
  it("defaults to on for a new basket", async () => {
    const t = setup();
    const basket = await createBasket("u1", { name: "Period care" }, t.deps);
    expect(basket.allowShopper).toBe(true);
  });

  it("never allows a delivery-only store with the shopper off: store first, then switch", async () => {
    const t = setup();
    const basket = await createBasket("u1", { name: "Period care" }, t.deps);
    await setBasketStore("u1", { basketId: idOf(basket), storeId: t.deliveryOnlyId }, t.deps);
    await expect(
      setBasketShopper("u1", { basketId: idOf(basket), allowShopper: false }, "her@x.example", t.deps),
    ).rejects.toMatchObject({ code: "SHOPPER_OFF_DELIVERY_ONLY" });
    expect(t.baskets[0]!.allowShopper).toBe(true);
  });

  it("never allows a delivery-only store with the shopper off: switch first, then store", async () => {
    const t = setup();
    const basket = await createBasket("u1", { name: "Period care" }, t.deps);
    await setBasketShopper("u1", { basketId: idOf(basket), allowShopper: false }, "her@x.example", t.deps);
    await expect(
      setBasketStore("u1", { basketId: idOf(basket), storeId: t.deliveryOnlyId }, t.deps),
    ).rejects.toMatchObject({ code: "SHOPPER_OFF_DELIVERY_ONLY" });
    expect(t.baskets[0]!.storeId).toBeNull();
    // A store that accepts walk-ins is fine with the shopper off.
    const ok = await setBasketStore("u1", { basketId: idOf(basket), storeId: t.aId }, t.deps);
    expect(ok.status).toBe("saved");
  });

  it("writes every switch change to the audit log with who changed it", async () => {
    const t = setup();
    const basket = await createBasket("u1", { name: "Period care" }, t.deps);
    await setBasketShopper("u1", { basketId: idOf(basket), allowShopper: false }, "Her@X.example", t.deps);
    await setBasketShopper("u1", { basketId: idOf(basket), allowShopper: true }, "her@x.example", t.deps);
    const entries = t.audit.entries.filter((e) => e.action === "basket.shopper_changed");
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ entityType: "basket", entityId: idOf(basket), actorEmail: "her@x.example" });
    expect(entries[0]!.details).toMatchObject({ from: true, to: false });
  });
});
