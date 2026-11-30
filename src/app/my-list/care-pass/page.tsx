import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import {
  getActiveRequestForRecipient,
  getCarePassSummaryForOwner,
} from "@/lib/care-pass/service";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { getRecipientPersonalShopperSummaries } from "@/lib/personal-shopper/service";
import {
  findNearbyPartnerStores,
  type NearbyPartnerStoreDto,
} from "@/lib/stores/service";
import { CarePassPanel } from "../CarePassPanel";

export const dynamic = "force-dynamic";

export default async function CarePassPage() {
  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/care-pass");
  }

  const db = await getDb();
  const { recipientProfiles } = getCollections(db);

  const [carePass, activeRequest, personalShoppers, profileLocation] =
    await Promise.all([
      getCarePassSummaryForOwner(actor.userId),
      getActiveRequestForRecipient(actor.userId),
      getRecipientPersonalShopperSummaries(actor.userId),
      recipientProfiles.findOne(
        { userId: actor.userId },
        { projection: { location: 1 } },
      ),
    ]);

  const nearbyStores: NearbyPartnerStoreDto[] = profileLocation?.location
    ? (
        await findNearbyPartnerStores({
          lat: profileLocation.location.lat,
          lng: profileLocation.location.lng,
        }).catch(() => ({ stores: [] as NearbyPartnerStoreDto[] }))
      ).stores
    : [];

  return (
    <CarePassPanel
      initialPass={carePass}
      initialActiveRequest={activeRequest}
      initialPersonalShoppers={personalShoppers}
      nearbyStores={nearbyStores}
    />
  );
}
