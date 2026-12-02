import { ObjectId } from "mongodb";
import { decodeCursor, DEFAULT_PAGE_SIZE, olderThan, pageInMemory } from "@/lib/pagination";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type StoreProductApprovalStatus,
  type StoreProductDocument,
} from "@/lib/db/collections";
import type { SettingsServiceDeps } from "@/lib/settings/service";
import {
  listActiveCareCategories,
  type CareCategoryServiceDeps,
} from "./categories";
import {
  createMongoPartnerStoreRepository,
  formatStoreDisplayName,
  StoreServiceError,
  type PartnerStoreRepository,
} from "./service";

export interface StoreProductDto {
  id: string;
  storeId: string;
  storeName: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string;
  brandName: string | null;
  photoUrl: string;
  priceKobo: number;
  inStock: boolean;
  sku: string | null;
  /** The automatic photo check hid this product's photo; the store should add another. */
  photoFlagged: boolean;
  approvalStatus: StoreProductApprovalStatus;
  rejectionReason: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Lowercase, no accents or punctuation, single spaces. Used to match products across uploads. */
export function normalizeForMatch(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function productMatchKey(name: string, brandName: string | null | undefined): string {
  return `${normalizeForMatch(name)}|${normalizeForMatch(brandName)}`;
}

/** Photographed products first, then by name: products without a photo sort lower. */
export function sortProductsForCatalogue<T extends { photoUrl: string; name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => Number(!a.photoUrl) - Number(!b.photoUrl) || a.name.localeCompare(b.name));
}

export { analyzeBasketStores, type BasketStoreAnalysis } from "./basket";

function isAllowedProductPhotoUrl(url: string): boolean {
  if (!url) return true;
  if (url.startsWith("/images/") || url.startsWith("/brand/")) {
    return !url.includes("..");
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const submitStoreProductSchema = z.object({
  id: z.string().trim().optional(),
  storeId: z.string().trim().min(1, "Store is required."),
  categoryId: z.string().trim().min(1, "Select a care category."),
  name: z
    .string()
    .trim()
    .min(2, "Product name must be at least 2 characters.")
    .max(100, "Product name is too long."),
  description: z
    .string()
    .trim()
    .max(240, "Description must be 240 characters or fewer.")
    .default(""),
  brandName: z.string().trim().max(60).nullable().optional(),
  photoUrl: z
    .string()
    .trim()
    .max(1000)
    .refine(isAllowedProductPhotoUrl, "Invalid product image URL.")
    .default(""),
  priceKobo: z
    .number({ invalid_type_error: "Price must be a valid amount." })
    .int("Price must be integer kobo.")
    .min(100, "Price must be at least ₦1.")
    .max(50_000_000, "Price exceeds maximum allowed."),
  inStock: z.boolean().optional().default(true),
  sku: z.string().trim().max(64).nullable().optional(),
});

export interface StoreProductRepository {
  /**
   * A store's products. `current` = active and not rejected (returned in full). `archive` =
   * everything else (deactivated or rejected), newest first, `limit + 1` rows older than
   * `cursor`. No scope = all.
   */
  listByStore(
    storeId: string,
    scope?: { kind: "current" } | { kind: "archive"; cursor: string | null; limit: number },
  ): Promise<StoreProductDocument[]>;
  countArchivedForStore?(storeId: string): Promise<number>;
  listByStoresApproved(storeIds: string[]): Promise<StoreProductDocument[]>;
  /**
   * Products across all stores, newest first. With `page`, only rows older than its cursor
   * and at most `limit + 1` of them.
   */
  listAll(
    status?: StoreProductApprovalStatus,
    page?: { cursor: string | null; limit: number },
  ): Promise<StoreProductDocument[]>;
  /** How many products are in each review status (for the filter tabs). */
  countByStatus?(): Promise<Record<StoreProductApprovalStatus, number>>;
  findById(id: string): Promise<StoreProductDocument | null>;
  insert(doc: StoreProductDocument): Promise<StoreProductDocument>;
  update(
    id: string,
    patch: Partial<StoreProductDocument>,
  ): Promise<StoreProductDocument | null>;
}

export interface StoreProductServiceDeps {
  productStore?: StoreProductRepository;
  partnerStoreRepo?: PartnerStoreRepository;
  categoryDeps?: CareCategoryServiceDeps;
  settingsDeps?: SettingsServiceDeps;
  now?: () => Date;
}

export function createMongoStoreProductRepository(): StoreProductRepository {
  return {
    async listByStore(storeId, scope) {
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      if (scope?.kind === "current") {
        return storeProducts.find({ storeId, ...CURRENT }).sort({ createdAt: -1 }).toArray();
      }
      if (scope?.kind === "archive") {
        return storeProducts
          .find({ storeId, $nor: [CURRENT], ...olderThan("createdAt", decodeCursor(scope.cursor)) })
          .sort({ createdAt: -1, _id: -1 })
          .limit(scope.limit + 1)
          .toArray();
      }
      return storeProducts
        .find({ storeId })
        .sort({ active: -1, createdAt: -1 })
        .toArray();
    },

    async countArchivedForStore(storeId) {
      const db = await getDb();
      return getCollections(db).storeProducts.countDocuments({ storeId, $nor: [CURRENT] });
    },

    async listByStoresApproved(storeIds) {
      if (storeIds.length === 0) return [];
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      return storeProducts
        .find({
          storeId: { $in: storeIds },
          active: true,
          // Not hidden by a Gumdrup admin. (There is no review step: "pending" is a legacy value.)
          approvalStatus: { $ne: "rejected" },
          // Browsing shows what she can add now; items already on a list still load by ID.
          inStock: { $ne: false },
        })
        .sort({ name: 1 })
        .toArray();
    },

    async listAll(status, page) {
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      return storeProducts
        .find({ ...(status ? { approvalStatus: status } : {}), ...olderThan("createdAt", decodeCursor(page?.cursor)) })
        .sort({ createdAt: -1, _id: -1 })
        .limit(page ? page.limit + 1 : 500)
        .toArray();
    },

    async countByStatus() {
      const db = await getDb();
      const rows = await getCollections(db)
        .storeProducts.aggregate<{ _id: StoreProductApprovalStatus; n: number }>([
          { $group: { _id: "$approvalStatus", n: { $sum: 1 } } },
        ])
        .toArray();
      const counts: Record<StoreProductApprovalStatus, number> = { pending: 0, approved: 0, rejected: 0 };
      for (const r of rows) counts[r._id] = r.n;
      return counts;
    },

    async findById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      return storeProducts.findOne({ _id: new ObjectId(id) });
    },

    async insert(doc) {
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      const { insertedId } = await storeProducts.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async update(id, patch) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      return storeProducts.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: patch },
        { returnDocument: "after" },
      );
    },
  };
}

