import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getOwnerHistory } from "@/lib/records/service";
import { HistoryClient } from "./HistoryClient";

export const dynamic = "force-dynamic";

export default async function MyListHistoryPage() {
  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/history");
  }

  const history = await getOwnerHistory(actor.userId);
  return <HistoryClient initialHistory={history} />;
}
