import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getOwnerProfileSummary } from "@/lib/profile/service";
import { getSettings } from "@/lib/settings/service";
import {
  findNearbyPartnerStores,
  type NearbyPartnerStoreDto,
} from "@/lib/stores/service";
import { LocationSectionClient } from "./LocationSectionClient";

export const dynamic = "force-dynamic";

export default async function MyListLocationPage() {
  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/location");
  }

  const [profile, settings] = await Promise.all([
    getOwnerProfileSummary(actor.userId),
    getSettings(),
  ]);

  const nearbyResult = profile.location
    ? await findNearbyPartnerStores({
        lat: profile.location.lat,
        lng: profile.location.lng,
      }).catch(() => ({
        radiusKm: settings.storeDiscoveryRadiusKm,
        stores: [] as NearbyPartnerStoreDto[],
      }))
    : {
        radiusKm: settings.storeDiscoveryRadiusKm,
        stores: [] as NearbyPartnerStoreDto[],
      };

  return (
    <LocationSectionClient
      initialProfile={profile}
      initialNearbyStores={nearbyResult.stores}
      discoveryRadiusKm={nearbyResult.radiusKm}
    />
  );
}
