import { forbidden, redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { listLocationAdmins } from "@/lib/fulfilment/team";
import { TeamClient } from "./TeamClient";

export const dynamic = "force-dynamic";

export default async function AdminTeamPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin/team");
  }
  if (actor.role !== "root") {
    forbidden();
  }

  const admins = await listLocationAdmins();

  return <TeamClient initialAdmins={admins} />;
}
