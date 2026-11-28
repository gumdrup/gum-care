import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export default async function MyListHistoryPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list?tab=history");
  }
  redirect("/my-list?tab=history");
}
