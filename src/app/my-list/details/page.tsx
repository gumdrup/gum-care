import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getOwnerProfileSummary } from "@/lib/profile/service";
import { getSettings } from "@/lib/settings/service";
import { DetailsSectionClient } from "./DetailsSectionClient";

export const dynamic = "force-dynamic";

export default async function MyListDetailsPage() {
  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/details");
  }

  const [profile, settings] = await Promise.all([
    getOwnerProfileSummary(actor.userId),
    getSettings(),
  ]);

  return (
    <DetailsSectionClient
      initialProfile={profile}
      headerImageMaxSizeBytes={settings.headerImageMaxSizeBytes}
    />
  );
}
