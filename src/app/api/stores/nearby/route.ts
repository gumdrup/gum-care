import { NextResponse } from "next/server";
import { listActiveCareCategories } from "@/lib/stores/categories";
import { listApprovedProductsForStores } from "@/lib/stores/products";
import { findNearbyPartnerStores, StoreServiceError } from "@/lib/stores/service";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";

export async function GET(request: Request): Promise<NextResponse> {
  const decision = publicLookupLimiter.check(
    `stores-nearby:${getClientIp(request.headers)}`,
  );
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many store lookups. Please wait a moment." },
      {
        status: 429,
        headers: { "Retry-After": String(decision.retryAfterSeconds) },
      },
    );
  }

  const url = new URL(request.url);
  const lat = Number(url.searchParams.get("lat"));
  const lng = Number(url.searchParams.get("lng"));

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json(
      { error: "lat and lng query parameters are required." },
      { status: 400 },
    );
  }

  try {
    const [{ radiusKm, stores }, categories] = await Promise.all([
      findNearbyPartnerStores({ lat, lng }),
      listActiveCareCategories(),
    ]);
    const products = await listApprovedProductsForStores(
      stores.map((s) => s.id),
    );
    return NextResponse.json({ radiusKm, stores, categories, products });
  } catch (error) {
    if (error instanceof StoreServiceError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Could not load nearby partner stores." },
      { status: 500 },
    );
  }
}
