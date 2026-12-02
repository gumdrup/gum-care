/**
 * Public shop page: gumdrup.com/s/<store slug>. The same catalogue a woman sees when building a
 * basket, at a clean URL a store can put in its Instagram bio or WhatsApp status.
 *
 * Not a store builder: no cart, checkout or orders here. One action per product, and it goes
 * through her basket (add) or a woman's page (gift) as usual.
 *
 * The page is hidden (404) unless the store is active, an admin hasn't hidden it, and it has at
 * least one in-stock product with a photo.
 */
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import { getCollections, type PartnerStoreDocument } from "@/lib/db/collections";
import { listBaskets } from "@/lib/lists/baskets";
import { saveWishlistSelection, type WishlistSelectionInput } from "@/lib/profile/service";
import { listStoreCataloguePage, type StoreCatalogueCategoryOption } from "./products";
import { formatStoreDisplayName, storeAcceptsWalkIns } from "./service";

export interface ShopPageProductDto {
  id: string;
  name: string;
  brandName: string | null;
  categoryId: string;
  categoryName: string;
  priceKobo: number;
  photoUrl: string;
}

export interface ShopPageDto {
  storeId: string;
  slug: string;
  displayName: string;
  area: string;
  city: string;
  acceptsWalkIns: boolean;
  /** Onboarded (active) partner. */
  verified: boolean;
  products: ShopPageProductDto[];
  totalProducts: number;
  page: number;
  limit: number;
  hasMore: boolean;
  categories: StoreCatalogueCategoryOption[];
}

/** Whether a store's shop page can be shown, before looking at its products. */
export function shopPageStoreVisible(store: Pick<PartnerStoreDocument, "status" | "shopPageHiddenAt">): boolean {
  return store.status === "active" && !store.shopPageHiddenAt;
}

export async function getShopPage(
  slug: string,
  options: { q?: string | null; categoryId?: string | null; page?: number; limit?: number } = {},
): Promise<ShopPageDto | null> {
  const clean = slug.trim().toLowerCase();
  if (!/^[a-z0-9-]{1,120}$/.test(clean)) return null;
  const { partnerStores } = getCollections(await getDb());
  const store = await partnerStores.findOne({ slug: clean });
  if (!store?._id || !shopPageStoreVisible(store)) return null;

  const storeId = store._id.toHexString();
  const catalogue = await listStoreCataloguePage({
    storeId,
    q: options.q,
    categoryId: options.categoryId,
    page: options.page ?? 1,
    limit: options.limit ?? 24,
    requirePhoto: true,
  });

  // Hide stores that have zero photographed in-stock products at all (search/filter with 0 matches still renders the page).
  if (catalogue.categories.length === 0 && catalogue.total === 0) return null;

  return {
    storeId,
    slug: store.slug,
    displayName: formatStoreDisplayName(store.name, store.branchName),
    area: store.area,
    city: store.city,
    acceptsWalkIns: storeAcceptsWalkIns(store),
    verified: store.status === "active",
    products: catalogue.items.map((d) => ({
      id: d.id,
      name: d.name,
      brandName: d.brandName ?? null,
      categoryId: d.categoryId,
      categoryName: d.categoryName || "Care",
      priceKobo: d.priceKobo,
      photoUrl: d.photoUrl,
    })),
    totalProducts: catalogue.total,
    page: catalogue.page,
    limit: catalogue.limit,
    hasMore: catalogue.hasMore,
    categories: catalogue.categories,
  };
}

export type AddFromShopResult =
  | { status: "added"; basketName: string; basketSlug: string }
  | { status: "already_there"; basketName: string }
  /** She has no Gumdrup list yet: start one. */
  | { status: "start_basket" }
  /** She has baskets, but none at this store. */
  | { status: "no_basket_here"; storeName: string };

/**
 * Adds one product from a shop page to her basket at that store (the first open one, by her order).
 * Saving goes through the normal basket rules (item cap, store match).
 */
export async function addProductFromShop(
  userId: string,
  params: { slug: string; productId: string },
): Promise<AddFromShopResult> {
  const clean = params.slug.trim().toLowerCase();
  if (!/^[a-z0-9-]{1,120}$/.test(clean) || !ObjectId.isValid(params.productId)) {
    throw new Error("That product isn't available any more.");
  }

  const db = await getDb();
  const { partnerStores, storeProducts, recipientProfiles, wishlists } = getCollections(db);
  const store = await partnerStores.findOne({ slug: clean });
  if (!store?._id || !shopPageStoreVisible(store)) {
    throw new Error("That product isn't available any more.");
  }

  const storeId = store._id.toHexString();
  const product = await storeProducts.findOne({
    _id: new ObjectId(params.productId),
    storeId,
    active: true,
    approvalStatus: { $ne: "rejected" },
    inStock: { $ne: false },
    photoUrl: { $gt: "" },
  });
  if (!product?._id) throw new Error("That product isn't available any more.");

  const profile = await recipientProfiles.findOne({ userId });
  if (!profile) return { status: "start_basket" };

  const baskets = (await listBaskets(userId)).filter((b) => b.status !== "closed" && b._id);
  if (baskets.length === 0) return { status: "start_basket" };
  const basket = baskets.find((b) => b.storeId === storeId);
  if (!basket) return { status: "no_basket_here", storeName: formatStoreDisplayName(store.name, store.branchName) };

  const productId = product._id.toHexString();
  const basketId = basket._id!.toHexString();
  const wishlist = await wishlists.findOne({ userId });
  const current = (wishlist?.items ?? []).filter((i) => i.basketId === basketId);
  if (current.some((i) => i.productId === productId)) return { status: "already_there", basketName: basket.name };

  const selections: WishlistSelectionInput[] = [
    ...current.map((i) => ({ basketId, productId: i.productId, quantity: i.quantity, brandId: i.brandId ?? null })),
    { basketId, productId, quantity: 1 },
  ];
  await saveWishlistSelection(userId, basketId, selections);
  return { status: "added", basketName: basket.name, basketSlug: basket.slug };
}
