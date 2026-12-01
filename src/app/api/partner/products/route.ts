import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import { ProductImageError } from "@/lib/media/product-image";
import { requirePartnerStoreManager, requirePartnerStoreStaff, type PartnerStaffContext } from "@/lib/partner/auth";
import { runProductAction } from "@/lib/partner/product-actions";
import { getSettings } from "@/lib/settings/service";
import { listActiveCareCategories } from "@/lib/stores/categories";
import { effectiveStoreSlotLimit, listCurrentStoreProducts, pageArchivedStoreProducts } from "@/lib/stores/products";
import { StoreServiceError } from "@/lib/stores/service";

const noStore = { "Cache-Control": "no-store" };

async function loadProductsView(staff: PartnerStaffContext) {
  const [settings, categories, current] = await Promise.all([
    getSettings(),
    listActiveCareCategories(),
    listCurrentStoreProducts(staff.activeStore.id),
  ]);
  return {
    isManager: staff.isManager,
    slotLimit: effectiveStoreSlotLimit(
      { maxProductSlotsOverride: staff.activeStore.maxProductSlotsOverride },
      settings,
    ),
    categories,
    /** Products using a slot (active, pending or approved): at most the slot limit. */
    products: current.products,
    /** Deactivated or rejected products, loaded in pages with `?list=archive`. */
    archivedCount: current.archivedCount,
  };
}

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof StoreServiceError || error instanceof ProductImageError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Check the product details." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/** The store's catalogue, care categories and slot limit for `?storeId=` (any staff). */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const params = new URL(request.url).searchParams;
    const staff = await requirePartnerStoreStaff(params.get("storeId")?.trim() || undefined);
    if (params.get("list") === "archive") {
      return NextResponse.json(await pageArchivedStoreProducts(staff.activeStore.id, params.get("cursor")), {
        headers: noStore,
      });
    }
    return NextResponse.json(await loadProductsView(staff), { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load store products right now.");
  }
}

/**
 * Runs one catalogue action (see productActionSchema) for body `storeId`.
 * Managers only. Returns `{ message, ...view }` with the refreshed catalogue.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => null)) as { storeId?: unknown } | null;
    const storeId = typeof body?.storeId === "string" ? body.storeId : undefined;
    const staff = await requirePartnerStoreManager(storeId);
    const message = await runProductAction(body, staff.activeStore.id);
    return NextResponse.json({ message, ...(await loadProductsView(staff)) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not update the product right now.");
  }
}
