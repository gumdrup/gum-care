import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type BasketDocument,
  type PackageDocument,
  type PartnerStoreDocument,
  type WishlistDocument,
  type WishlistItemRecord,
} from "@/lib/db/collections";
import { createMongoAuditLogStore, writeAuditLog, type AuditLogStore } from "@/lib/audit/log";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import { listApprovedProductsForStores, type StoreProductDto } from "@/lib/stores/products";
import { formatStoreDisplayName, isStoreSelectable, storeAcceptsWalkIns } from "@/lib/stores/service";
import { validateUsername } from "@/lib/username/rules";

/**
 * Baskets on her list. Each basket has exactly one store; a store is in at most one of
 * her baskets. The store can change while the basket is unlocked for the cycle gifts
 * currently go to; the first paid gift locks it for that cycle (`lockedCycleId`), and the
 * next cycle starts unlocked. Priority only changes display order and default selection.
 */

export class BasketError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "BasketError";
    this.status = status;
    this.code = code;
  }
}

export interface BasketRepository {
  listBaskets(recipientId: string): Promise<BasketDocument[]>;
  insertBasket(doc: BasketDocument): Promise<BasketDocument>;
  updateBasket(recipientId: string, id: string, patch: Partial<BasketDocument>): Promise<BasketDocument | null>;
  deleteBasket(recipientId: string, id: string): Promise<boolean>;
  findWishlist(userId: string): Promise<WishlistDocument | null>;
  saveWishlistItems(userId: string, items: WishlistItemRecord[], now: Date): Promise<void>;
  /** The cycle gifts currently go to: the earliest package whose gifting cutoff has not passed. */
  findCurrentPackage(userId: string, todayLagos: string): Promise<PackageDocument | null>;
  findStore(storeId: string): Promise<PartnerStoreDocument | null>;
  listStoreProducts(storeId: string): Promise<StoreProductDto[]>;
}

export function createMongoBasketRepository(): BasketRepository {
  const col = async () => getCollections(await getDb());
  return {
    async listBaskets(recipientId) {
      return (await col()).baskets.find({ recipientId }).sort({ priority: 1, createdAt: 1 }).toArray();
    },
    async insertBasket(doc) {
      const { insertedId } = await (await col()).baskets.insertOne(doc);
      return { ...doc, _id: insertedId };
    },
    async updateBasket(recipientId, id, patch) {
      if (!ObjectId.isValid(id)) return null;
      return (await col()).baskets.findOneAndUpdate(
        { _id: new ObjectId(id), recipientId },
        { $set: patch },
        { returnDocument: "after" },
      );
    },
    async deleteBasket(recipientId, id) {
      if (!ObjectId.isValid(id)) return false;
      const res = await (await col()).baskets.deleteOne({ _id: new ObjectId(id), recipientId, hasPaidGifts: false });
      return res.deletedCount > 0;
    },
    async findWishlist(userId) {
      return (await col()).wishlists.findOne({ userId });
    },
    async saveWishlistItems(userId, items, now) {
      await (await col()).wishlists.updateOne(
        { userId },
        { $set: { items, updatedAt: now }, $setOnInsert: { userId } },
        { upsert: true },
      );
    },
    async findCurrentPackage(userId, todayLagos) {
      return (await col()).packages.findOne(
        { userId, giftingCutoffDate: { $gte: todayLagos } },
        { sort: { cycleStartDate: 1 } },
      );
    },
    async findStore(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      return (await col()).partnerStores.findOne({ _id: new ObjectId(storeId) });
    },
    async listStoreProducts(storeId) {
      return listApprovedProductsForStores([storeId]);
    },
  };
}

export interface BasketDeps {
  repo?: BasketRepository;
  settingsDeps?: SettingsServiceDeps;
  now?: () => Date;
  audit?: AuditLogStore;
}

/** Her personal shopper switch for a basket. Missing means on. */
export function basketAllowsShopper(basket: Pick<BasketDocument, "allowShopper"> | null | undefined): boolean {
  return basket?.allowShopper !== false;
}

/** How a basket can be redeemed, from the store's walk-in switch and her shopper switch. */
export type BasketRedeemMode = "both" | "delivery_only" | "in_store_only";

export function basketRedeemMode(
  basket: Pick<BasketDocument, "allowShopper">,
  store: Pick<PartnerStoreDocument, "acceptsWalkIns"> | null | undefined,
): BasketRedeemMode {
  const walkIns = storeAcceptsWalkIns(store);
  if (!walkIns) return "delivery_only";
  return basketAllowsShopper(basket) ? "both" : "in_store_only";
}

const SHOPPER_OFF_AT_DELIVERY_ONLY =
  "is delivery only, so this basket needs the personal shopper. Turn the personal shopper on, or pick a store that accepts walk-ins.";

