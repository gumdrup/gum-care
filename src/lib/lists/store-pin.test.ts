import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { PackageDocument, PartnerStoreDocument, WishlistDocument } from "@/lib/db/collections";
import type { StoreProductDto } from "@/lib/stores/products";
import { buildActiveStore } from "@/lib/stores/test-fixtures";
import { selectListStore, type ListStoreRepository } from "./store-pin";

function product(storeId: string, name: string, brandName: string | null = null): StoreProductDto {
  return {
    id: new ObjectId().toHexString(),
    storeId,
    storeName: "",
    categoryId: "cat",
    categoryName: "Care",
    name,
    description: "",
    brandName,
    photoUrl: "",
    priceKobo: 100_000,
    approvalStatus: "approved",
    rejectionReason: null,
    active: true,
    createdAt: "",
    updatedAt: "",
  };
}

function setup() {
  const now = new Date("2026-11-10T10:00:00Z");
  const a = buildActiveStore({ name: "Store A" });
  const b = buildActiveStore({ name: "Store B" });
  const pending = buildActiveStore({ name: "Pending", subaccountStatus: "pending" });
  const failed = buildActiveStore({ name: "Failed", subaccountStatus: "failed" });
  const stores: PartnerStoreDocument[] = [a, b, pending, failed];
  const aId = a._id!.toHexString();
  const bId = b._id!.toHexString();

  const padsA = product(aId, "Pads", "Always");
  const teaA = product(aId, "Ginger tea");
  const padsB = product(bId, "Pads", "Always");
  const products = [padsA, teaA, padsB];

  let wishlist: WishlistDocument = {
    userId: "u1",
    storeId: aId,
    storeName: "Store A",
    items: [
      { productId: padsA.id, storeId: aId, addedAt: now },
      { productId: teaA.id, storeId: aId, addedAt: now },
    ],
    updatedAt: now,
  };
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
    storeId: aId,
    storeLockedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const repo: ListStoreRepository = {
    async findWishlist() {
      return wishlist;
    },
    async saveWishlistStore({ storeId, storeName, items }) {
      wishlist = { ...wishlist, storeId, storeName, items };
    },
    async findCurrentPackage() {
      return pkg;
    },
    async setPackageStoreIfUnlocked(_id, storeId) {
      if (pkg.storeLockedAt) return false;
      pkg.storeId = storeId;
      return true;
    },
    async findStore(id) {
      return stores.find((s) => s._id!.toHexString() === id) ?? null;
    },
    async listStoreProducts(storeId) {
      return products.filter((p) => p.storeId === storeId);
    },
  };
  return { repo, pkg, aId, bId, pending, failed, padsB, wishlist: () => wishlist, now: () => now };
}

describe("pinning her list to one store", () => {
  it("changes store before the first paid gift, warning first and dropping items the new store does not stock", async () => {
    const t = setup();
    const warn = await selectListStore("u1", { storeId: t.bId }, { repo: t.repo, now: t.now });
    expect(warn).toEqual({ status: "confirm_drop", storeId: t.bId, storeName: "Store B", droppedNames: ["Ginger tea"] });
    expect(t.wishlist().storeId).toBe(t.aId);

    const saved = await selectListStore("u1", { storeId: t.bId, confirmDropUnstocked: true }, { repo: t.repo, now: t.now });
    expect(saved).toMatchObject({ status: "saved", keptCount: 1, droppedNames: ["Ginger tea"] });
    expect(t.wishlist().storeId).toBe(t.bId);
    expect(t.wishlist().items.map((i) => i.productId)).toEqual([t.padsB.id]);
    expect(t.pkg.storeId).toBe(t.bId);
  });

  it("rejects a store change once the cycle has a paid gift", async () => {
    const t = setup();
    t.pkg.storeLockedAt = new Date();
    await expect(
      selectListStore("u1", { storeId: t.bId, confirmDropUnstocked: true }, { repo: t.repo, now: t.now }),
    ).rejects.toMatchObject({ status: 409, code: "STORE_LOCKED" });
    expect(t.wishlist().storeId).toBe(t.aId);
  });

  it("a store with a pending or failed subaccount cannot be selected", async () => {
    const t = setup();
    for (const store of [t.pending, t.failed]) {
      await expect(
        selectListStore("u1", { storeId: store._id!.toHexString() }, { repo: t.repo, now: t.now }),
      ).rejects.toMatchObject({ code: "STORE_NOT_SELECTABLE" });
    }
  });
});
