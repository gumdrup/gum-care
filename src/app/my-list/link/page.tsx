import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getOwnerProfileSummary } from "@/lib/profile/service";
import { getSettings } from "@/lib/settings/service";
import { LinkSectionClient } from "./LinkSectionClient";

export const dynamic = "force-dynamic";

export default async function MyListLinkPage() {
  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/link");
  }

  const [profile, settings] = await Promise.all([
    getOwnerProfileSummary(actor.userId),
    getSettings(),
  ]);

  return (
    <LinkSectionClient
      initialProfile={profile}
      usernameChangeLimitDays={settings.usernameChangeLimitDays}
    />
  );
}