function repoOf(deps: BasketDeps): BasketRepository {
  return deps.repo ?? createMongoBasketRepository();
}
function clock(deps: BasketDeps): Date {
  return (deps.now ?? (() => new Date()))();
}
function lagosDate(now: Date): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}
function idOf(b: BasketDocument): string {
  return b._id!.toHexString();
}

/** Is this basket's store locked for the given cycle? */
export function isBasketLocked(basket: Pick<BasketDocument, "storeLockedAt" | "lockedCycleId">, cycleId: string | null): boolean {
  return Boolean(basket.storeLockedAt && cycleId && basket.lockedCycleId === cycleId);
}

/** "Period care" -> "period_care". Reuses the username format and reserved-word list. */
export function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
}

function validateSlug(slug: string, taken: Set<string>): string {
  const result = validateUsername(slug);
  if (!result.ok) throw new BasketError(400, "INVALID_SLUG", result.message.replace(/Username/g, "Basket link"));
  const normalized = result.usernameNormalized;
  if (taken.has(normalized)) throw new BasketError(409, "SLUG_TAKEN", "You already have a basket with that link.");
  return normalized;
}

function uniqueSlug(base: string, taken: Set<string>): string {
  let candidate = base.length >= 3 ? base : `${base}_basket`.replace(/^_/, "");
  let n = 2;
  while (taken.has(candidate) || !validateUsername(candidate).ok) {
    candidate = `${base.slice(0, 17)}_${n}`.replace(/^_/, "");
    n += 1;
    if (n > 50) candidate = `basket_${Date.now() % 100000}`;
  }
  return candidate;
}

async function requireBasket(repo: BasketRepository, recipientId: string, basketId: string): Promise<BasketDocument> {
  const basket = (await repo.listBaskets(recipientId)).find((b) => idOf(b) === basketId);
  if (!basket) throw new BasketError(404, "BASKET_NOT_FOUND", "That basket was not found.");
  return basket;
}

export async function listBaskets(recipientId: string, deps: BasketDeps = {}): Promise<BasketDocument[]> {
  return repoOf(deps).listBaskets(recipientId);
}

export const createBasketSchema = z.object({
  name: z.string().trim().min(1, "Name your basket.").max(40, "Basket names are at most 40 characters."),
  position: z.enum(["top", "bottom"]).optional().default("bottom"),
});

export async function createBasket(recipientId: string, rawInput: unknown, deps: BasketDeps = {}): Promise<BasketDocument> {
  const input = createBasketSchema.parse(rawInput);
  const repo = repoOf(deps);
  const [baskets, settings] = await Promise.all([repo.listBaskets(recipientId), getSettings(deps.settingsDeps)]);
  if (baskets.filter((b) => b.status !== "closed").length >= settings.maxBasketsPerCycle) {
    throw new BasketError(409, "BASKET_LIMIT", `You can have up to ${settings.maxBasketsPerCycle} baskets.`);
  }
  const now = clock(deps);
  const taken = new Set(baskets.map((b) => b.slug));

  let priority: number;
  if (input.position === "top" && baskets.length > 0) {
    const ordered = [...baskets].sort((a, b) => a.priority - b.priority);
    await Promise.all(
      ordered.map((b, i) => repo.updateBasket(recipientId, idOf(b), { priority: i + 2, updatedAt: now })),
    );
    priority = 1;
  } else {
    priority = baskets.reduce((max, b) => Math.max(max, b.priority), 0) + 1;
  }

  return repo.insertBasket({
    recipientId,
    name: input.name,
    slug: uniqueSlug(slugFromName(input.name) || "basket", taken),
    priority,
    storeId: null,
    storeName: null,
    lockedCycleId: null,
    storeLockedAt: null,
    slugLockedAt: null,
    hasPaidGifts: false,
    allowShopper: true,
    status: "draft",
    createdAt: now,
    updatedAt: now,
  });
}

export const updateBasketSchema = z.object({
  basketId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(40, "Basket names are at most 40 characters.").optional(),
  slug: z.string().trim().max(40).optional(),
});

/** Renames a basket and/or edits its link. The link is fixed after the first paid gift. */
export async function updateBasket(recipientId: string, rawInput: unknown, deps: BasketDeps = {}): Promise<BasketDocument> {
  const input = updateBasketSchema.parse(rawInput);
  const repo = repoOf(deps);
  const baskets = await repo.listBaskets(recipientId);
  const basket = baskets.find((b) => idOf(b) === input.basketId);
  if (!basket) throw new BasketError(404, "BASKET_NOT_FOUND", "That basket was not found.");
  const patch: Partial<BasketDocument> = { updatedAt: clock(deps) };
  if (input.name) patch.name = input.name;
  if (input.slug !== undefined && input.slug !== basket.slug) {
    if (basket.slugLockedAt) {
      throw new BasketError(409, "SLUG_LOCKED", "This basket's link is fixed now that someone has gifted to it.");
    }
    patch.slug = validateSlug(input.slug, new Set(baskets.filter((b) => b !== basket).map((b) => b.slug)));
  }
  return (await repo.updateBasket(recipientId, input.basketId, patch)) ?? basket;
}

