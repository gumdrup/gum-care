import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError, requireActor } from "@/lib/auth/guard";
import type { ProductRequestStatus } from "@/lib/db/collections";
import {
  listAdminProductRequests,
  ProductRequestError,
  resolveAdminProductRequest,
} from "@/lib/stores/product-requests";

const VALID_STATUSES = new Set<ProductRequestStatus | "all">([
  "open",
  "added",
  "declined",
  "all",
]);

export async function GET(request: Request): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root", "location_admin"] });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const url = new URL(request.url);
  const rawStatus = (url.searchParams.get("status")?.trim() ?? "open") as ProductRequestStatus | "all";
  const status: ProductRequestStatus | "all" = VALID_STATUSES.has(rawStatus) ? rawStatus : "open";
  const query = url.searchParams.get("q")?.trim() ?? "";

  const view = await listAdminProductRequests({ status, query });
  return NextResponse.json(view, { status: 200 });
}

export async function POST(request: Request): Promise<NextResponse> {
  let actor;
  try {
    actor = await requireActor({ allowedRoles: ["root", "location_admin"] });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const result = await resolveAdminProductRequest(body, actor.email);
    return NextResponse.json({ ok: true, ...result }, { status: 200 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Check the product details and try again." },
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
      { error: "Could not resolve that product request right now." },
      { status: 500 },
    );
  }
}
