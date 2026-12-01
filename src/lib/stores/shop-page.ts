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
import { getDb } from "@/lib/db/client";
import { getCollections, type PartnerStoreDocument } from "@/lib/db/collections";
import { listBaskets } from "@/lib/lists/baskets";
import { saveWishlistSelection, type WishlistSelectionInput } from "@/lib/profile/service";
import { listActiveCareCategories } from "./categories";
import { formatStoreDisplayName, storeAcceptsWalkIns } from "./service";

export interface ShopPageProductDto {
  id: string;
  name: string;
  brandName: string | null;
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
}

/** Whether a store's shop page can be shown, before looking at its products. */
export function shopPageStoreVisible(store: Pick<PartnerStoreDocument, "status" | "shopPageHiddenAt">): boolean {
  return store.status === "active" && !store.shopPageHiddenAt;
}

export async function getShopPage(slug: string): Promise<ShopPageDto | null> {
  const clean = slug.trim().toLowerCase();
  if (!/^[a-z0-9-]{1,120}$/.test(clean)) return null;
  const { partnerStores, storeProducts } = getCollections(await getDb());
  const store = await partnerStores.findOne({ slug: clean });
  if (!store?._id || !shopPageStoreVisible(store)) return null;

  const storeId = store._id.toHexString();
  const [docs, categories] = await Promise.all([
    storeProducts
      .find({
        storeId,
        active: true,
        approvalStatus: { $ne: "rejected" },
        inStock: { $ne: false },
        photoUrl: { $gt: "" }, // has a photo
      })
      .sort({ name: 1 })
      .limit(500)
      .toArray(),
    listActiveCareCategories(),
  ]);
  if (docs.length === 0) return null;
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  return {
    storeId,
    slug: store.slug,
    displayName: formatStoreDisplayName(store.name, store.branchName),
    area: store.area,
    city: store.city,
    acceptsWalkIns: storeAcceptsWalkIns(store),
    verified: store.status === "active",
    products: docs.map((d) => ({
      id: d._id!.toHexString(),
      name: d.name,
      brandName: d.brandName ?? null,
      categoryName: categoryName.get(d.categoryId) ?? "Care",
      priceKobo: d.priceKobo,
      photoUrl: d.photoUrl,
    })),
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
  const page = await getShopPage(params.slug);
  const product = page?.products.find((p) => p.id === params.productId);
  if (!page || !product) throw new Error("That product isn't available any more.");

  const db = await getDb();
  const { recipientProfiles, wishlists } = getCollections(db);
  const profile = await recipientProfiles.findOne({ userId });
  if (!profile) return { status: "start_basket" };

  const baskets = (await listBaskets(userId)).filter((b) => b.status !== "closed" && b._id);
  if (baskets.length === 0) return { status: "start_basket" };
  const basket = baskets.find((b) => b.storeId === page.storeId);
  if (!basket) return { status: "no_basket_here", storeName: page.displayName };

  const basketId = basket._id!.toHexString();
  const wishlist = await wishlists.findOne({ userId });
  const current = (wishlist?.items ?? []).filter((i) => i.basketId === basketId);
  if (current.some((i) => i.productId === product.id)) return { status: "already_there", basketName: basket.name };

  const selections: WishlistSelectionInput[] = [
    ...current.map((i) => ({ basketId, productId: i.productId, quantity: i.quantity, brandId: i.brandId ?? null })),
    { basketId, productId: product.id, quantity: 1 },
  ];
  await saveWishlistSelection(userId, basketId, selections);
  return { status: "added", basketName: basket.name, basketSlug: basket.slug };
}