export const setBasketStoreSchema = z.object({
  basketId: z.string().trim().min(1),
  storeId: z.string().trim().min(1, "Pick a store."),
  /** She saw the warning about items the new store does not stock and wants to go ahead. */
  confirmDropUnstocked: z.boolean().default(false),
});

export type SetBasketStoreResult =
  | { status: "saved"; basket: BasketDocument; keptCount: number; droppedNames: string[] }
  | { status: "confirm_drop"; storeName: string; droppedNames: string[] };

function productKey(name: string, brandName: string | null | undefined): string {
  return `${name}|${brandName ?? ""}`.toLowerCase().replace(/[^a-z0-9|]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Picks or changes a basket's store.
 * - The store must be selectable and not already used by another of her baskets.
 * - Rejected while the basket is locked for the current cycle.
 * - Items the new store does not stock are dropped (matched by name + brand), after a warning.
 */
export async function setBasketStore(recipientId: string, rawInput: unknown, deps: BasketDeps = {}): Promise<SetBasketStoreResult> {
  const input = setBasketStoreSchema.parse(rawInput);
  const repo = repoOf(deps);
  const now = clock(deps);
  const [baskets, store, wishlist, pkg] = await Promise.all([
    repo.listBaskets(recipientId),
    repo.findStore(input.storeId),
    repo.findWishlist(recipientId),
    repo.findCurrentPackage(recipientId, lagosDate(now)),
  ]);
  const basket = baskets.find((b) => idOf(b) === input.basketId);
  if (!basket) throw new BasketError(404, "BASKET_NOT_FOUND", "That basket was not found.");
  if (!store || !isStoreSelectable(store)) {
    throw new BasketError(400, "STORE_NOT_SELECTABLE", "That store is not taking Gumdrup lists right now.");
  }
  if (!basketAllowsShopper(basket) && !storeAcceptsWalkIns(store)) {
    // Every basket needs a way to redeem: walk-ins at the store, or a personal shopper.
    throw new BasketError(
      409,
      "SHOPPER_OFF_DELIVERY_ONLY",
      `${formatStoreDisplayName(store.name, store.branchName)} ${SHOPPER_OFF_AT_DELIVERY_ONLY}`,
    );
  }
  if (baskets.some((b) => b !== basket && b.storeId === input.storeId)) {
    throw new BasketError(409, "STORE_IN_OTHER_BASKET", "You already have a basket at that store. Add the items to that basket instead.");
  }
  if (basket.storeId === input.storeId) {
    return { status: "saved", basket, keptCount: 0, droppedNames: [] };
  }
  if (isBasketLocked(basket, pkg?._id ? pkg._id.toHexString() : null)) {
    throw new BasketError(409, "STORE_LOCKED", "Someone has already paid for a gift in this basket, so its store is locked until your next cycle.");
  }

  const storeName = formatStoreDisplayName(store.name, store.branchName);
  const allItems = wishlist?.items ?? [];
  const inBasket = allItems.filter((i) => i.basketId === input.basketId);
  let kept: WishlistItemRecord[] = [];
  const droppedNames: string[] = [];
  if (inBasket.length > 0) {
    const [newProducts, oldProducts] = await Promise.all([
      repo.listStoreProducts(input.storeId),
      basket.storeId ? repo.listStoreProducts(basket.storeId) : Promise.resolve([] as StoreProductDto[]),
    ]);
    const oldById = new Map(oldProducts.map((p) => [p.id, p]));
    const newByKey = new Map(newProducts.map((p) => [productKey(p.name, p.brandName), p]));
    for (const item of inBasket) {
      const old = oldById.get(item.productId);
      const match = old ? newByKey.get(productKey(old.name, old.brandName)) : undefined;
      if (match) kept.push({ ...item, productId: match.id, storeId: input.storeId, storeName, brandName: match.brandName });
      else droppedNames.push(old?.name ?? "An item");
    }
    if (droppedNames.length > 0 && !input.confirmDropUnstocked) {
      return { status: "confirm_drop", storeName, droppedNames };
    }
  } else {
    kept = [];
  }

  await repo.saveWishlistItems(recipientId, [...allItems.filter((i) => i.basketId !== input.basketId), ...kept], now);
  let updated: BasketDocument | null;
  try {
    updated = await repo.updateBasket(recipientId, input.basketId, {
      storeId: input.storeId,
      storeName,
      status: basket.status === "draft" ? "open" : basket.status,
      updatedAt: now,
    });
  } catch (error) {
    // Unique (recipientId, storeId) index: a concurrent request took this store for another basket.
    if (typeof error === "object" && error !== null && (error as { code?: number }).code === 11000) {
      throw new BasketError(409, "STORE_IN_OTHER_BASKET", "You already have a basket at that store.");
    }
    throw error;
  }
  return { status: "saved", basket: updated ?? basket, keptCount: kept.length, droppedNames };
}

export const setBasketShopperSchema = z.object({
  basketId: z.string().trim().min(1),
  allowShopper: z.boolean(),
});

/**
 * Her "Allow a personal shopper" switch. Off hides delivery gifting on this basket and
 * refuses dispatch; it is refused at a delivery-only store. Delivery credit already
 * gifted stays on her balance (no refund) and is usable again once she turns it back on.
 */
export async function setBasketShopper(
  recipientId: string,
  rawInput: unknown,
  actorEmail: string,
  deps: BasketDeps = {},
): Promise<BasketDocument> {
  const input = setBasketShopperSchema.parse(rawInput);
  const repo = repoOf(deps);
  const basket = await requireBasket(repo, recipientId, input.basketId);
  const from = basketAllowsShopper(basket);
  const storeId = basket.storeId;
  if (from === input.allowShopper) return basket;
  if (!input.allowShopper && basket.storeId) {
    const store = await repo.findStore(basket.storeId);
    if (store && !storeAcceptsWalkIns(store)) {
      throw new BasketError(
        409,
        "SHOPPER_OFF_DELIVERY_ONLY",
        `${formatStoreDisplayName(store.name, store.branchName)} ${SHOPPER_OFF_AT_DELIVERY_ONLY}`,
      );
    }
  }
  const now = clock(deps);
  const updated = (await repo.updateBasket(recipientId, input.basketId, { allowShopper: input.allowShopper, updatedAt: now })) ?? basket;
  await writeAuditLog(deps.audit ?? createMongoAuditLogStore(), {
    action: "basket.shopper_changed",
    entityType: "basket",
    entityId: input.basketId,
    actorEmail,
    details: { recipientId, storeId, from, to: input.allowShopper },
    createdAt: now,
  });
  return updated;
}

export const moveBasketSchema = z.object({
  basketId: z.string().trim().min(1),
  direction: z.enum(["up", "down"]),
});

/** Swaps a basket with its neighbour. Changes display order and default selection only. */
export async function moveBasket(recipientId: string, rawInput: unknown, deps: BasketDeps = {}): Promise<BasketDocument[]> {
  const input = moveBasketSchema.parse(rawInput);
  const repo = repoOf(deps);
  const baskets = [...(await repo.listBaskets(recipientId))].sort((a, b) => a.priority - b.priority);
  const index = baskets.findIndex((b) => idOf(b) === input.basketId);
  if (index < 0) throw new BasketError(404, "BASKET_NOT_FOUND", "That basket was not found.");
  const target = input.direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= baskets.length) return baskets;
  [baskets[index], baskets[target]] = [baskets[target]!, baskets[index]!];
  const now = clock(deps);
  // Renumber 1..n so priorities stay dense.
  await Promise.all(baskets.map((b, i) => repo.updateBasket(recipientId, idOf(b), { priority: i + 1, updatedAt: now })));
  return repo.listBaskets(recipientId);
}

/** Deletes a basket with no paid gifts (and its items). Paid baskets can only be closed. */
export async function deleteBasket(recipientId: string, basketId: string, deps: BasketDeps = {}): Promise<void> {
  const repo = repoOf(deps);
  const basket = await requireBasket(repo, recipientId, basketId);
  if (basket.hasPaidGifts) {
    throw new BasketError(409, "BASKET_HAS_GIFTS", "This basket has paid gifts, so it can be closed but not deleted.");
  }
  const deleted = await repo.deleteBasket(recipientId, basketId);
  if (!deleted) throw new BasketError(409, "BASKET_HAS_GIFTS", "This basket has paid gifts, so it can be closed but not deleted.");
  const wishlist = await repo.findWishlist(recipientId);
  if (wishlist) {
    await repo.saveWishlistItems(recipientId, wishlist.items.filter((i) => i.basketId !== basketId), clock(deps));
  }
}

/** Closes (or reopens) a basket: closed baskets are hidden from givers. Credit is untouched. */
export async function setBasketClosed(recipientId: string, basketId: string, closed: boolean, deps: BasketDeps = {}): Promise<BasketDocument> {
  const repo = repoOf(deps);
  const basket = await requireBasket(repo, recipientId, basketId);
  const status = closed ? "closed" : basket.storeId ? "open" : "draft";
  return (await repo.updateBasket(recipientId, basketId, { status, updatedAt: clock(deps) })) ?? basket;
}
