import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import { requirePartnerStoreSetupAccess } from "@/lib/partner/auth";
import { buildSetupView, runSetupAction } from "@/lib/partner/setup-actions";
import { publishStoreChanged } from "@/lib/realtime/publish";
import { StoreServiceError } from "@/lib/stores/service";

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof StoreServiceError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Check your details." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/**
 * Setup / bank / address details for the store this manager runs (`?storeId=`
 * picks one; otherwise their first). Works before the store is active.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const requestedStoreId = new URL(request.url).searchParams.get("storeId")?.trim() || undefined;
    const { store } = await requirePartnerStoreSetupAccess(requestedStoreId);
    return NextResponse.json(await buildSetupView(store), { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load your store details right now.");
  }
}

/**
 * Runs one setup action (see setupActionSchema) for body `storeId` and returns
 * its result with the refreshed view: `{ result, view }`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => null)) as { storeId?: unknown } | null;
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    if (!storeId) return NextResponse.json({ error: "Pick a store." }, { status: 400 });
    const { actor } = await requirePartnerStoreSetupAccess(storeId);
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip")?.trim() ||
      null;
    const userAgent = request.headers.get("user-agent")?.trim().slice(0, 300) || null;
    const result = await runSetupAction(body, storeId, {
      email: actor.email,
      isRoot: actor.role === "root",
      ip,
      userAgent,
    });
    // Re-read: the action may have changed status, bank or address.
    const { store } = await requirePartnerStoreSetupAccess(storeId);
    if (
      result.action === "complete_setup" ||
      result.action === "request_bank_change" ||
      result.action === "update_address" ||
      result.action === "set_walk_ins" ||
      result.action === "confirm_deliveries" ||
      result.action === "set_interstate_fee" ||
      result.action === "accept_merchant_agreement"
    ) {
      await publishStoreChanged(storeId, store.status, result.action);
    }
    return NextResponse.json({ result, view: await buildSetupView(store) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not save your store details right now.");
  }
}
