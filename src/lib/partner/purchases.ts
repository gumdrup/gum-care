import { ObjectId } from "mongodb";
import { z } from "zod";
import { createMongoAuditLogStore, writeAuditLog, type AuditLogStore } from "@/lib/audit/log";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type BasketDocument,
  type OrderDocument,
  type PackageDocument,
  type PartnerStoreDocument,
  type PersonalShopperOrderDocument,
  type StoreFulfilmentStatus,
  type StoreProductDocument,
  type StoreProductStatusDocument,
  type WishlistDocument,
} from "@/lib/db/collections";
import { getStoreAppUrl } from "@/lib/env";
import { basketRedeemMode, type BasketRedeemMode } from "@/lib/lists/baskets";
import type { NotificationChannel } from "@/lib/notifications/channel";
import { clampPageSize } from "@/lib/pagination";
import { formatStoreDisplayName } from "@/lib/stores/service";

/**
 * The store's Purchases tab: what has been paid for at this store and when she is
 * expected, so the store can set items aside or source them in time.
 *
 * Advisory only. Credit is a naira ledger and redemption is amount-based: nothing here
 * is stored as a purchase, and nothing in credit, redemption or payments reads it.
 * Purchases are computed on every read from paid gift lines:
 * - Only gift orders with status `paid` count. `paid` is set only once the provider
 *   confirmed the amount AND the store split (the split safety guard sends anything
 *   else to `needs_review`), so an unverified payment never shows here.
 * - A line drops out once she redeems at this store after it was paid (any completed
 *   Care Pass redemption, counter or delivery), or once she swaps the item out of her
 *   basket.
 * - "Plain credit" (a `credited` line whose slot went to someone else) is spread over
 *   her basket's remaining items in basket order, for display only (`indicative`).
 */

export class PurchasesError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PurchasesError";
    this.status = status;
    this.code = code;
  }
}

export interface PurchasesRepository {
  findStore(storeId: string): Promise<PartnerStoreDocument | null>;
  /** Gift orders at this store with status `paid`. */
  listPaidGiftOrders(storeId: string): Promise<OrderDocument[]>;
  listPackages(ids: string[]): Promise<PackageDocument[]>;
  listBasketsForStore(storeId: string): Promise<BasketDocument[]>;
  listWishlists(userIds: string[]): Promise<WishlistDocument[]>;
  listProfiles(userIds: string[]): Promise<Array<{ userId: string; name: string }>>;
  listCarePasses(userIds: string[]): Promise<Array<{ userId: string; code: string }>>;
  /** Completed Care Pass redemptions (counter or delivery) at this store. */
  listCompletedRedemptions(storeId: string, userIds: string[]): Promise<Array<{ ownerUserId: string; completedAt: Date }>>;
  listPersonalShopperOrders(storeId: string, packageIds: string[]): Promise<PersonalShopperOrderDocument[]>;
  listStoreProducts(storeId: string): Promise<StoreProductDocument[]>;
  listStatuses(storeId: string): Promise<StoreProductStatusDocument[]>;
  upsertStatus(storeId: string, productId: string, patch: Partial<StoreProductStatusDocument>): Promise<StoreProductStatusDocument>;
  /** Atomically marks her as told about this product. True only for the one caller that won. */
  claimCannotSourceNotice(storeId: string, productId: string, recipientId: string): Promise<boolean>;
  findUserEmails(userIds: string[]): Promise<Map<string, string>>;
  /** Atomically claims today's digest for the store. True only for the one caller that won. */
  claimDigest(storeId: string, lagosDate: string): Promise<boolean>;
  listActiveStores(): Promise<PartnerStoreDocument[]>;
  /** Product status records for one recipient's products (for her basket page). */
  listStatusesForProducts(productIds: string[]): Promise<StoreProductStatusDocument[]>;
}

const oid = (ids: string[]) => ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));

