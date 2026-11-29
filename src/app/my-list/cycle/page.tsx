import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getOwnerProfileSummary } from "@/lib/profile/service";
import { CycleSectionClient } from "./CycleSectionClient";

export const dynamic = "force-dynamic";

export default async function MyListCyclePage() {
  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/cycle");
  }

  const profile = await getOwnerProfileSummary(actor.userId);
  return <CycleSectionClient initialProfile={profile} />;
}
