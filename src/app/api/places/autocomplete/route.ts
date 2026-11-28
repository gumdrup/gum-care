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
  const suggestions = await autocompletePlaces(query);
  return NextResponse.json({ suggestions });
}