export function createMongoPurchasesRepository(): PurchasesRepository {
  const col = async () => getCollections(await getDb());
  return {
    async findStore(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      return (await col()).partnerStores.findOne({ _id: new ObjectId(storeId) });
    },
    async listPaidGiftOrders(storeId) {
      return (await col()).orders.find({ storeId, status: "paid", kind: "gift" }).toArray();
    },
    async listPackages(ids) {
      if (ids.length === 0) return [];
      return (await col()).packages.find({ _id: { $in: oid(ids) } }).toArray();
    },
    async listBasketsForStore(storeId) {
      return (await col()).baskets.find({ storeId }).toArray();
    },
    async listWishlists(userIds) {
      if (userIds.length === 0) return [];
      return (await col()).wishlists.find({ userId: { $in: userIds } }).toArray();
    },
    async listProfiles(userIds) {
      if (userIds.length === 0) return [];
      const docs = await (await col()).recipientProfiles
        .find({ userId: { $in: userIds } }, { projection: { userId: 1, name: 1 } })
        .toArray();
      return docs.map((d) => ({ userId: d.userId, name: d.name }));
    },
    async listCarePasses(userIds) {
      if (userIds.length === 0) return [];
      const docs = await (await col()).carePasses.find({ userId: { $in: userIds } }, { projection: { userId: 1, code: 1 } }).toArray();
      return docs.map((d) => ({ userId: d.userId, code: d.code }));
    },
    async listCompletedRedemptions(storeId, userIds) {
      if (userIds.length === 0) return [];
      const docs = await (await col()).carePassRedemptions
        .find({ storeId, status: "completed", ownerUserId: { $in: userIds } }, { projection: { ownerUserId: 1, completedAt: 1 } })
        .toArray();
      return docs.filter((d) => d.completedAt).map((d) => ({ ownerUserId: d.ownerUserId, completedAt: d.completedAt! }));
    },
    async listPersonalShopperOrders(storeId, packageIds) {
      if (packageIds.length === 0) return [];
      return (await col()).personalShopperOrders.find({ storeId, packageId: { $in: packageIds } }).toArray();
    },
    async listStoreProducts(storeId) {
      return (await col()).storeProducts.find({ storeId }).toArray();
    },
    async listStatuses(storeId) {
      return (await col()).storeProductStatuses.find({ storeId }).toArray();
    },
    async upsertStatus(storeId, productId, patch) {
      const doc = await (await col()).storeProductStatuses.findOneAndUpdate(
        { storeId, productId },
        {
          $set: patch,
          $setOnInsert: {
            storeId,
            productId,
            ...(patch.fulfilmentStatus === undefined ? { fulfilmentStatus: "unmarked" as const } : {}),
            cannotSourceNotifiedRecipientIds: [],
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      return doc!;
    },
    async claimCannotSourceNotice(storeId, productId, recipientId) {
      const res = await (await col()).storeProductStatuses.updateOne(
        { storeId, productId, cannotSourceNotifiedRecipientIds: { $ne: recipientId } },
        { $addToSet: { cannotSourceNotifiedRecipientIds: recipientId } },
      );
      return res.modifiedCount > 0;
    },
    async findUserEmails(userIds) {
      if (userIds.length === 0) return new Map();
      const docs = await (await col()).users.find({ _id: { $in: oid(userIds) } }, { projection: { email: 1 } }).toArray();
      return new Map(docs.map((d) => [d._id.toHexString(), d.email]));
    },
    async claimDigest(storeId, lagosDate) {
      if (!ObjectId.isValid(storeId)) return false;
      const res = await (await col()).partnerStores.updateOne(
        { _id: new ObjectId(storeId), purchasesDigestSentOn: { $ne: lagosDate } },
        { $set: { purchasesDigestSentOn: lagosDate } },
      );
      return res.modifiedCount > 0;
    },
    async listActiveStores() {
      return (await col()).partnerStores.find({ status: "active" }).toArray();
    },
    async listStatusesForProducts(productIds) {
      if (productIds.length === 0) return [];
      return (await col()).storeProductStatuses.find({ productId: { $in: productIds } }).toArray();
    },
  };
}

export interface PurchasesDeps {
  repo?: PurchasesRepository;
  audit?: AuditLogStore;
  now?: () => Date;
  notifications?: Pick<NotificationChannel, "sendCannotSourceEmail" | "sendStorePurchasesDigest">;
  /** Public origin of her app (basket links in emails). */
  appOrigin?: string;
  storeAppOrigin?: string;
}

const repoOf = (deps: PurchasesDeps) => deps.repo ?? createMongoPurchasesRepository();
const clock = (deps: PurchasesDeps) => (deps.now ?? (() => new Date()))();
async function notificationsOf(deps: PurchasesDeps) {
  if (deps.notifications) return deps.notifications;
  const { createSmtpNotificationChannel } = await import("@/lib/notifications/channel");
  return createSmtpNotificationChannel();
}

// ---------------------------------------------------------------------------
// Dates (Africa/Lagos is UTC+1 all year)
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

export function lagosDateOf(instant: Date): string {
  return new Date(instant.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Monday of the Lagos week containing `isoDate`. */
export function mondayOf(isoDate: string): string {
  const dow = new Date(`${isoDate}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(isoDate, -((dow + 6) % 7));
}

export type WeekBucket = "this_week" | "next_week" | "later";

/**
 * Which planning week an expected date falls in. Weeks run Monday to Sunday (Lagos).
 * A past date is still due, so it counts in this week: the buckets always add up.
 */
export function weekBucketOf(expectedDate: string, todayLagos: string): WeekBucket {
  const monday = mondayOf(todayLagos);
  if (expectedDate <= addDays(monday, 6)) return "this_week";
  if (expectedDate <= addDays(monday, 13)) return "next_week";
  return "later";
}

// ---------------------------------------------------------------------------
// Computing purchases
// ---------------------------------------------------------------------------

/** One woman's open, paid units of one product (internal). */
interface OpenPurchase {
  productId: string;
  ownerUserId: string;
  basketId: string;
  quantity: number;
  expectedDate: string;
  firstPaidAt: Date;
  /** Built from plain credit over her basket order: display only. */
  indicative: boolean;
}

export interface PurchaseOrderRowDto {
  firstName: string;
  carePassCode: string | null;
  quantity: number;
  /** An estimate ("expected"): her restock day, or her delivery date once she has set one. */
  expectedDate: string;
  past: boolean;
  /** From plain credit spread over her basket, not a specific gifted item. */
  indicative: boolean;
  redeemMode: BasketRedeemMode;
}

export interface PurchaseProductRowDto {
  productId: string;
  productName: string;
  brandName: string | null;
  photoUrl: string;
  totalQuantity: number;
  womenCount: number;
  earliestExpectedDate: string;
  latestExpectedDate: string;
  hasPast: boolean;
  weeks: Record<WeekBucket, number>;
  status: StoreFulfilmentStatus;
  statusUpdatedAt: string | null;
  onHandQty: number | null;
  /** Paid units due in the next 14 days minus on hand, never below zero. Null when on hand is unset. */
  stillToOrder: number | null;
}

export interface PurchasesViewDto {
  today: string;
  products: PurchaseProductRowDto[];
  /** Her baskets at this store by how they can be redeemed. */
  baskets: Record<BasketRedeemMode, number>;
}

function firstNameOf(name: string | undefined | null): string {
  return (name ?? "").trim().split(/\s+/)[0] || "Customer";
}

async function computeOpenPurchases(
  storeId: string,
  deps: PurchasesDeps,
): Promise<{
  store: PartnerStoreDocument;
  purchases: OpenPurchase[];
  baskets: BasketDocument[];
  products: Map<string, StoreProductDocument>;
}> {
  const repo = repoOf(deps);
  const store = await repo.findStore(storeId);
  if (!store) throw new PurchasesError(404, "STORE_NOT_FOUND", "Partner store was not found.");
  const [orders, baskets, productDocs] = await Promise.all([
    repo.listPaidGiftOrders(storeId),
    repo.listBasketsForStore(storeId),
    repo.listStoreProducts(storeId),
  ]);
  const products = new Map(productDocs.filter((p) => p._id).map((p) => [p._id!.toHexString(), p]));
  // Defensive: only this store's orders, only verified-and-split (status "paid") gifts.
  const paid = orders.filter((o) => o.storeId === storeId && o.status === "paid" && o.kind === "gift" && o.paidAt);
  const userIds = [...new Set(paid.map((o) => o.ownerUserId))];
  const packageIds = [...new Set(paid.map((o) => o.packageId))];
  const [packages, wishlists, redemptions, psOrders] = await Promise.all([
    repo.listPackages(packageIds),
    repo.listWishlists(userIds),
    repo.listCompletedRedemptions(storeId, userIds),
    repo.listPersonalShopperOrders(storeId, packageIds),
  ]);
  const pkgById = new Map(packages.filter((p) => p._id).map((p) => [p._id!.toHexString(), p]));
  const wishlistByUser = new Map(wishlists.map((w) => [w.userId, w]));
  const lastRedeemedAt = new Map<string, number>();
  for (const r of redemptions) {
    lastRedeemedAt.set(r.ownerUserId, Math.max(lastRedeemedAt.get(r.ownerUserId) ?? 0, r.completedAt.getTime()));
  }
  const psByPkgBasket = new Map(psOrders.map((o) => [`${o.packageId}:${o.basketId}`, o]));
  const basketIds = new Set(baskets.filter((b) => b._id).map((b) => b._id!.toHexString()));

  const expectedDateFor = (packageId: string, basketId: string): string | null => {
    const ps = psByPkgBasket.get(`${packageId}:${basketId}`);
    if (ps?.dispatchedAt) return lagosDateOf(ps.dispatchedAt);
    const pkg = pkgById.get(packageId);
    // Her restock day for this cycle (the date the cycle is anchored on).
    return pkg?.cycleStartDate ?? null;
  };

  // Group by her basket + cycle so plain credit can be spread over that basket's remaining items.
  type Group = { ownerUserId: string; basketId: string; packageId: string; firstPaidAt: Date; gifted: Map<string, number>; creditKobo: number };
  const groups = new Map<string, Group>();
  for (const order of paid) {
    // Redeemed at this store after this gift was paid: it has been used.
    if ((lastRedeemedAt.get(order.ownerUserId) ?? 0) >= order.paidAt!.getTime()) continue;
    const ps = psByPkgBasket.get(`${order.packageId}:${order.basketId}`);
    if (ps?.status === "delivered") continue;
    if (!basketIds.has(order.basketId)) continue;
    const key = `${order.ownerUserId}:${order.basketId}:${order.packageId}`;
    const group = groups.get(key) ?? {
      ownerUserId: order.ownerUserId,
      basketId: order.basketId,
      packageId: order.packageId,
      firstPaidAt: order.paidAt!,
      gifted: new Map<string, number>(),
      creditKobo: 0,
    };
    if (order.paidAt! < group.firstPaidAt) group.firstPaidAt = order.paidAt!;
    for (const line of order.lines) {
      if (!line.productId) continue;
      if (line.status === "gifted") {
        group.gifted.set(line.productId, (group.gifted.get(line.productId) ?? 0) + Math.max(1, line.quantity ?? 1));
      } else if (line.status === "credited") {
        group.creditKobo += line.priceKobo;
      }
    }
    groups.set(key, group);
  }

  const purchases: OpenPurchase[] = [];
  for (const g of groups.values()) {
    const expectedDate = expectedDateFor(g.packageId, g.basketId);
    if (!expectedDate) continue;
    const inBasket = (wishlistByUser.get(g.ownerUserId)?.items ?? [])
      .filter((i) => i.basketId === g.basketId)
      .sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime());
    const stillListed = new Set(inBasket.map((i) => i.productId));
    for (const [productId, quantity] of g.gifted) {
      // Swapped out of her basket: no longer expected.
      if (!stillListed.has(productId)) continue;
      purchases.push({ productId, ownerUserId: g.ownerUserId, basketId: g.basketId, quantity, expectedDate, firstPaidAt: g.firstPaidAt, indicative: false });
    }
    // Plain credit: her basket in order, whole units only, skipping what is already gifted.
    let remaining = g.creditKobo;
    for (const item of inBasket) {
      if (remaining <= 0) break;
      if (g.gifted.has(item.productId)) continue;
      const price = products.get(item.productId)?.priceKobo ?? 0;
      if (price <= 0) continue;
      const units = Math.min(Math.max(1, item.quantity ?? 1), Math.floor(remaining / price));
      if (units <= 0) continue;
      remaining -= units * price;
      purchases.push({ productId: item.productId, ownerUserId: g.ownerUserId, basketId: g.basketId, quantity: units, expectedDate, firstPaidAt: g.firstPaidAt, indicative: true });
    }
  }
  return { store, purchases, baskets, products };
}

function emptyWeeks(): Record<WeekBucket, number> {
  return { this_week: 0, next_week: 0, later: 0 };
}

export async function getStorePurchases(storeId: string, deps: PurchasesDeps = {}): Promise<PurchasesViewDto> {
  const repo = repoOf(deps);
  const today = lagosDateOf(clock(deps));
  const dueBy = addDays(today, 13); // the next 14 days, today included
  const [{ purchases, baskets, products }, statuses] = await Promise.all([
    computeOpenPurchases(storeId, deps),
    repo.listStatuses(storeId),
  ]);
  const statusByProduct = new Map(statuses.map((s) => [s.productId, s]));

  const rows = new Map<string, PurchaseProductRowDto & { women: Set<string>; dueUnits: number }>();
  for (const p of purchases) {
    const product = products.get(p.productId);
    const status = statusByProduct.get(p.productId);
    const row = rows.get(p.productId) ?? {
      productId: p.productId,
      productName: product?.name ?? "Product",
      brandName: product?.brandName ?? null,
      photoUrl: product?.photoUrl ?? "",
      totalQuantity: 0,
      womenCount: 0,
      earliestExpectedDate: p.expectedDate,
      latestExpectedDate: p.expectedDate,
      hasPast: false,
      weeks: emptyWeeks(),
      status: status?.fulfilmentStatus ?? "unmarked",
      statusUpdatedAt: status?.updatedAt ? status.updatedAt.toISOString() : null,
      onHandQty: typeof status?.onHandQty === "number" ? status.onHandQty : null,
      stillToOrder: null,
      women: new Set<string>(),
      dueUnits: 0,
    };
    row.totalQuantity += p.quantity;
    row.women.add(p.ownerUserId);
    if (p.expectedDate < row.earliestExpectedDate) row.earliestExpectedDate = p.expectedDate;
    if (p.expectedDate > row.latestExpectedDate) row.latestExpectedDate = p.expectedDate;
    if (p.expectedDate < today) row.hasPast = true;
    row.weeks[weekBucketOf(p.expectedDate, today)] += p.quantity;
    if (p.expectedDate <= dueBy) row.dueUnits += p.quantity;
    rows.set(p.productId, row);
  }

  const productRows: PurchaseProductRowDto[] = [...rows.values()]
    .map(({ women, dueUnits, ...row }) => ({
      ...row,
      womenCount: women.size,
      stillToOrder: row.onHandQty === null ? null : Math.max(0, dueUnits - row.onHandQty),
    }))
    .sort((a, b) => a.earliestExpectedDate.localeCompare(b.earliestExpectedDate) || a.productName.localeCompare(b.productName));

  const basketCounts: Record<BasketRedeemMode, number> = { both: 0, delivery_only: 0, in_store_only: 0 };
  const store = await repo.findStore(storeId);
  for (const b of baskets) {
    if (b.status === "closed") continue;
    basketCounts[basketRedeemMode(b, store)] += 1;
  }
  return { today, products: productRows, baskets: basketCounts };
}

export interface PurchaseOrdersPageDto {
  orders: PurchaseOrderRowDto[];
  /** Orders matching the search (before paging). */
  total: number;
  /** Pass back as `offset` for more; null when there is no more. */
  nextOffset: number | null;
}

/**
 * One page of a product's orders, soonest expected first, optionally searched by her first
 * name or Care Pass code. Computed per read (purchases are never stored), so offset paging.
 */
export async function pageStorePurchaseOrders(
  storeId: string,
  productId: string,
  query: { q?: string | null; offset?: number; limit?: number } = {},
  deps: PurchasesDeps = {},
): Promise<PurchaseOrdersPageDto> {
  const all = await getStorePurchaseOrders(storeId, productId, deps);
  const q = (query.q ?? "").trim().toLowerCase();
  const matching = q
    ? all.filter((o) => o.firstName.toLowerCase().includes(q) || (o.carePassCode ?? "").toLowerCase().includes(q))
    : all;
  const offset = Math.max(0, Math.floor(query.offset ?? 0));
  const limit = clampPageSize(query.limit);
  const orders = matching.slice(offset, offset + limit);
  return { orders, total: matching.length, nextOffset: offset + limit < matching.length ? offset + limit : null };
}

/** One product's individual orders: first name, Care Pass code, quantity, expected date. Never giver names. */
export async function getStorePurchaseOrders(
  storeId: string,
  productId: string,
  deps: PurchasesDeps = {},
): Promise<PurchaseOrderRowDto[]> {
  const repo = repoOf(deps);
  const today = lagosDateOf(clock(deps));
  const { store, purchases, baskets } = await computeOpenPurchases(storeId, deps);
  const mine = purchases.filter((p) => p.productId === productId);
  const userIds = [...new Set(mine.map((p) => p.ownerUserId))];
  const [profiles, passes] = await Promise.all([repo.listProfiles(userIds), repo.listCarePasses(userIds)]);
  const nameByUser = new Map(profiles.map((p) => [p.userId, p.name]));
  const codeByUser = new Map(passes.map((p) => [p.userId, p.code]));
  const basketById = new Map(baskets.filter((b) => b._id).map((b) => [b._id!.toHexString(), b]));
  return mine
    .map((p) => {
      const basket = basketById.get(p.basketId);
      return {
        firstName: firstNameOf(nameByUser.get(p.ownerUserId)),
        carePassCode: codeByUser.get(p.ownerUserId) ?? null,
        quantity: p.quantity,
        expectedDate: p.expectedDate,
        past: p.expectedDate < today,
        indicative: p.indicative,
        redeemMode: basket ? basketRedeemMode(basket, store) : "both",
      };
    })
    .sort((a, b) => a.expectedDate.localeCompare(b.expectedDate) || a.firstName.localeCompare(b.firstName));
}

// ---------------------------------------------------------------------------
// Store actions: product status and stock on hand
// ---------------------------------------------------------------------------

export const purchaseActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_status"),
    productId: z.string().trim().min(1),
    status: z.enum(["unmarked", "ready", "sourcing", "cannot_source"]),
  }),
  z.object({
    action: z.literal("set_on_hand"),
    productId: z.string().trim().min(1),
    onHandQty: z
      .number({ invalid_type_error: "Enter a whole number." })
      .int("Enter a whole number.")
      .min(0, "Stock on hand cannot be negative.")
      .max(1_000_000, "That number is too large.")
      .nullable(),
  }),
]);

export type PurchaseAction = z.infer<typeof purchaseActionSchema>;

async function requireStoreProduct(storeId: string, productId: string, deps: PurchasesDeps): Promise<StoreProductDocument> {
  const products = await repoOf(deps).listStoreProducts(storeId);
  const product = products.find((p) => p._id?.toHexString() === productId);
  if (!product) throw new PurchasesError(404, "PRODUCT_NOT_FOUND", "That product is not in this store's catalogue.");
  return product;
}

/**
 * Sets the store's status for a product (applies to all its open purchases). Every change
 * is timestamped and audit logged. `cannot_source` emails each affected woman once.
 */
export async function setPurchaseProductStatus(
  storeId: string,
  productId: string,
  status: StoreFulfilmentStatus,
  actorEmail: string,
  deps: PurchasesDeps = {},
): Promise<{ notified: number }> {
  const repo = repoOf(deps);
  const product = await requireStoreProduct(storeId, productId, deps);
  const before = (await repo.listStatuses(storeId)).find((s) => s.productId === productId);
  const now = clock(deps);
  const actor = actorEmail.trim().toLowerCase();
  await repo.upsertStatus(storeId, productId, { fulfilmentStatus: status, updatedAt: now, updatedBy: actor });
  await writeAuditLog(deps.audit ?? createMongoAuditLogStore(), {
    action: "store_product.status_changed",
    entityType: "store_product",
    entityId: `${storeId}:${productId}`,
    actorEmail: actor,
    details: { storeId, productId, from: before?.fulfilmentStatus ?? "unmarked", to: status },
    createdAt: now,
  });
  if (status !== "cannot_source") return { notified: 0 };

  const { store, purchases } = await computeOpenPurchases(storeId, deps);
  const affected = [...new Set(purchases.filter((p) => p.productId === productId).map((p) => p.ownerUserId))];
  if (affected.length === 0) return { notified: 0 };
  const [emails, profiles] = await Promise.all([repo.findUserEmails(affected), repo.listProfiles(affected)]);
  const nameByUser = new Map(profiles.map((p) => [p.userId, p.name]));
  const channel = await notificationsOf(deps);
  const origin = (deps.appOrigin?.trim() || process.env.AUTH_URL?.trim() || "https://gumdrup.com").replace(/\/+$/, "");
  const productName = product.brandName ? `${product.name} (${product.brandName})` : product.name;
  let notified = 0;
  for (const recipientId of affected) {
    const email = emails.get(recipientId);
    if (!email) continue;
    // Once per woman per product, even if the store flips the status back and forth.
    if (!(await repo.claimCannotSourceNotice(storeId, productId, recipientId))) continue;
    try {
      await channel.sendCannotSourceEmail?.({
        recipientEmail: email,
        firstName: firstNameOf(nameByUser.get(recipientId)),
        productName,
        storeName: formatStoreDisplayName(store.name, store.branchName),
        basketUrl: `${origin}/my-list`,
      });
      notified += 1;
    } catch {
      // The notice is spent either way: never retry into a second email.
    }
  }
  return { notified };
}

/** Optional stock on hand. Only the Purchases tab reads it: never credit, redemption or payments. */
export async function setPurchaseOnHand(
  storeId: string,
  productId: string,
  onHandQty: number | null,
  actorEmail: string,
  deps: PurchasesDeps = {},
): Promise<void> {
  await requireStoreProduct(storeId, productId, deps);
  const now = clock(deps);
  const actor = actorEmail.trim().toLowerCase();
  await repoOf(deps).upsertStatus(storeId, productId, { onHandQty, onHandUpdatedAt: now, updatedAt: now, updatedBy: actor });
  await writeAuditLog(deps.audit ?? createMongoAuditLogStore(), {
    action: "store_product.on_hand_changed",
    entityType: "store_product",
    entityId: `${storeId}:${productId}`,
    actorEmail: actor,
    details: { storeId, productId, onHandQty },
    createdAt: now,
  });
}

// ---------------------------------------------------------------------------
// Her side: store status next to her paid items
// ---------------------------------------------------------------------------

/**
 * The store statuses she may see (productId -> status). Only `cannot_source` leaves the
 * store: it is the one she can act on (swap the item). Ready and Sourcing are the store's
 * internal planning notes, set per product across all customers, so they are never shown
 * to her.
 */
export async function getFulfilmentStatusesForProducts(
  productIds: string[],
  deps: PurchasesDeps = {},
): Promise<Record<string, StoreFulfilmentStatus>> {
  const docs = await repoOf(deps).listStatusesForProducts([...new Set(productIds)]);
  const result: Record<string, StoreFulfilmentStatus> = {};
  for (const d of docs) if (d.fulfilmentStatus === "cannot_source") result[d.productId] = d.fulfilmentStatus;
  return result;
}

// ---------------------------------------------------------------------------
// Daily digest to each store
// ---------------------------------------------------------------------------

/**
 * One email a day per store, never one per gift. Lists products first paid for since
 * the previous digest and the nearest expected dates. Email only (no WhatsApp: a daily
 * summary counts as Marketing with Meta). Sent only when there is something to act on:
 * new paid items since yesterday, or an item expected within 7 days (or overdue). A store
 * with nothing open, or nothing new and nothing due soon, gets no email that day. The day
 * is claimed atomically before sending, so reruns never send twice.
 */
export async function sendStorePurchaseDigests(deps: PurchasesDeps = {}): Promise<{ sent: number }> {
  const repo = repoOf(deps);
  const now = clock(deps);
  const today = lagosDateOf(now);
  const since = new Date(now.getTime() - DAY_MS);
  const stores = await repo.listActiveStores();
  let sent = 0;
  let channel: Awaited<ReturnType<typeof notificationsOf>> | null = null;
  const storeOrigin = (deps.storeAppOrigin ?? getStoreAppUrl()).replace(/\/+$/, "");
  for (const store of stores) {
    if (!store._id || store.purchasesDigestSentOn === today) continue;
    const storeId = store._id.toHexString();
    const { purchases, products } = await computeOpenPurchases(storeId, deps);
    if (purchases.length === 0) continue;
    const nameOf = (productId: string) => {
      const p = products.get(productId);
      return p ? (p.brandName ? `${p.name} (${p.brandName})` : p.name) : "Product";
    };
    const newByProduct = new Map<string, number>();
    for (const p of purchases) {
      if (p.firstPaidAt >= since) newByProduct.set(p.productId, (newByProduct.get(p.productId) ?? 0) + p.quantity);
    }
    const byDateProduct = new Map<string, { productId: string; expectedDate: string; quantity: number }>();
    for (const p of purchases) {
      const key = `${p.expectedDate}:${p.productId}`;
      const entry = byDateProduct.get(key) ?? { productId: p.productId, expectedDate: p.expectedDate, quantity: 0 };
      entry.quantity += p.quantity;
      byDateProduct.set(key, entry);
    }
    // Nothing new and nothing due within a week: skip today rather than resend the same list.
    const soonBy = addDays(today, 7);
    const hasDueSoon = [...byDateProduct.values()].some((e) => e.expectedDate <= soonBy);
    if (newByProduct.size === 0 && !hasDueSoon) continue;
    const nearest = [...byDateProduct.values()]
      .sort((a, b) => a.expectedDate.localeCompare(b.expectedDate))
      .slice(0, 10)
      .map((e) => ({ productName: nameOf(e.productId), quantity: e.quantity, expectedDate: e.expectedDate, past: e.expectedDate < today }));
    if (!(await repo.claimDigest(storeId, today))) continue;
    channel ??= await notificationsOf(deps);
    try {
      await channel.sendStorePurchasesDigest?.({
        recipientEmail: store.managerEmail,
        storeName: formatStoreDisplayName(store.name, store.branchName),
        newPurchases: [...newByProduct.entries()].map(([productId, quantity]) => ({ productName: nameOf(productId), quantity })),
        nearest,
        purchasesUrl: `${storeOrigin}/purchases`,
      });
      sent += 1;
    } catch {
      // Today's digest is spent either way.
    }
  }
  return { sent };
}
