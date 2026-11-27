/**
 * Helpers for optional per-product brand options and composite vendor supply keys.
 *
 * - Unbranded product key: `<productId>`
 * - Branded product key:   `<productId>::<brandId>`
 */

export function slugifyBrandName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function makeBrandSupplyKey(
  productId: string,
  brandId?: string | null,
): string {
  const cleanBrand = brandId?.trim();
  return cleanBrand ? `${productId}::${cleanBrand}` : productId;
}

export function parseBrandSupplyKey(key: string): {
  productId: string;
  brandId: string | null;
} {
  const sepIdx = key.indexOf("::");
  if (sepIdx === -1) {
    return { productId: key, brandId: null };
  }
  const productId = key.slice(0, sepIdx);
  const brandId = key.slice(sepIdx + 2).trim() || null;
  return { productId, brandId };
}

export function formatProductWithBrand(
  productName: string,
  brandName?: string | null,
): string {
  const cleanBrand = brandName?.trim();
  return cleanBrand ? `${productName} — ${cleanBrand}` : productName;
}
