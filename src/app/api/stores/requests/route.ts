import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";
import { submitStoreRequest } from "@/lib/stores/service";

export async function POST(request: Request): Promise<NextResponse> {
  const decision = publicLookupLimiter.check(
    `store-req:${getClientIp(request.headers)}`,
  );
  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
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
    await submitStoreRequest(body, actor?.userId ?? null);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Please check the store details." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not save your store request right now." },
      { status: 500 },
    );
  }
}
