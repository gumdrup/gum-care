import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type BasketDocument,
  type GiftItemDocument,
  type PackageDocument,
  type WishlistDocument,
} from "@/lib/db/collections";

/**
 * Per-basket closing within one cycle.
 *
 * A basket closes when she uses it this cycle: she sends its Personal Shopper order to
 * the store, or she shops at its store with this cycle's gifts. A closed basket takes no
 * more gifts. It stays closed until every one of her baskets is closed; then the whole
 * cycle locks, and gifting rolls on to her next cycle with every basket open again.
 * With a single basket, closing it locks the cycle straight away.
 */

export interface BasketClosureStore {
  findPackageById(packageId: string): Promise<PackageDocument | null>;
  /** Her earliest package that still takes gifts and whose gifting cutoff is today or later. */
  findCurrentCollectingPackage(userId: string, today: string): Promise<PackageDocument | null>;
  listBaskets(userId: string): Promise<BasketDocument[]>;
  findWishlist(userId: string): Promise<WishlistDocument | null>;
  listGiftItems(packageId: string): Promise<GiftItemDocument[]>;
  /** Adds the basket to the package's closed list (idempotent). */
  addClosedBasket(packageId: string, basketId: string, now: Date): Promise<PackageDocument | null>;
  lockPackageIfCollecting(packageId: string, now: Date): Promise<void>;
}

/** Africa/Lagos calendar date (YYYY-MM-DD). */
function lagosToday(now: Date): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function isBasketClosed(pkg: Pick<PackageDocument, "closedBasketIds"> | null | undefined, basketId: string): boolean {
  return Boolean(pkg?.closedBasketIds?.includes(basketId));
}

/** Her baskets that count towards "all closed": open, pinned to a store, with at least one item. */
export function basketsInPlay(baskets: BasketDocument[], wishlist: WishlistDocument | null): BasketDocument[] {
  const withItems = new Set((wishlist?.items ?? []).map((i) => i.basketId));
  return baskets.filter((b) => b._id && b.status !== "closed" && b.storeId && withItems.has(b._id.toHexString()));
}

/**
 * Closes one basket for this package's cycle. Locks the whole cycle once every basket
 * in play is closed.
 */
export async function closeBasket(
  params: { packageId: string; basketId: string },
  store: BasketClosureStore,
  now: Date,
): Promise<{ closed: boolean; cycleLocked: boolean }> {
  const pkg = await store.addClosedBasket(params.packageId, params.basketId, now);
  if (!pkg) return { closed: false, cycleLocked: false };
  const [baskets, wishlist] = await Promise.all([store.listBaskets(pkg.userId), store.findWishlist(pkg.userId)]);
  const closedIds = new Set(pkg.closedBasketIds ?? []);
  const inPlay = basketsInPlay(baskets, wishlist);
  const allClosed = inPlay.every((b) => closedIds.has(b._id!.toHexString()));
  if (allClosed) await store.lockPackageIfCollecting(params.packageId, now);
  return { closed: true, cycleLocked: allClosed };
}

export interface EarlyBasketClosurePreview {
  basketId: string;
  basketName: string;
  giftedItemCount: number;
  listedItemCount: number;
  giftingCutoffDate: string;
}

/**
 * Preview whether a walk-in redemption at `storeId` right now would close an unfilled
 * collecting basket early (before all its items are funded and before gifting cutoff).
 * Returns null if the cycle isn't collecting, the basket has no gifts yet (rolled-over
 * credit only), or the basket is already full or closed.
 */
export async function previewEarlyBasketClosureForStoreRedemption(
  params: { userId: string; storeId: string },
  store: BasketClosureStore,
  now: Date,
): Promise<EarlyBasketClosurePreview | null> {
  const pkg = await store.findCurrentCollectingPackage(params.userId, lagosToday(now));
  if (!pkg?._id) return null;
  const packageId = pkg._id.toHexString();
  const [baskets, wishlist, items] = await Promise.all([
    store.listBaskets(params.userId),
    store.findWishlist(params.userId),
    store.listGiftItems(packageId),
  ]);
  const gifted = new Set(items.filter((i) => i.status === "gifted").map((i) => i.productId));
  for (const basket of basketsInPlay(baskets, wishlist)) {
    if (basket.storeId !== params.storeId) continue;
    const basketId = basket._id!.toHexString();
    if (isBasketClosed(pkg, basketId)) continue;
    const basketItems = (wishlist?.items ?? []).filter((i) => i.basketId === basketId);
    const giftedCount = basketItems.filter((i) => gifted.has(i.productId)).length;
    if (giftedCount > 0 && giftedCount < basketItems.length) {
      return {
        basketId,
        basketName: basket.name,
        giftedItemCount: giftedCount,
        listedItemCount: basketItems.length,
        giftingCutoffDate: pkg.giftingCutoffDate,
      };
    }
  }
  return null;
}

