import { ObjectId } from "mongodb";
import { clampPageSize, decodeCursor, DEFAULT_PAGE_SIZE, olderThan, pageInMemory } from "@/lib/pagination";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type PartnerStoreDocument,
  type StoreProductApprovalStatus,
  type StoreProductDocument,
} from "@/lib/db/collections";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import type { AppSettings } from "@/lib/settings/schema";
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
  approvalStatus: StoreProductApprovalStatus;
  rejectionReason: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export { analyzeBasketStores, type BasketStoreAnalysis } from "./basket";

export function effectiveStoreSlotLimit(
  store: Pick<PartnerStoreDocument, "maxProductSlotsOverride">,
  settings: Pick<AppSettings, "defaultStoreProductSlots">,
): number {
  if (
    typeof store.maxProductSlotsOverride === "number" &&
    Number.isInteger(store.maxProductSlotsOverride) &&
    store.maxProductSlotsOverride >= 1
  ) {
    return store.maxProductSlotsOverride;
  }
  return settings.defaultStoreProductSlots;
}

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
  /** Optional existing active product id in the same store to deactivate/replace when slots are full. */
  replaceProductId: z.string().trim().optional(),
});

export interface StoreProductRepository {
  /**
   * A store's products. `current` = active and pending or approved (the ones using slots,
   * so at most the slot limit: returned in full). `archive` = everything else (deactivated
   * or rejected), newest first, `limit + 1` rows older than `cursor`. No scope = all.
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
  countActiveForStore(storeId: string): Promise<number>;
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
        return storeProducts.find({ storeId, ...USES_SLOT }).sort({ createdAt: -1 }).toArray();
      }
      if (scope?.kind === "archive") {
        return storeProducts
          .find({ storeId, $nor: [USES_SLOT], ...olderThan("createdAt", decodeCursor(scope.cursor)) })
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
      return getCollections(db).storeProducts.countDocuments({ storeId, $nor: [USES_SLOT] });
    },

    async listByStoresApproved(storeIds) {
      if (storeIds.length === 0) return [];
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      return storeProducts
        .find({
          storeId: { $in: storeIds },
          active: true,
          approvalStatus: "approved",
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

    async countActiveForStore(storeId) {
      const db = await getDb();
      const { storeProducts } = getCollections(db);
      return storeProducts.countDocuments({
        storeId,
        active: true,
        approvalStatus: { $in: ["pending", "approved"] },
      });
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

/**
 * Submits a product for a partner store into a Gumdrup-owned category.
 * Enforces the store's effective slot cap (global default or per-store override).
 * Supports replacing an existing active product in one step when slots are full.
 */
export async function submitStoreProduct(
  rawInput: unknown,
  options: { autoApprove?: boolean } = {},
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto> {
  const parsed = submitStoreProductSchema.parse(rawInput);
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const partnerRepo =
    deps.partnerStoreRepo ?? createMongoPartnerStoreRepository();
  const now = (deps.now ?? (() => new Date()))();

  const [store, activeCategories, settings] = await Promise.all([
    partnerRepo.findById(parsed.storeId),
    listActiveCareCategories(deps.categoryDeps),
    getSettings(deps.settingsDeps),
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

  const slotLimit = effectiveStoreSlotLimit(store, settings);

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
      approvalStatus: options.autoApprove ? "approved" : "pending",
      rejectionReason: null,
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

  // Creating a new product: verify slot cap (allowing explicit replacement).
  let activeCount = await productRepo.countActiveForStore(parsed.storeId);
  if (parsed.replaceProductId) {
    const toReplace = await productRepo.findById(parsed.replaceProductId);
    if (
      !toReplace ||
      toReplace.storeId !== parsed.storeId ||
      !toReplace.active
    ) {
      throw new StoreServiceError(
        400,
        "INVALID_REPLACEMENT",
        "The item selected to replace is no longer active.",
      );
    }
    await productRepo.update(parsed.replaceProductId, {
      active: false,
      updatedAt: now,
    });
    activeCount = Math.max(0, activeCount - 1);
  }

  if (activeCount >= slotLimit) {
    throw new StoreServiceError(
      409,
      "SLOT_LIMIT_REACHED",
      `This store has used all ${slotLimit} product slots. Deactivate or replace an existing item to add a new one.`,
    );
  }

  const created = await productRepo.insert({
    storeId: parsed.storeId,
    categoryId: category.id,
    name: parsed.name,
    description: parsed.description,
    brandName: parsed.brandName ?? null,
    photoUrl: parsed.photoUrl,
    priceKobo: parsed.priceKobo,
    approvalStatus: options.autoApprove ? "approved" : "pending",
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

/** Root Admin 1-click approval or rejection of a store product submission. */
export async function reviewStoreProduct(
  params: {
    productId: string;
    decision: "approved" | "rejected";
    rejectionReason?: string | null;
  },
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductDto> {
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const existing = await productRepo.findById(params.productId);
  if (!existing) {
    throw new StoreServiceError(
      404,
      "PRODUCT_NOT_FOUND",
      "Store product was not found.",
    );
  }
  const now = (deps.now ?? (() => new Date()))();
  const updated = await productRepo.update(params.productId, {
    approvalStatus: params.decision,
    rejectionReason:
      params.decision === "rejected"
        ? params.rejectionReason?.trim() || "Does not fit Gumdrup care guidelines."
        : null,
    active: params.decision === "approved" ? existing.active : false,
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

/** Active and pending or approved: the products that use one of the store's slots. */
const USES_SLOT = { active: true, approvalStatus: { $in: ["pending", "approved"] as StoreProductApprovalStatus[] } };

function usesSlot(doc: Pick<StoreProductDocument, "active" | "approvalStatus">): boolean {
  return doc.active && (doc.approvalStatus === "pending" || doc.approvalStatus === "approved");
}

/** The store's current catalogue (every product using a slot) and how many are archived. */
export async function listCurrentStoreProducts(
  storeId: string,
  deps: StoreProductServiceDeps = {},
): Promise<{ products: StoreProductDto[]; archivedCount: number }> {
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const [docs, archivedCount, { storeNames, categoryNames }] = await Promise.all([
    productRepo.listByStore(storeId, { kind: "current" }),
    productRepo.countArchivedForStore
      ? productRepo.countArchivedForStore(storeId)
      : productRepo.listByStore(storeId).then((all) => all.filter((d) => !usesSlot(d)).length),
    loadLookupMaps(deps),
  ]);
  return {
    products: docs.filter(usesSlot).map((doc) => serializeProduct(doc, storeNames, categoryNames)),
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
  const page = pageInMemory(rows.filter((d) => !usesSlot(d)), cursor, DEFAULT_PAGE_SIZE, (d) => d.createdAt);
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

export interface StoreProductReviewPage {
  products: StoreProductDto[];
  nextCursor: string | null;
  /** Per-status totals for the filter tabs (null when the repository cannot count). */
  counts: Record<StoreProductApprovalStatus, number> | null;
}

/** One page of products for review, filtered by status on the server (newest first). */
export async function listStoreProductsForReview(
  status?: StoreProductApprovalStatus,
  page: { cursor?: string | null; limit?: number } = {},
  deps: StoreProductServiceDeps = {},
): Promise<StoreProductReviewPage> {
  const productRepo = deps.productStore ?? createMongoStoreProductRepository();
  const cursor = page.cursor ?? null;
  const limit = clampPageSize(page.limit);
  const [rows, { storeNames, categoryNames }, counts] = await Promise.all([
    productRepo.listAll(status, { cursor, limit }),
    loadLookupMaps(deps),
    productRepo.countByStatus ? productRepo.countByStatus() : Promise.resolve(null),
  ]);
  const filtered = status ? rows.filter((d) => d.approvalStatus === status) : rows;
  const paged = pageInMemory(filtered, cursor, limit, (d) => d.createdAt);
  return {
    products: paged.items.map((doc) => serializeProduct(doc, storeNames, categoryNames)),
    nextCursor: paged.nextCursor,
    counts,
  };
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
  return docs.map((doc) => serializeProduct(doc, storeNames, categoryNames));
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
        doc !== null && doc.active && doc.approvalStatus === "approved",
    )
    .map((doc) => serializeProduct(doc, storeNames, categoryNames));
}
