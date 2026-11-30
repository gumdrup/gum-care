import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getRecipientActionsOverview } from "@/lib/personal-shopper/service";
import { getOwnerProfileSummary } from "@/lib/profile/service";
import { ActionsSectionClient } from "./ActionsSectionClient";

export const dynamic = "force-dynamic";

export default async function MyListActionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const topup = Array.isArray(params.topup) ? params.topup[0] : params.topup;
  const rawOrder = Array.isArray(params.order) ? params.order[0] : params.order;
  // Only an ObjectId-shaped value: it becomes a DOM id and a sign-in return path.
  const focusOrderId = rawOrder && /^[a-f0-9]{24}$/i.test(rawOrder) ? rawOrder : null;

  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) {
    // Her approval link: sign in, then come straight back to this delivery.
    if (focusOrderId) {
      redirect(
        `/auth/signin?callbackUrl=${encodeURIComponent(`/my-list/actions?order=${focusOrderId}`)}`,
      );
    }
    redirect("/my-list");
  }

  const [profile, overview] = await Promise.all([
    getOwnerProfileSummary(actor.userId),
    getRecipientActionsOverview(actor.userId),
  ]);

  return (
    <ActionsSectionClient
      initialProfile={profile}
      initialOverview={overview}
      topUpPaidNotice={topup === "paid"}
      focusOrderId={focusOrderId}
    />
  );
}
