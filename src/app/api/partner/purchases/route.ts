import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";
import {
  getStorePurchases,
  pageStorePurchaseOrders,
  purchaseActionSchema,
  PurchasesError,
  setPurchaseOnHand,
  setPurchaseProductStatus,
} from "@/lib/partner/purchases";

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof PurchasesError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Check the details." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/**
 * Paid purchases at `?storeId=` (any staff), always scoped to that store's own baskets.
 * With `&productId=`, returns a page of that product's orders instead
 * (`&q=` searches first name or Care Pass code, `&offset=` pages).
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const params = new URL(request.url).searchParams;
    const staff = await requirePartnerStoreStaff(params.get("storeId")?.trim() || undefined);
    const productId = params.get("productId")?.trim();
    if (productId) {
      const page = await pageStorePurchaseOrders(staff.activeStore.id, productId, {
        q: params.get("q"),
        offset: Number(params.get("offset") ?? 0) || 0,
      });
      return NextResponse.json({ productId, ...page }, { headers: noStore });
    }
    return NextResponse.json(await getStorePurchases(staff.activeStore.id), { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load purchases right now.");
  }
}

/** One Purchases action (`set_status` or `set_on_hand`) for body `storeId`. Returns the refreshed view. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => null)) as { storeId?: unknown } | null;
    const storeId = typeof body?.storeId === "string" ? body.storeId : undefined;
    const staff = await requirePartnerStoreStaff(storeId);
    const action = purchaseActionSchema.parse(body);
    let message: string;
    if (action.action === "set_status") {
      const { notified } = await setPurchaseProductStatus(staff.activeStore.id, action.productId, action.status, staff.actor.email);
      message =
        action.status === "cannot_source"
          ? notified > 0
            ? `Marked as can't source. We emailed ${notified} ${notified === 1 ? "customer" : "customers"} so they can swap.`
            : "Marked as can't source."
          : "Status saved.";
    } else {
      await setPurchaseOnHand(staff.activeStore.id, action.productId, action.onHandQty, staff.actor.email);
      message = action.onHandQty === null ? "Stock on hand cleared." : "Stock on hand saved.";
    }
    return NextResponse.json({ message, ...(await getStorePurchases(staff.activeStore.id)) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not update purchases right now.");
  }
}
