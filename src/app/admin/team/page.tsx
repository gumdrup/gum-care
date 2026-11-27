import { forbidden, redirect } from "next/navigation";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { listLocationAdmins } from "@/lib/fulfilment/team";
import { listOpenCities } from "@/lib/location/cities";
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

  const [admins, openCities] = await Promise.all([
    listLocationAdmins(),
    listOpenCities(),
  ]);

  return (
    <TeamClient
      initialAdmins={admins}
      openCities={openCities.map((c) => ({ name: c.name, slug: c.slug }))}
    />
  );
}
