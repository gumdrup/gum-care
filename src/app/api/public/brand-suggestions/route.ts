import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { submitBrandSuggestion } from "@/lib/catalogue/brand-suggestions";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";

export async function POST(request: Request): Promise<NextResponse> {
  const decision = publicLookupLimiter.check(
    `brand-suggest:${getClientIp(request.headers)}`,
  );
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many suggestions right now. Please try again in a moment." },
      {
        status: 429,
        headers: { "Retry-After": String(decision.retryAfterSeconds) },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const actor = await getAuthenticatedActor().catch(() => null);
    const result = await submitBrandSuggestion(body, actor?.userId ?? null);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Enter a valid brand name." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not submit brand suggestion right now." },
      { status: 500 },
    );
  }
}
