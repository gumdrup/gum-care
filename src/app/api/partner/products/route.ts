import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import { ProductImageError } from "@/lib/media/product-image";
import { requirePartnerStoreManager, requirePartnerStoreStaff, type PartnerStaffContext } from "@/lib/partner/auth";
import { runProductAction } from "@/lib/partner/product-actions";
import { listActiveCareCategories } from "@/lib/stores/categories";
import {
  pageArchivedStoreProducts,
  pageCurrentStoreProducts,
  type PartnerProductStockFilter,
} from "@/lib/stores/products";
import { StoreServiceError } from "@/lib/stores/service";

const noStore = { "Cache-Control": "no-store" };

interface ProductListQuery {
  q?: string | null;
  categoryId?: string | null;
  stock?: PartnerProductStockFilter | null;
  page?: number;
  limit?: number;
}

function parseStock(raw: unknown): PartnerProductStockFilter {
  return raw === "in_stock" || raw === "out_of_stock" || raw === "no_photo" ? raw : "all";
}

async function loadProductsView(staff: PartnerStaffContext, query: ProductListQuery = {}) {
  const [categories, current] = await Promise.all([
    listActiveCareCategories(),
    pageCurrentStoreProducts({
      storeId: staff.activeStore.id,
      q: query.q,
      categoryId: query.categoryId,
      stock: query.stock,
      page: query.page,
      limit: query.limit,
    }),
  ]);
  return {
    isManager: staff.isManager,
    categories,
    /** One page of the store's current catalogue (active, not rejected). */
    products: current.products,
    total: current.total,
    totalCurrent: current.totalCurrent,
    page: current.page,
    limit: current.limit,
    hasMore: current.hasMore,
    /** Deactivated or rejected products, loaded in pages with `?list=archive`. */
    archivedCount: current.archivedCount,
    liveShopCount: current.liveShopCount,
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

/** The store's catalogue and care categories for `?storeId=` (any staff). Supports q, category, stock, page, limit. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const params = new URL(request.url).searchParams;
    const staff = await requirePartnerStoreStaff(params.get("storeId")?.trim() || undefined);
    if (params.get("list") === "archive") {
      return NextResponse.json(await pageArchivedStoreProducts(staff.activeStore.id, params.get("cursor")), {
        headers: noStore,
      });
    }
    const rawPage = Number(params.get("page") ?? "1");
    const rawLimit = Number(params.get("limit") ?? "25");
    return NextResponse.json(
      await loadProductsView(staff, {
        q: params.get("q")?.slice(0, 100) ?? "",
        categoryId: params.get("category")?.trim() || null,
        stock: parseStock(params.get("stock")),
        page: Number.isFinite(rawPage) ? rawPage : 1,
        limit: Number.isFinite(rawLimit) ? rawLimit : 25,
      }),
      { headers: noStore },
    );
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
    const body = (await request.json().catch(() => null)) as {
      storeId?: unknown;
      filter?: { q?: unknown; categoryId?: unknown; stock?: unknown; limit?: unknown };
    } | null;
    const storeId = typeof body?.storeId === "string" ? body.storeId : undefined;
    const staff = await requirePartnerStoreManager(storeId);
    const message = await runProductAction(body, staff.activeStore.id);
    const f = body?.filter;
    const rawLimit = typeof f?.limit === "number" && Number.isFinite(f.limit) ? f.limit : 25;
    return NextResponse.json(
      {
        message,
        ...(await loadProductsView(staff, {
          q: typeof f?.q === "string" ? f.q.slice(0, 100) : "",
          categoryId: typeof f?.categoryId === "string" ? f.categoryId.trim() || null : null,
          stock: parseStock(f?.stock),
          page: 1,
          limit: rawLimit,
        })),
      },
      { headers: noStore },
    );
  } catch (error) {
    return errorResponse(error, "Could not update the product right now.");
  }
}
