import { NextResponse } from "next/server";
import { resolvePlaceDetails } from "@/lib/location/places";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";

export async function GET(request: Request): Promise<NextResponse> {
  const decision = publicLookupLimiter.check(
    `places-det:${getClientIp(request.headers)}`,
  );
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many location lookups. Please pause a moment." },
      {
        status: 429,
        headers: { "Retry-After": String(decision.retryAfterSeconds) },
      },
    );
  }

  const url = new URL(request.url);
  const placeId = url.searchParams.get("placeId") ?? "";
  if (!placeId.trim()) {
    return NextResponse.json(
      { error: "placeId is required." },
      { status: 400 },
    );
  }

  const place = await resolvePlaceDetails(placeId);
  if (!place) {
    return NextResponse.json(
      { error: "Could not resolve that location." },
      { status: 404 },
    );
  }

  return NextResponse.json({ place });
}
