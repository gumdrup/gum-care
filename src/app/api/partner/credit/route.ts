import { NextResponse } from "next/server";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import { requirePartnerStoreManager } from "@/lib/partner/auth";
import { getPartnerStoreLedger } from "@/lib/reconciliation/service";

/** Payments received, redemptions and credit still owed for `?storeId=`. Managers only. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const requestedStoreId = new URL(request.url).searchParams.get("storeId")?.trim() || undefined;
    const staff = await requirePartnerStoreManager(requestedStoreId);
    const ledger = await getPartnerStoreLedger(staff.activeStore.id);
    if (!ledger) return NextResponse.json({ error: "Store not found." }, { status: 404 });
    return NextResponse.json(ledger, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (isAuthorizationError(error)) return toAuthErrorResponse(error);
    return NextResponse.json({ error: "Could not load your credit summary right now." }, { status: 500 });
  }
}
