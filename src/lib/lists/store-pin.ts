import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type PackageDocument,
  type PartnerStoreDocument,
  type WishlistDocument,
  type WishlistItemRecord,
} from "@/lib/db/collections";
import {
  listApprovedProductsForStores,
  type StoreProductDto,
} from "@/lib/stores/products";
import { formatStoreDisplayName, isStoreSelectable } from "@/lib/stores/service";

/**
 * Her list is pinned to one store. The store can change only while the cycle her gifts
 * currently go to has no paid gift yet (`storeLockedAt` empty). The next cycle starts unlocked.
 */

export class ListStoreError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ListStoreError";
    this.status = status;
    this.code = code;
  }
}

export interface ListStoreRepository {
  findWishlist(userId: string): Promise<WishlistDocument | null>;
  saveWishlistStore(params: {
    userId: string;
    storeId: string;
    storeName: string;
    items: WishlistItemRecord[];
    now: Date;
  }): Promise<void>;
  /** The cycle gifts currently go to: the earliest package whose gifting cutoff has not passed. */
  findCurrentPackage(userId: string, todayLagos: string): Promise<PackageDocument | null>;
  /** Sets the cycle's store only while `storeLockedAt` is empty. Returns false when locked. */
  setPackageStoreIfUnlocked(packageId: string, storeId: string, now: Date): Promise<boolean>;
  findStore(storeId: string): Promise<PartnerStoreDocument | null>;
  listStoreProducts(storeId: string): Promise<StoreProductDto[]>;
}

export function createMongoListStoreRepository(): ListStoreRepository {
  return {
    async findWishlist(userId) {
      const db = await getDb();
      return getCollections(db).wishlists.findOne({ userId });
    },
    async saveWishlistStore({ userId, storeId, storeName, items, now }) {
      const db = await getDb();
      await getCollections(db).wishlists.updateOne(
        { userId },
        { $set: { storeId, storeName, items, updatedAt: now }, $setOnInsert: { userId } },
        { upsert: true },
      );
    },
    async findCurrentPackage(userId, todayLagos) {
      const db = await getDb();
      return getCollections(db).packages.findOne(
        { userId, giftingCutoffDate: { $gte: todayLagos } },
        { sort: { cycleStartDate: 1 } },
      );
    },
    async setPackageStoreIfUnlocked(packageId, storeId, now) {
      if (!ObjectId.isValid(packageId)) return false;
      const db = await getDb();
      const result = await getCollections(db).packages.updateOne(
        {
          _id: new ObjectId(packageId),
          $or: [{ storeLockedAt: null }, { storeLockedAt: { $exists: false } }],
        },
        { $set: { storeId, updatedAt: now } },
      );
      return result.matchedCount > 0;
    },
    async findStore(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      const db = await getDb();
      return getCollections(db).partnerStores.findOne({ _id: new ObjectId(storeId) });
    },
    async listStoreProducts(storeId) {
      return listApprovedProductsForStores([storeId]);
    },
  };
}

export interface ListStoreDeps {
  repo?: ListStoreRepository;
  now?: () => Date;
}

function lagosDate(now: Date): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

function productKey(name: string, brandName: string | null | undefined): string {
  return `${name}|${brandName ?? ""}`.toLowerCase().replace(/[^a-z0-9|]+/g, " ").replace(/\s+/g, " ").trim();
}

export const selectListStoreSchema = z.object({
  storeId: z.string().trim().min(1, "Pick a store."),
  /** She saw the warning about items the new store does not stock and wants to go ahead. */
  confirmDropUnstocked: z.boolean().default(false),
});

export type SelectListStoreResult =
  | { status: "saved"; storeId: string; storeName: string; keptCount: number; droppedNames: string[] }
  | { status: "confirm_drop"; storeId: string; storeName: string; droppedNames: string[] };

/**
 * Picks (or changes) the store her list is pinned to.
 * - Store must be selectable (active + verified subaccount).
 * - Rejected once the current cycle has a paid gift (`storeLockedAt` set) and the store differs.
 * - Items the new store does not stock are dropped (matched by product name + brand);
 *   she is warned first and must confirm.
 */
export async function selectListStore(
  userId: string,
  rawInput: unknown,
  deps: ListStoreDeps = {},
): Promise<SelectListStoreResult> {
  const input = selectListStoreSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoListStoreRepository();
  const now = (deps.now ?? (() => new Date()))();

  const store = await repo.findStore(input.storeId);
  if (!store || !isStoreSelectable(store)) {
    throw new ListStoreError(400, "STORE_NOT_SELECTABLE", "That store is not taking Gumdrup lists right now.");
  }
  const storeName = formatStoreDisplayName(store.name, store.branchName);

  const [wishlist, pkg] = await Promise.all([
    repo.findWishlist(userId),
    repo.findCurrentPackage(userId, lagosDate(now)),
  ]);

  if (pkg?.storeLockedAt && pkg.storeId && pkg.storeId !== input.storeId) {
    throw new ListStoreError(
      409,
      "STORE_LOCKED",
      "Someone has already paid for a gift this cycle, so your store is locked until your next cycle.",
    );
  }

  const currentItems = wishlist?.items ?? [];
  let kept: WishlistItemRecord[] = currentItems;
  let droppedNames: string[] = [];

  if ((wishlist?.storeId ?? null) !== input.storeId && currentItems.length > 0) {
    const [newProducts, oldProducts] = await Promise.all([
      repo.listStoreProducts(input.storeId),
      wishlist?.storeId ? repo.listStoreProducts(wishlist.storeId) : Promise.resolve([] as StoreProductDto[]),
    ]);
    const oldById = new Map(oldProducts.map((p) => [p.id, p]));
    const newByKey = new Map(newProducts.map((p) => [productKey(p.name, p.brandName), p]));
    kept = [];
    droppedNames = [];
    for (const item of currentItems) {
      const old = oldById.get(item.productId);
      const match = old ? newByKey.get(productKey(old.name, old.brandName)) : undefined;
      if (match) {
        kept.push({
          ...item,
          productId: match.id,
          storeId: input.storeId,
          storeName,
          brandName: match.brandName,
        });
      } else {
        droppedNames.push(old?.name ?? "An item");
      }
    }
    if (droppedNames.length > 0 && !input.confirmDropUnstocked) {
      return { status: "confirm_drop", storeId: input.storeId, storeName, droppedNames };
    }
  }

  await repo.saveWishlistStore({ userId, storeId: input.storeId, storeName, items: kept, now });
  if (pkg?._id) {
    await repo.setPackageStoreIfUnlocked(pkg._id.toHexString(), input.storeId, now);
  }
  return { status: "saved", storeId: input.storeId, storeName, keptCount: kept.length, droppedNames };
}