function serializeProduct(
  doc: StoreProductDocument,
  storeNames: Map<string, string>,
  categoryNames: Map<string, string>,
): StoreProductDto {
  return {
    id: doc._id ? doc._id.toHexString() : "",
    storeId: doc.storeId,
    storeName: storeNames.get(doc.storeId) ?? "Partner store",
    categoryId: doc.categoryId,
    categoryName: categoryNames.get(doc.categoryId) ?? "Care",
    name: doc.name,
    description: doc.description,
    brandName: doc.brandName ?? null,
    photoUrl: doc.photoUrl,
    priceKobo: doc.priceKobo,
    inStock: doc.inStock !== false,
    sku: doc.sku ?? null,
    photoFlagged: doc.photoModeration?.status === "flagged" && !doc.photoUrl,
    approvalStatus: doc.approvalStatus,
    rejectionReason: doc.rejectionReason ?? null,
    active: doc.active,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

async function loadLookupMaps(deps: StoreProductServiceDeps) {
  const partnerRepo =
    deps.partnerStoreRepo ?? createMongoPartnerStoreRepository();
  const [stores, categories] = await Promise.all([
    partnerRepo.listAll(),
    listActiveCareCategories(deps.categoryDeps),
  ]);
  const storeNames = new Map<string, string>();
  for (const s of stores) {
    if (s._id) {
      storeNames.set(
        s._id.toHexString(),
        formatStoreDisplayName(s.name, s.branchName),
      );
    }
  }
  const categoryNames = new Map<string, string>(
    categories.map((c) => [c.id, c.name]),
  );
  return { storeNames, categoryNames, stores, categories };
}

/** Adds or edits one product for a partner store, in a Gumdrup category. */
export async function submitStoreProduct(
  rawInput: unknown,
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto> {
  const parsed = submitStoreProductSchema.parse(rawInput);
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const partnerRepo =
    deps.partnerStoreRepo ?? createMongoPartnerStoreRepository();
  const now = (deps.now ?? (() => new Date()))();

  const [store, activeCategories] = await Promise.all([
    partnerRepo.findById(parsed.storeId),
    listActiveCareCategories(deps.categoryDeps),
  ]);

  if (!store) {
    throw new StoreServiceError(
      404,
      "STORE_NOT_FOUND",
      "Partner store was not found.",
    );
  }

  const category = activeCategories.find(
    (c) => c.id === parsed.categoryId || c.slug === parsed.categoryId,
  );
  if (!category) {
    throw new StoreServiceError(
      400,
      "INVALID_CATEGORY",
      "Choose an active Gumdrup care category.",
    );
  }

  if (parsed.id) {
    const existing = await productRepo.findById(parsed.id);
    if (!existing || existing.storeId !== parsed.storeId) {
      throw new StoreServiceError(
        404,
        "PRODUCT_NOT_FOUND",
        "Store product was not found.",
      );
    }

    const updated = await productRepo.update(parsed.id, {
      categoryId: category.id,
      name: parsed.name,
      description: parsed.description,
      brandName: parsed.brandName ?? null,
      photoUrl: parsed.photoUrl,
      priceKobo: parsed.priceKobo,
      inStock: parsed.inStock,
      ...(parsed.sku !== undefined ? { sku: parsed.sku || null } : {}),
      matchKey: productMatchKey(parsed.name, parsed.brandName),
      updatedAt: now,
    });
    if (!updated) {
      throw new StoreServiceError(
        404,
        "PRODUCT_NOT_FOUND",
        "Store product was not found.",
      );
    }
    const { storeNames, categoryNames } = await loadLookupMaps(deps);
    return serializeProduct(updated, storeNames, categoryNames);
  }

  const created = await productRepo.insert({
    storeId: parsed.storeId,
    categoryId: category.id,
    name: parsed.name,
    description: parsed.description,
    brandName: parsed.brandName ?? null,
    photoUrl: parsed.photoUrl,
    priceKobo: parsed.priceKobo,
    inStock: parsed.inStock,
    sku: parsed.sku || null,
    matchKey: productMatchKey(parsed.name, parsed.brandName),
    // Live at once: there is no review step. Admins can hide a product afterwards.
    approvalStatus: "approved",
    rejectionReason: null,
    active: true,
    createdAt: now,
    updatedAt: now,
  });

  const { storeNames, categoryNames } = await loadLookupMaps(deps);
  return serializeProduct(created, storeNames, categoryNames);
}

/**
 * Allows a partner store to update shelf prices freely on an approved product
 * WITHOUT triggering re-approval.
 */
export async function updateStoreProductPrice(
  params: { productId: string; storeId: string; priceKobo: number },
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto> {
  if (
    !Number.isInteger(params.priceKobo) ||
    params.priceKobo < 100 ||
    params.priceKobo > 50_000_000
  ) {
    throw new StoreServiceError(
      400,
      "INVALID_PRICE",
      "Enter a valid price in Naira (at least ₦1).",
    );
  }

  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const existing = await productRepo.findById(params.productId);
  if (!existing || existing.storeId !== params.storeId) {
    throw new StoreServiceError(
      404,
      "PRODUCT_NOT_FOUND",
      "Store product was not found.",
    );
  }

  const now = (deps.now ?? (() => new Date()))();
  const updated = await productRepo.update(params.productId, {
    priceKobo: params.priceKobo,
    updatedAt: now,
  });
  if (!updated) {
    throw new StoreServiceError(
      404,
      "PRODUCT_NOT_FOUND",
      "Store product was not found.",
    );
  }
  const { storeNames, categoryNames } = await loadLookupMaps(deps);
  return serializeProduct(updated, storeNames, categoryNames);
}

/** Store sets a product in or out of stock, or changes its photo (a Gumdrup-hosted URL, or "" to remove). */
export async function updateStoreProductListing(
  params: {
    productId: string;
    storeId: string;
    inStock?: boolean;
    photo?: { url: string; moderation: "approved" | "pending" };
  },
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto> {
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const existing = await productRepo.findById(params.productId);
  if (!existing || existing.storeId !== params.storeId) {
    throw new StoreServiceError(404, "PRODUCT_NOT_FOUND", "Store product was not found.");
  }
  const now = (deps.now ?? (() => new Date()))();
  const patch: Partial<StoreProductDocument> = { updatedAt: now };
  if (params.inStock !== undefined) patch.inStock = params.inStock;
  if (params.photo) {
    if (params.photo.url && !isAllowedProductPhotoUrl(params.photo.url)) {
      throw new StoreServiceError(400, "INVALID_PHOTO", "Upload the photo first.");
    }
    patch.photoUrl = params.photo.url;
    patch.photoSourceHash = null;
    patch.photoModeration = params.photo.url ? { status: params.photo.moderation, checkedAt: params.photo.moderation === "approved" ? now : null } : null;
  }
  const updated = await productRepo.update(params.productId, patch);
  if (!updated) throw new StoreServiceError(404, "PRODUCT_NOT_FOUND", "Store product was not found.");
  const { storeNames, categoryNames } = await loadLookupMaps(deps);
  return serializeProduct(updated, storeNames, categoryNames);
}

export async function deactivateStoreProduct(
  params: { productId: string; storeId: string },
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto> {
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const existing = await productRepo.findById(params.productId);
  if (!existing || existing.storeId !== params.storeId) {
    throw new StoreServiceError(
      404,
      "PRODUCT_NOT_FOUND",
      "Store product was not found.",
    );
  }
  const now = (deps.now ?? (() => new Date()))();
  const updated = await productRepo.update(params.productId, {
    active: false,
    updatedAt: now,
  });
  if (!updated) {
    throw new StoreServiceError(
      404,
      "PRODUCT_NOT_FOUND",
      "Store product was not found.",
    );
  }
  const { storeNames, categoryNames } = await loadLookupMaps(deps);
  return serializeProduct(updated, storeNames, categoryNames);
}

/** Active and not rejected: the store's current catalogue. */
const CURRENT = { active: true, approvalStatus: { $in: ["pending", "approved"] as StoreProductApprovalStatus[] } };

export type PartnerProductStockFilter = "all" | "in_stock" | "out_of_stock" | "no_photo";

export interface PartnerProductsPageResult {
  products: StoreProductDto[];
  total: number;
  totalCurrent: number;
  page: number;
  limit: number;
  hasMore: boolean;
  archivedCount: number;
  liveShopCount: number;
}

/** Paginated, searchable, filterable view of a store's current catalogue for the store portal. */
export async function pageCurrentStoreProducts(params: {
  storeId: string;
  q?: string | null;
  categoryId?: string | null;
  stock?: PartnerProductStockFilter | null;
  page?: number;
  limit?: number;
}): Promise<PartnerProductsPageResult> {
  const storeId = params.storeId.trim();
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 25)));
  const search = params.q?.trim() ?? "";
  const categoryId = params.categoryId?.trim() ?? "";
  const stock: PartnerProductStockFilter =
    params.stock === "in_stock" || params.stock === "out_of_stock" || params.stock === "no_photo"
      ? params.stock
      : "all";

  const baseMatch: Record<string, unknown> = { storeId, ...CURRENT };
  const andClauses: Record<string, unknown>[] = [baseMatch];
  if (categoryId) andClauses.push({ categoryId });
  if (stock === "in_stock") andClauses.push({ inStock: { $ne: false } });
  else if (stock === "out_of_stock") andClauses.push({ inStock: false });
  else if (stock === "no_photo") {
    andClauses.push({ $or: [{ photoUrl: "" }, { photoUrl: { $exists: false } }] });
  }
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    andClauses.push({ $or: [{ name: rx }, { brandName: rx }, { sku: rx }, { description: rx }] });
  }
  const filteredMatch = andClauses.length === 1 ? baseMatch : { $and: andClauses };

  const db = await getDb();
  const { storeProducts } = getCollections(db);

  const [docs, total, totalCurrent, archivedCount, liveShopCount, { storeNames, categoryNames }] =
    await Promise.all([
      storeProducts
        .find(filteredMatch)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      storeProducts.countDocuments(filteredMatch),
      storeProducts.countDocuments(baseMatch),
      storeProducts.countDocuments({ storeId, $nor: [CURRENT] }),
      storeProducts.countDocuments({ ...baseMatch, inStock: { $ne: false }, photoUrl: { $gt: "" } }),
      loadLookupMaps({}),
    ]);

  return {
    products: docs.map((doc) => serializeProduct(doc, storeNames, categoryNames)),
    total,
    totalCurrent,
    page,
    limit,
    hasMore: page * limit < total,
    archivedCount,
    liveShopCount,
  };
}

function isCurrent(doc: Pick<StoreProductDocument, "active" | "approvalStatus">): boolean {
  return doc.active && (doc.approvalStatus === "pending" || doc.approvalStatus === "approved");
}

/** The store's current catalogue and how many are archived. */
export async function listCurrentStoreProducts(
  storeId: string,
  deps: StoreProductServiceDeps = {},
): Promise<{ products: StoreProductDto[]; archivedCount: number }> {
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const [docs, archivedCount, { storeNames, categoryNames }] = await Promise.all([
    productRepo.listByStore(storeId, { kind: "current" }),
    productRepo.countArchivedForStore
      ? productRepo.countArchivedForStore(storeId)
      : productRepo.listByStore(storeId).then((all) => all.filter((d) => !isCurrent(d)).length),
    loadLookupMaps(deps),
  ]);
  return {
    products: docs.filter(isCurrent).map((doc) => serializeProduct(doc, storeNames, categoryNames)),
    archivedCount,
  };
}

/** One page of the store's deactivated or rejected products, newest first. */
export async function pageArchivedStoreProducts(
  storeId: string,
  cursor: string | null,
  deps: StoreProductServiceDeps = {},
): Promise<{ items: StoreProductDto[]; nextCursor: string | null }> {
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const [rows, { storeNames, categoryNames }] = await Promise.all([
    productRepo.listByStore(storeId, { kind: "archive", cursor, limit: DEFAULT_PAGE_SIZE }),
    loadLookupMaps(deps),
  ]);
  const page = pageInMemory(rows.filter((d) => !isCurrent(d)), cursor, DEFAULT_PAGE_SIZE, (d) => d.createdAt);
  return { items: page.items.map((doc) => serializeProduct(doc, storeNames, categoryNames)), nextCursor: page.nextCursor };
}

export async function listStoreProductsForStore(
  storeId: string,
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto[]> {
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const [docs, { storeNames, categoryNames }] = await Promise.all([
    productRepo.listByStore(storeId),
    loadLookupMaps(deps),
  ]);
  return docs.map((doc) => serializeProduct(doc, storeNames, categoryNames));
}

export async function listApprovedProductsForStores(
  storeIds: string[],
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto[]> {
  if (storeIds.length === 0) return [];
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const [docs, { storeNames, categoryNames }] = await Promise.all([
    productRepo.listByStoresApproved(storeIds),
    loadLookupMaps(deps),
  ]);
  return sortProductsForCatalogue(
    docs.filter((doc) => doc.inStock !== false).map((doc) => serializeProduct(doc, storeNames, categoryNames)),
  );
}

export interface StoreCatalogueCategoryOption {
  id: string;
  name: string;
  count: number;
}

export interface StoreCataloguePageResult {
  items: StoreProductDto[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  categories: StoreCatalogueCategoryOption[];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Lightweight count of in-stock approved products per storeId (avoids loading full catalogues). */
export async function countApprovedProductsByStores(
  storeIds: string[],
): Promise<Record<string, number>> {
  const unique = Array.from(new Set(storeIds.map((id) => id.trim()).filter(Boolean)));
  if (unique.length === 0) return {};
  const db = await getDb();
  const rows = await getCollections(db)
    .storeProducts.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          storeId: { $in: unique },
          active: true,
          approvalStatus: { $ne: "rejected" },
          inStock: { $ne: false },
        },
      },
      { $group: { _id: "$storeId", count: { $sum: 1 } } },
    ])
    .toArray();
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row._id] = row.count;
  return counts;
}

/**
 * Paginated, searchable, category-filterable catalogue for one store.
 * Photographed products sort first, then alphabetically by name.
 */
export async function listStoreCataloguePage(params: {
  storeId: string;
  q?: string | null;
  categoryId?: string | null;
  page?: number;
  limit?: number;
  requirePhoto?: boolean;
}): Promise<StoreCataloguePageResult> {
  const storeId = params.storeId.trim();
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.max(1, Math.min(48, Math.floor(params.limit ?? 24)));
  const search = params.q?.trim() ?? "";
  const categoryId = params.categoryId?.trim() ?? "";

  const baseMatch: Record<string, unknown> = {
    storeId,
    active: true,
    approvalStatus: { $ne: "rejected" },
    inStock: { $ne: false },
    ...(params.requirePhoto ? { photoUrl: { $gt: "" } } : {}),
  };

  const filteredMatch: Record<string, unknown> = { ...baseMatch };
  if (categoryId) {
    filteredMatch.categoryId = categoryId;
  }
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    filteredMatch.$or = [{ name: rx }, { brandName: rx }, { description: rx }];
  }

  const db = await getDb();
  const { partnerStores, storeProducts } = getCollections(db);

  const [storeDoc, activeCategories, docs, total, categoryRows] = await Promise.all([
    ObjectId.isValid(storeId)
      ? partnerStores.findOne({ _id: new ObjectId(storeId) }, { projection: { name: 1, branchName: 1 } })
      : Promise.resolve(null),
    listActiveCareCategories(),
    storeProducts
      .aggregate<StoreProductDocument>([
        { $match: filteredMatch },
        {
          $addFields: {
            _hasPhoto: {
              $cond: [{ $gt: [{ $ifNull: ["$photoUrl", ""] }, ""] }, 0, 1],
            },
          },
        },
        { $sort: { _hasPhoto: 1, name: 1, _id: 1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        { $project: { _hasPhoto: 0 } },
      ])
      .toArray(),
    storeProducts.countDocuments(filteredMatch),
    storeProducts
      .aggregate<{ _id: string; count: number }>([
        { $match: baseMatch },
        { $group: { _id: "$categoryId", count: { $sum: 1 } } },
      ])
      .toArray(),
  ]);

  const storeNames = new Map<string, string>();
  if (storeDoc) {
    storeNames.set(storeId, formatStoreDisplayName(storeDoc.name, storeDoc.branchName));
  }
  const categoryNames = new Map(activeCategories.map((c) => [c.id, c.name]));
  const categoryCountById = new Map(categoryRows.map((r) => [r._id, r.count]));

  const categories: StoreCatalogueCategoryOption[] = [];
  const seenCat = new Set<string>();
  for (const cat of activeCategories) {
    const count = categoryCountById.get(cat.id) ?? 0;
    if (count > 0) {
      seenCat.add(cat.id);
      categories.push({ id: cat.id, name: cat.name, count });
    }
  }
  for (const row of categoryRows) {
    if (!row._id || seenCat.has(row._id) || row.count <= 0) continue;
    categories.push({ id: row._id, name: categoryNames.get(row._id) ?? "Care", count: row.count });
  }

  return {
    items: docs.map((doc) => serializeProduct(doc, storeNames, categoryNames)),
    total,
    page,
    limit,
    hasMore: page * limit < total,
    categories,
  };
}

export interface LandingShowcaseItem {
  id: string;
  name: string;
  description: string;
  photoUrl: string;
}

/**
 * Lightweight data for the public landing page: active city names and at most `limit`
 * photographed in-stock showcase products (never scans or loads full store catalogues).
 */
export async function getLandingShowcaseData(limit = 4): Promise<{
  partnerCities: string[];
  showcaseItems: LandingShowcaseItem[];
}> {
  const db = await getDb();
  const { partnerStores, storeProducts } = getCollections(db);
  const activeStores = await partnerStores
    .find({ active: true }, { projection: { _id: 1, city: 1 } })
    .toArray();

  const partnerCities = Array.from(
    new Set(activeStores.map((s) => s.city.trim()).filter(Boolean)),
  );
  const activeStoreIds = activeStores
    .map((s) => s._id?.toHexString())
    .filter((id): id is string => Boolean(id));

  if (activeStoreIds.length === 0) {
    return { partnerCities, showcaseItems: [] };
  }

  const docs = await storeProducts
    .find(
      {
        storeId: { $in: activeStoreIds },
        active: true,
        approvalStatus: { $ne: "rejected" },
        inStock: { $ne: false },
        photoUrl: { $gt: "" },
      },
      { projection: { name: 1, brandName: 1, description: 1, photoUrl: 1 } },
    )
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(12, Math.floor(limit))))
    .toArray();

  return {
    partnerCities,
    showcaseItems: docs.map((d) => ({
      id: d._id!.toHexString(),
      name: d.brandName ? `${d.name} (${d.brandName})` : d.name,
      description: d.description ?? "",
      photoUrl: d.photoUrl,
    })),
  };
}

export async function findApprovedStoreProductsByIds(
  ids: string[],
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto[]> {
  const uniqueIds = Array.from(
    new Set(ids.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) return [];
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const [rawDocs, { storeNames, categoryNames }] = await Promise.all([
    Promise.all(uniqueIds.map((id) => productRepo.findById(id))),
    loadLookupMaps(deps),
  ]);
  return rawDocs
    .filter(
      (doc): doc is StoreProductDocument =>
        doc !== null && doc.active && doc.approvalStatus !== "rejected",
    )
    .map((doc) => serializeProduct(doc, storeNames, categoryNames));
}
