import { NextResponse } from "next/server";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import { requirePartnerStoreSetupAccess, requirePartnerStoreStaff } from "@/lib/partner/auth";
import { getPartnerDeliveryAlerts } from "@/lib/personal-shopper/service";

/**
 * Who is signed in to the store app, and which store they're working in.
 * `?storeId=` picks a store; an id they can't access falls back to their first store.
 * A manager whose store is still being set up gets `kind: "setup"` instead.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const requestedStoreId = new URL(request.url).searchParams.get("storeId")?.trim() || undefined;
  const noStore = { "Cache-Control": "no-store" };
  try {
    const staff = await requirePartnerStoreStaff(requestedStoreId).catch(async (error: unknown) => {
      if (requestedStoreId && isAuthorizationError(error) && error.status === 403) {
        return requirePartnerStoreStaff();
      }
      throw error;
    });
    const alerts = await getPartnerDeliveryAlerts(staff.activeStore.id).catch(() => ({ unclaimedCount: 0 }));
    return NextResponse.json(
      {
        kind: "staff",
        email: staff.actor.email,
        isRootAdmin: staff.actor.role === "root",
        isManager: staff.isManager,
        stores: staff.stores,
        activeStore: staff.activeStore,
        unclaimedDeliveries: alerts.unclaimedCount,
      },
      { headers: noStore },
    );
  } catch (error) {
    if (!isAuthorizationError(error)) {
      return NextResponse.json({ error: "Could not load your store right now." }, { status: 500 });
    }
    if (error.status === 401) return toAuthErrorResponse(error);
    const setup = await requirePartnerStoreSetupAccess().catch(() => null);
    if (setup) {
      return NextResponse.json(
        {
          kind: "setup",
          email: setup.actor.email,
          store: { name: setup.store.name, status: setup.store.status },
        },
        { headers: noStore },
      );
    }
    return toAuthErrorResponse(error);
  }
}
