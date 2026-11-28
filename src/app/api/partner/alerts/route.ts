import { NextResponse } from "next/server";
import { isAuthorizationError } from "@/lib/auth/guard";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";
import { getPartnerDeliveryAlerts } from "@/lib/personal-shopper/service";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const requestedStoreId = url.searchParams.get("storeId") ?? undefined;
    const staff = await requirePartnerStoreStaff(requestedStoreId);
    const alerts = await getPartnerDeliveryAlerts(staff.activeStore.id);
    return NextResponse.json(alerts, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: "Could not load store alerts right now." },
      { status: 500 },
    );
  }
}
