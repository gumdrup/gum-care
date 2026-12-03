import type { ReactNode } from "react";
import { signOut } from "@/lib/auth/config";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { getRecipientActionsOverview } from "@/lib/personal-shopper/service";
import { isProfileReadyForDelivery } from "@/lib/profile/service";
import { getSettings } from "@/lib/settings/service";
import { OwnerWorkspaceShell } from "./OwnerWorkspaceShell";
import { getControlAppUrl } from "@/lib/env";

export const dynamic = "force-dynamic";

async function loadOwnerShellSummary(userId: string) {
  const db = await getDb();
  const { recipientProfiles, wishlists } = getCollections(db);
  const [profile, wishlist, settings, actionsOverview] = await Promise.all([
    recipientProfiles.findOne(
      { userId },
      {
        projection: {
          name: 1,
          phone: 1,
          city: 1,
          citySlug: 1,
          zone: 1,
          address: 1,
          waitlistedCity: 1,
          restockDate: 1,
          accountStatus: 1,
          dormancyNudgedAt: 1,
        },
      },
    ),
    wishlists.findOne({ userId }, { projection: { items: 1 } }),
    getSettings(),
    getRecipientActionsOverview(userId).catch(() => null),
  ]);

  const itemCount = wishlist?.items?.length ?? 0;
  return {
    userName: profile?.name ?? "",
    readyForSelfBuy: profile ? isProfileReadyForDelivery(profile) : false,
    basketCountLabel: `${itemCount}/${settings.itemsPerList}`,
    pendingActionsCount: actionsOverview?.pendingActionCount ?? 0,
    accountStatus: profile?.accountStatus ?? "active",
    dormancyNudged: Boolean(profile?.dormancyNudgedAt),
  };
}

export default async function MyListLayout({
  children,
}: {
  children: ReactNode;
}) {
  const actor = await getAuthenticatedActor().catch(() => null);

  if (!actor) {
    return <>{children}</>;
  }

  const shell = await loadOwnerShellSummary(actor.userId);

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <OwnerWorkspaceShell
      userName={shell.userName}
      userEmail={actor.email}
      isAdmin={actor.role === "root" || actor.role === "location_admin"}
      adminUrl={getControlAppUrl()}
      readyForSelfBuy={shell.readyForSelfBuy}
      basketCountLabel={shell.basketCountLabel}
      pendingActionsCount={shell.pendingActionsCount}
      accountStatus={shell.accountStatus}
      dormancyNudged={shell.dormancyNudged}
      signOutAction={handleSignOut}
    >
      {children}
    </OwnerWorkspaceShell>
  );
}
