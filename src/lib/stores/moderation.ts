/**
 * Publishing rules (no approval step): products go live when the store adds or imports them.
 * What remains for Gumdrup admins (root, or a location admin for stores in their cities):
 * - the automatic photo check's queue: photos it flagged (hidden) or couldn't check yet;
 * - the hide switch: hide a product (approvalStatus "rejected") or a store's public shop page.
 */
import { ObjectId, type Filter } from "mongodb";
import { canActorAccessLocation, type AuthenticatedActor } from "@/lib/auth/guard";
import { getDb } from "@/lib/db/client";
import { getCollections, type PartnerStoreDocument, type StoreProductDocument } from "@/lib/db/collections";
import { decodeCursor, DEFAULT_PAGE_SIZE, olderThan, toPage } from "@/lib/pagination";
import { formatStoreDisplayName, StoreServiceError } from "./service";

export type ModerationFilter = "photos" | "hidden" | "live";

export interface ModerationProductDto {
  id: string;
  storeId: string;
  storeName: string;
  city: string;
  name: string;
  brandName: string | null;
  priceKobo: number;
  photoUrl: string;
  /** The photo the automatic check flagged (only shown to admins). */
  flaggedPhotoUrl: string | null;
  photoCheck: "approved" | "pending" | "flagged" | null;
  hidden: boolean;
  hiddenReason: string | null;
  hiddenByEmail: string | null;
  updatedAt: string;
}

export interface ModerationStoreDto {
  id: string;
  displayName: string;
  city: string;
  slug: string;
  shopPageHidden: boolean;
}

export interface ModerationView {
  filter: ModerationFilter;
  products: ModerationProductDto[];
  nextCursor: string | null;
  counts: Record<ModerationFilter, number>;
  stores: ModerationStoreDto[];
}

type Actor = Pick<AuthenticatedActor, "role" | "email" | "assignedCities" | "assignedZones">;

const FILTERS: Record<ModerationFilter, Filter<StoreProductDocument>> = {
  // Flagged and not yet confirmed by an admin, or not checked yet.
  photos: {
    $or: [
      // `null` matches a missing field too.
      { "photoModeration.status": "flagged", "photoModeration.reviewedByEmail": null },
      { "photoModeration.status": "pending" },
    ],
  } as Filter<StoreProductDocument>,
  hidden: { approvalStatus: "rejected" },
  live: { active: true, approvalStatus: { $ne: "rejected" } },
};

async function storesInScope(actor: Actor): Promise<PartnerStoreDocument[]> {
  const { partnerStores } = getCollections(await getDb());
  const all = await partnerStores.find({}, { projection: { name: 1, branchName: 1, city: 1, slug: 1, shopPageHiddenAt: 1, area: 1 } }).toArray();
  return all.filter((s) => canActorAccessLocation(actor, { city: s.city }));
}

