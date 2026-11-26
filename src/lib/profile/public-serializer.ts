import type {
  PackageDocument,
  RecipientProfileDocument,
} from "@/lib/db/collections";
import type { CityCatalogueItem } from "@/lib/catalogue/service";

/**
 * Strict allow-list public representation of a woman's list.
 * NEVER includes address, street, area, phone, email, cycle dates, or
 * unapproved/flagged header images.
 */
export interface PublicWishlistPayload {
  username: string;
  displayName: string;
  city: string;
  zone: string;
  shipDate: string;
  giftingCutoffDate: string;
  headerImageUrl: string | null;
  items: Array<{
    id: string;
    name: string;
    description: string;
    photoUrl: string;
    priceKobo: number;
  }>;
}

export function serializePublicList(params: {
  profile: RecipientProfileDocument;
  activePackage: PackageDocument;
  items: CityCatalogueItem[];
}): PublicWishlistPayload {
  const { profile, activePackage, items } = params;

  if (!profile.username || !profile.city || !profile.zone) {
    throw new Error("Profile is not ready for public serialization.");
  }

  const approvedHeaderUrl =
    profile.headerImage && profile.headerImage.moderationStatus === "approved"
      ? profile.headerImage.url
      : null;

  return {
    username: profile.username,
    displayName: profile.name,
    city: profile.city,
    zone: profile.zone,
    shipDate: activePackage.shipDate,
    giftingCutoffDate: activePackage.giftingCutoffDate,
    headerImageUrl: approvedHeaderUrl,
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      photoUrl: item.photoUrl,
      priceKobo: item.priceKobo,
    })),
  };
}
