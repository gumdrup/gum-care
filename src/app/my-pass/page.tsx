import { redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export default async function MyPassRedirectPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/care-pass");
  }
  redirect("/my-list/care-pass");
}