function toDto(doc: StoreProductDocument, store: PartnerStoreDocument | undefined): ModerationProductDto {
  return {
    id: doc._id!.toHexString(),
    storeId: doc.storeId,
    storeName: store ? formatStoreDisplayName(store.name, store.branchName) : "Partner store",
    city: store?.city ?? "",
    name: doc.name,
    brandName: doc.brandName ?? null,
    priceKobo: doc.priceKobo,
    photoUrl: doc.photoUrl,
    flaggedPhotoUrl: doc.photoModeration?.flaggedPhotoUrl ?? null,
    photoCheck: doc.photoModeration?.status ?? null,
    hidden: doc.approvalStatus === "rejected",
    hiddenReason: doc.approvalStatus === "rejected" ? (doc.rejectionReason ?? null) : null,
    hiddenByEmail: doc.hiddenByEmail ?? null,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function loadModerationView(
  actor: Actor,
  query: { filter?: ModerationFilter; cursor?: string | null; storeId?: string | null } = {},
): Promise<ModerationView> {
  const filter = query.filter ?? "photos";
  const stores = await storesInScope(actor);
  const byId = new Map(stores.filter((s) => s._id).map((s) => [s._id!.toHexString(), s]));
  const storeIds = query.storeId && byId.has(query.storeId) ? [query.storeId] : [...byId.keys()];
  const { storeProducts } = getCollections(await getDb());
  const scope = { storeId: { $in: storeIds } };

  const [rows, photos, hidden, live] = await Promise.all([
    storeProducts
      // $and: the filter and the cursor can both use $or.
      .find({ $and: [scope, FILTERS[filter], olderThan("updatedAt", decodeCursor(query.cursor ?? null))] } as Filter<StoreProductDocument>)
      .sort({ updatedAt: -1, _id: -1 })
      .limit(DEFAULT_PAGE_SIZE + 1)
      .toArray(),
    storeProducts.countDocuments({ $and: [scope, FILTERS.photos] } as Filter<StoreProductDocument>),
    storeProducts.countDocuments({ $and: [scope, FILTERS.hidden] } as Filter<StoreProductDocument>),
    storeProducts.countDocuments({ $and: [scope, FILTERS.live] } as Filter<StoreProductDocument>),
  ]);
  const page = toPage(rows, DEFAULT_PAGE_SIZE, (d) => d.updatedAt);
  return {
    filter,
    products: page.items.map((d) => toDto(d, byId.get(d.storeId))),
    nextCursor: page.nextCursor,
    counts: { photos, hidden, live },
    stores: stores
      .filter((s) => s._id)
      .map((s) => ({
        id: s._id!.toHexString(),
        displayName: formatStoreDisplayName(s.name, s.branchName),
        city: s.city,
        slug: s.slug,
        shopPageHidden: Boolean(s.shopPageHiddenAt),
      })),
  };
}

async function productInScope(actor: Actor, productId: string): Promise<StoreProductDocument & { _id: ObjectId }> {
  const db = await getDb();
  const { storeProducts, partnerStores } = getCollections(db);
  const product = ObjectId.isValid(productId) ? await storeProducts.findOne({ _id: new ObjectId(productId) }) : null;
  if (!product?._id) throw new StoreServiceError(404, "PRODUCT_NOT_FOUND", "Product was not found.");
  const store = ObjectId.isValid(product.storeId) ? await partnerStores.findOne({ _id: new ObjectId(product.storeId) }) : null;
  if (!store || !canActorAccessLocation(actor, { city: store.city })) {
    throw new StoreServiceError(403, "OUT_OF_SCOPE", "That store isn't in your cities.");
  }
  return product as StoreProductDocument & { _id: ObjectId };
}

/** The admin hide switch for one product. Hidden products leave every catalogue and the shop page. */
export async function setProductHidden(
  actor: Actor,
  params: { productId: string; hidden: boolean; reason?: string | null },
  now: Date = new Date(),
): Promise<string> {
  const product = await productInScope(actor, params.productId);
  const { storeProducts } = getCollections(await getDb());
  await storeProducts.updateOne(
    { _id: product._id },
    {
      $set: params.hidden
        ? {
            approvalStatus: "rejected",
            rejectionReason: params.reason?.trim() || "Hidden by Gumdrup.",
            hiddenByEmail: actor.email,
            hiddenAt: now,
            updatedAt: now,
          }
        : { approvalStatus: "approved", rejectionReason: null, hiddenByEmail: null, hiddenAt: null, updatedAt: now },
    },
  );
  return params.hidden ? `${product.name} is hidden.` : `${product.name} is live again.`;
}

/**
 * Decision on a photo from the automatic check's queue: `show` puts the photo (back) on the product;
 * `remove` keeps it off (the store is asked for another) and takes it out of the queue.
 */
export async function decideProductPhoto(
  actor: Actor,
  params: { productId: string; decision: "show" | "remove" },
  now: Date = new Date(),
): Promise<string> {
  const product = await productInScope(actor, params.productId);
  const { storeProducts } = getCollections(await getDb());
  const candidate = product.photoModeration?.flaggedPhotoUrl || product.photoUrl;
  if (params.decision === "show") {
    if (!candidate) throw new StoreServiceError(409, "NO_PHOTO", "There is no photo to show.");
    await storeProducts.updateOne(
      { _id: product._id },
      { $set: { photoUrl: candidate, photoModeration: { status: "approved", checkedAt: now, reviewedByEmail: actor.email }, updatedAt: now } },
    );
    return `Photo shown on ${product.name}.`;
  }
  await storeProducts.updateOne(
    { _id: product._id },
    {
      $set: {
        photoUrl: "",
        photoModeration: { status: "flagged", checkedAt: now, flaggedPhotoUrl: candidate || null, reviewedByEmail: actor.email },
        updatedAt: now,
      },
    },
  );
  return `Photo removed from ${product.name}. The store sees that it needs another.`;
}

/** The admin hide switch for a store's public shop page. */
export async function setShopPageHidden(
  actor: Actor,
  params: { storeId: string; hidden: boolean },
  now: Date = new Date(),
): Promise<string> {
  const { partnerStores } = getCollections(await getDb());
  const store = ObjectId.isValid(params.storeId) ? await partnerStores.findOne({ _id: new ObjectId(params.storeId) }) : null;
  if (!store?._id) throw new StoreServiceError(404, "STORE_NOT_FOUND", "Partner store was not found.");
  if (!canActorAccessLocation(actor, { city: store.city })) {
    throw new StoreServiceError(403, "OUT_OF_SCOPE", "That store isn't in your cities.");
  }
  await partnerStores.updateOne(
    { _id: store._id },
    { $set: params.hidden ? { shopPageHiddenAt: now, shopPageHiddenByEmail: actor.email, updatedAt: now } : { shopPageHiddenAt: null, shopPageHiddenByEmail: null, updatedAt: now } },
  );
  const name = formatStoreDisplayName(store.name, store.branchName);
  return params.hidden ? `${name}'s shop page is hidden.` : `${name}'s shop page is visible again.`;
}