/**
 * After she shops in store: closes her basket at that store for the current cycle, but
 * only if this cycle's gifts for it have started (spending older rolled-over credit
 * alone doesn't close anything).
 */
export async function closeBasketAfterStoreRedemption(
  params: { userId: string; storeId: string },
  store: BasketClosureStore,
  now: Date,
): Promise<{ closedBasketIds: string[] }> {
  const pkg = await store.findCurrentCollectingPackage(params.userId, lagosToday(now));
  if (!pkg?._id) return { closedBasketIds: [] };
  const packageId = pkg._id.toHexString();
  const [baskets, wishlist, items] = await Promise.all([
    store.listBaskets(params.userId),
    store.findWishlist(params.userId),
    store.listGiftItems(packageId),
  ]);
  const gifted = new Set(items.filter((i) => i.status === "gifted").map((i) => i.productId));
  const closed: string[] = [];
  for (const basket of basketsInPlay(baskets, wishlist)) {
    if (basket.storeId !== params.storeId) continue;
    const basketId = basket._id!.toHexString();
    if (isBasketClosed(pkg, basketId)) continue;
    const hasGifts = (wishlist?.items ?? []).some((i) => i.basketId === basketId && gifted.has(i.productId));
    if (!hasGifts) continue;
    await closeBasket({ packageId, basketId }, store, now);
    closed.push(basketId);
  }
  return { closedBasketIds: closed };
}

const COLLECTING = { status: "open" as const, $or: [{ fulfilmentStatus: "collecting" as const }, { fulfilmentStatus: { $exists: false } }] };

export function createMongoBasketClosureStore(): BasketClosureStore {
  return {
    async findPackageById(packageId) {
      if (!ObjectId.isValid(packageId)) return null;
      return getCollections(await getDb()).packages.findOne({ _id: new ObjectId(packageId) });
    },
    async findCurrentCollectingPackage(userId, today) {
      return getCollections(await getDb()).packages.findOne(
        { userId, giftingCutoffDate: { $gte: today }, ...COLLECTING },
        { sort: { cycleStartDate: 1 } },
      );
    },
    async listBaskets(userId) {
      return getCollections(await getDb()).baskets.find({ recipientId: userId }).toArray();
    },
    async findWishlist(userId) {
      return getCollections(await getDb()).wishlists.findOne({ userId });
    },
    async listGiftItems(packageId) {
      return getCollections(await getDb()).giftItems.find({ packageId }).toArray();
    },
    async addClosedBasket(packageId, basketId, now) {
      if (!ObjectId.isValid(packageId)) return null;
      return getCollections(await getDb()).packages.findOneAndUpdate(
        { _id: new ObjectId(packageId) },
        { $addToSet: { closedBasketIds: basketId }, $set: { updatedAt: now } },
        { returnDocument: "after" },
      );
    },
    async lockPackageIfCollecting(packageId, now) {
      if (!ObjectId.isValid(packageId)) return;
      await getCollections(await getDb()).packages.updateOne(
        { _id: new ObjectId(packageId), ...COLLECTING },
        { $set: { fulfilmentStatus: "open", status: "locked", openedAt: now, updatedAt: now } },
      );
    },
  };
}

/** In-memory store over the same arrays the gifting test store uses. */
export function createMemoryBasketClosureStore(db: {
  packages: PackageDocument[];
  baskets: BasketDocument[];
  wishlists: Map<string, WishlistDocument>;
  giftItems: GiftItemDocument[];
}): BasketClosureStore {
  const byId = (id: string) => db.packages.find((p) => p._id?.toHexString() === id) ?? null;
  const collecting = (p: PackageDocument) =>
    p.status === "open" && (p.fulfilmentStatus === undefined || p.fulfilmentStatus === "collecting");
  return {
    async findPackageById(packageId) {
      return byId(packageId);
    },
    async findCurrentCollectingPackage(userId, today) {
      return (
        db.packages
          .filter((p) => p.userId === userId && p.giftingCutoffDate >= today && collecting(p))
          .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate))[0] ?? null
      );
    },
    async listBaskets(userId) {
      return db.baskets.filter((b) => b.recipientId === userId);
    },
    async findWishlist(userId) {
      return db.wishlists.get(userId) ?? null;
    },
    async listGiftItems(packageId) {
      return db.giftItems.filter((i) => i.packageId === packageId);
    },
    async addClosedBasket(packageId, basketId, now) {
      const p = byId(packageId);
      if (!p) return null;
      const ids = new Set(p.closedBasketIds ?? []);
      ids.add(basketId);
      Object.assign(p, { closedBasketIds: [...ids], updatedAt: now });
      return p;
    },
    async lockPackageIfCollecting(packageId, now) {
      const p = byId(packageId);
      if (p && collecting(p)) Object.assign(p, { fulfilmentStatus: "open", status: "locked", openedAt: now, updatedAt: now });
    },
  };
}
