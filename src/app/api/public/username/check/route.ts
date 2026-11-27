import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";
import { validateUsername } from "@/lib/username/rules";

export async function GET(request: Request): Promise<NextResponse> {
  const decision = publicLookupLimiter.check(
    `username-check:${getClientIp(request.headers)}`,
  );
  if (!decision.allowed) {
    return NextResponse.json(
      {
        available: false,
        code: "RATE_LIMITED",
        error: "Too many username checks. Please wait a moment.",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(decision.retryAfterSeconds),
          "X-Robots-Tag": "noindex, nofollow",
        },
      },
    );
  }

  const url = new URL(request.url);
  const raw = url.searchParams.get("username") ?? "";
  const validation = validateUsername(raw);

  if (!validation.ok) {
    return NextResponse.json(
      {
        available: false,
        code: validation.code,
        error: validation.message,
      },
      { status: 200 },
    );
  }

  try {
    const db = await getDb();
    const { recipientProfiles } = getCollections(db);
    const existing = await recipientProfiles.findOne(
      { usernameNormalized: validation.usernameNormalized },
      { projection: { _id: 1 } },
    );

    if (existing) {
      return NextResponse.json(
        {
          available: false,
          normalized: validation.usernameNormalized,
          code: "USERNAME_TAKEN",
          error: "That username is already taken. Try another one.",
        },
        { status: 200 },
      );
    }

    return NextResponse.json(
      {
        available: true,
        normalized: validation.usernameNormalized,
      },
      { status: 200 },
    );
  } catch {
    return NextResponse.json(
      {
        available: false,
        error: "Could not check username availability right now.",
      },
      { status: 500 },
    );
  }
}
