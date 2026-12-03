import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";
import { listStoreCataloguePage } from "@/lib/stores/products";
import { formatStoreDisplayName, storeAcceptsWalkIns } from "@/lib/stores/service";

const noStore = { "Cache-Control": "no-store" };

/**
 * Paginated, searchable, category-filterable product list for one active partner store.
 * Loaded on demand when a user opens a store during onboarding or in My Basket.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ storeId: string }> },
): Promise<NextResponse> {
  const decision = publicLookupLimiter.check(`store-products:${getClientIp(request.headers)}`);
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many catalogue requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(decision.retryAfterSeconds), ...noStore } },
    );
  }

  const { storeId } = await context.params;
  if (!ObjectId.isValid(storeId)) {
    return NextResponse.json({ error: "Store not found." }, { status: 404, headers: noStore });
  }

  const { partnerStores } = getCollections(await getDb());
  const store = await partnerStores.findOne(
    { _id: new ObjectId(storeId), status: "active" },
    { projection: { name: 1, branchName: 1, area: 1, city: 1, acceptsWalkIns: 1, isInternal: 1, nationwide: 1 } },
  );
  if (!store) {
    return NextResponse.json({ error: "Store not found." }, { status: 404, headers: noStore });
  }

  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.slice(0, 100) ?? "";
  const categoryId = url.searchParams.get("category")?.trim() ?? "";
  const rawPage = Number(url.searchParams.get("page") ?? "1");
  const rawLimit = Number(url.searchParams.get("limit") ?? "24");

  const result = await listStoreCataloguePage({
    storeId,
    q,
    categoryId: categoryId || null,
    page: Number.isFinite(rawPage) ? rawPage : 1,
    limit: Number.isFinite(rawLimit) ? rawLimit : 24,
  });

  return NextResponse.json(
    {
      store: {
        id: storeId,
        displayName: formatStoreDisplayName(store.name, store.branchName),
        area: store.area,
        city: store.city,
        acceptsWalkIns: storeAcceptsWalkIns(store),
        isInternal: Boolean(store.isInternal),
        nationwide: Boolean(store.nationwide),
      },
      ...result,
    },
    { headers: noStore },
  );
}
