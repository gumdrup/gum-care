import { NextResponse } from "next/server";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";
import { getShopPage } from "@/lib/stores/shop-page";

const noStore = { "Cache-Control": "no-store" };

/**
 * Paginated, searchable, category-filterable catalogue for a public store page (/s/<slug>).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  const decision = publicLookupLimiter.check(`shop-products:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(decision.retryAfterSeconds), ...noStore } },
    );
  }

  const { slug } = await context.params;
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.slice(0, 100) ?? "";
  const categoryId = url.searchParams.get("category")?.trim() ?? "";
  const rawPage = Number(url.searchParams.get("page") ?? "1");
  const rawLimit = Number(url.searchParams.get("limit") ?? "24");

  const page = await getShopPage(slug, {
    q,
    categoryId: categoryId || null,
    page: Number.isFinite(rawPage) ? rawPage : 1,
    limit: Number.isFinite(rawLimit) ? rawLimit : 24,
  });

  if (!page) {
    return NextResponse.json({ error: "Store not found." }, { status: 404, headers: noStore });
  }

  return NextResponse.json(
    {
      products: page.products,
      totalProducts: page.totalProducts,
      page: page.page,
      limit: page.limit,
      hasMore: page.hasMore,
      categories: page.categories,
    },
    { headers: noStore },
  );
}
