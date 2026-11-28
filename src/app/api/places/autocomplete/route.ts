import { NextResponse } from "next/server";
import { autocompletePlaces } from "@/lib/location/places";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";

export async function GET(request: Request): Promise<NextResponse> {
  const decision = publicLookupLimiter.check(
    `places-ac:${getClientIp(request.headers)}`,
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
  const query = url.searchParams.get("q") ?? "";
  const rawMode = url.searchParams.get("mode");
  const mode = rawMode === "store" ? "store" : "location";
  const rawLat = url.searchParams.get("lat");
  const rawLng = url.searchParams.get("lng");
  const biasLat = rawLat !== null ? Number(rawLat) : null;
  const biasLng = rawLng !== null ? Number(rawLng) : null;

  const suggestions = await autocompletePlaces(query, {
    mode,
    biasLat: biasLat !== null && Number.isFinite(biasLat) ? biasLat : null,
    biasLng: biasLng !== null && Number.isFinite(biasLng) ? biasLng : null,
  });
  return NextResponse.json({ suggestions });
}
