import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getClientIp, publicLookupLimiter } from "@/lib/rate-limit";
import {
  listProductRequestsForUser,
  ProductRequestError,
  submitProductRequest,
} from "@/lib/stores/product-requests";

export async function GET(request: Request): Promise<NextResponse> {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const storeId = new URL(request.url).searchParams.get("storeId")?.trim() || null;
  const requests = await listProductRequestsForUser(actor.userId, storeId);
  return NextResponse.json({ requests }, { status: 200 });
}

export async function POST(request: Request): Promise<NextResponse> {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    return NextResponse.json({ error: "Please sign in to request a product." }, { status: 401 });
  }

  const limit = publicLookupLimiter.check(`prod-req:${actor.userId}:${getClientIp(request.headers)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many product requests right now. Please wait a minute and try again." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const created = await submitProductRequest(body, actor);
    return NextResponse.json({ ok: true, request: created }, { status: 201 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Check your product request details." },
        { status: 400 },
      );
    }
    if (error instanceof ProductRequestError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Could not submit your product request right now." },
      { status: 500 },
    );
  }
}
