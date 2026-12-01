import { NextResponse } from "next/server";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import { requirePartnerStoreManager } from "@/lib/partner/auth";
import { getPartnerStoreLedger, pageStorePayments, pageStoreRedemptions } from "@/lib/reconciliation/service";

const noStore = { "Cache-Control": "no-store" };

/**
 * Payments received, redemptions and credit still owed for `?storeId=`. Managers only.
 * With `&list=redemptions|payments&cursor=`, returns just the next page of that list.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const params = new URL(request.url).searchParams;
    const staff = await requirePartnerStoreManager(params.get("storeId")?.trim() || undefined);
    const list = params.get("list");
    const cursor = params.get("cursor");
    if (list === "redemptions") {
      return NextResponse.json(await pageStoreRedemptions(staff.activeStore.id, cursor), { headers: noStore });
    }
    if (list === "payments") {
      return NextResponse.json(await pageStorePayments(staff.activeStore.id, cursor), { headers: noStore });
    }
    const ledger = await getPartnerStoreLedger(staff.activeStore.id);
    if (!ledger) return NextResponse.json({ error: "Store not found." }, { status: 404 });
    return NextResponse.json(ledger, { headers: noStore });
  } catch (error) {
    if (isAuthorizationError(error)) return toAuthErrorResponse(error);
    return NextResponse.json({ error: "Could not load your credit summary right now." }, { status: 500 });
  }
}
