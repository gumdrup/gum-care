import { NextResponse } from "next/server";
import { publishOrderChanged } from "@/lib/realtime/publish";
import { ZodError } from "zod";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";
import { runDeliveryAction } from "@/lib/partner/delivery-actions";
import {
  listPartnerDeliveriesForStore,
  pagePartnerCompletedDeliveries,
  PersonalShopperError,
} from "@/lib/personal-shopper/service";
import { TillSpendError } from "@/lib/personal-shopper/till-spend";

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof PersonalShopperError || error instanceof TillSpendError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Check the delivery details." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/**
 * Personal Shopper deliveries for `?storeId=` (staff of that store): every live order and
 * the newest delivered ones. With `&completedCursor=`, just the next page of delivered orders.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const params = new URL(request.url).searchParams;
    const staff = await requirePartnerStoreStaff(params.get("storeId")?.trim() || undefined);
    const completedCursor = params.get("completedCursor");
    if (completedCursor) {
      return NextResponse.json(await pagePartnerCompletedDeliveries(staff.activeStore.id, completedCursor), {
        headers: noStore,
      });
    }
    return NextResponse.json(await listPartnerDeliveriesForStore(staff.activeStore.id), { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load deliveries right now.");
  }
}

/**
 * Runs one delivery action (see deliveryActionSchema) for body `storeId`
 * and returns `{ message, deliveries }` with the refreshed list.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => null)) as { storeId?: unknown } | null;
    const storeId = typeof body?.storeId === "string" ? body.storeId : undefined;
    const staff = await requirePartnerStoreStaff(storeId);
    const message = await runDeliveryAction(body, staff.activeStore.id, staff.actor.email);
    const action = body as { orderId?: unknown; action?: unknown } | null;
    if (typeof action?.orderId === "string") {
      await publishOrderChanged(action.orderId, { tillSpend: action.action === "submit_till_spend" });
    }
    return NextResponse.json({ message, ...(await listPartnerDeliveriesForStore(staff.activeStore.id)) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not update the delivery right now.");
  }
}
