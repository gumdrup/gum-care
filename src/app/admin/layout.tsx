import { forbidden, redirect } from "next/navigation";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { AdminShell } from "./AdminShell";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const actor = await getAuthenticatedActor();

  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin");
  }

  if (actor.role !== "root" && actor.role !== "location_admin") {
    forbidden();
  }

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <AdminShell
      role={actor.role}
      actorEmail={actor.email}
      signOutAction={handleSignOut}
    >
      {children}
    </AdminShell>
  );
}
