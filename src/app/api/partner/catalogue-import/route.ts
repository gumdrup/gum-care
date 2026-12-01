import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError, toAuthErrorResponse } from "@/lib/auth/guard";
import {
  applyCatalogueImport,
  getCatalogueImport,
  previewCatalogueImport,
} from "@/lib/catalogue-import/service";
import { requirePartnerStoreManager } from "@/lib/partner/auth";
import { StoreServiceError } from "@/lib/stores/service";

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof StoreServiceError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Check the file and try again." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/**
 * Catalogue import (managers only). Body: `{ storeId, action: "preview" | "apply", headers, rows,
 * mapping?, categoryChoices?, defaultCategoryId?, hideMissing? }`. The browser parses the
 * CSV/Excel file; everything is validated again here.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json().catch(() => null)) as { storeId?: unknown; action?: unknown } | null;
    const storeId = typeof body?.storeId === "string" ? body.storeId : undefined;
    const staff = await requirePartnerStoreManager(storeId);
    if (body?.action === "apply") {
      return NextResponse.json(await applyCatalogueImport(staff.activeStore.id, body, staff.actor.email), { headers: noStore });
    }
    if (body?.action === "preview") {
      return NextResponse.json(await previewCatalogueImport(staff.activeStore.id, body), { headers: noStore });
    }
    return NextResponse.json({ error: "Unknown import action." }, { status: 400 });
  } catch (error) {
    return errorResponse(error, "Could not import the catalogue right now.");
  }
}

/** `?storeId=&importId=`: progress of an import's image fetching. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const params = new URL(request.url).searchParams;
    const staff = await requirePartnerStoreManager(params.get("storeId")?.trim() || undefined);
    const status = await getCatalogueImport(staff.activeStore.id, params.get("importId") ?? "");
    if (!status) return NextResponse.json({ error: "Import not found." }, { status: 404 });
    return NextResponse.json(status, { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load the import right now.");
  }
}
