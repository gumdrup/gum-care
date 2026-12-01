import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
  type AuthenticatedActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import { listActiveCareCategories, type CareCategoryDto } from "@/lib/stores/categories";
import {
  decideProductPhoto,
  loadModerationView,
  setProductHidden,
  setShopPageHidden,
  type ModerationFilter,
  type ModerationView,
} from "@/lib/stores/moderation";
import { submitStoreProduct } from "@/lib/stores/products";
import { StoreServiceError } from "@/lib/stores/service";

/**
 * Product moderation for the control app (root, and location admins for their cities).
 * There is no approval step: products go live when stores add or import them. Admins work the
 * automatic photo check's queue and use the hide switch (a product, or a store's shop page).
 * Only Root adds a product for a store.
 */
export interface ProductReviewView extends ModerationView {
  categories: CareCategoryDto[];
}

export interface ProductReviewHandlerDeps {
  guard?: AuthGuardDeps;
  load?: (actor: AuthenticatedActor, query: ModerationQuery) => Promise<ProductReviewView>;
}

export interface ModerationQuery {
  filter?: ModerationFilter;
  cursor?: string | null;
  storeId?: string | null;
}

const productId = z.string().trim().min(1, "Pick a product.");

export const productReviewActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_hidden"), productId, hidden: z.boolean(), reason: z.string().trim().max(240).optional() }),
  z.object({ action: z.literal("photo"), productId, decision: z.enum(["show", "remove"]) }),
  z.object({ action: z.literal("shop_page"), storeId: z.string().trim().min(1), hidden: z.boolean() }),
  z.object({ action: z.literal("add_for_store"), product: z.unknown() }),
]);

function queryFrom(params: { filter?: unknown; cursor?: unknown; storeId?: unknown }): ModerationQuery {
  const filter = params.filter === "photos" || params.filter === "hidden" || params.filter === "live" ? params.filter : undefined;
  return {
    filter,
    cursor: typeof params.cursor === "string" && params.cursor ? params.cursor : null,
    storeId: typeof params.storeId === "string" && params.storeId ? params.storeId : null,
  };
}

async function loadView(actor: AuthenticatedActor, query: ModerationQuery): Promise<ProductReviewView> {
  const [view, categories] = await Promise.all([loadModerationView(actor, query), listActiveCareCategories()]);
  return { ...view, categories };
}

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof StoreServiceError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Check product details." }, { status: 400 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function handleGetProductReview(deps: ProductReviewHandlerDeps = {}, request?: Request): Promise<NextResponse> {
  try {
    const actor = await requireActor({ allowedRoles: ["root", "location_admin"] }, deps.guard);
    const params = request ? new URL(request.url).searchParams : null;
    const query = queryFrom({
      filter: params?.get("filter") ?? undefined,
      cursor: params?.get("cursor") ?? undefined,
      storeId: params?.get("storeId") ?? undefined,
    });
    return NextResponse.json(await (deps.load ?? loadView)(actor, query), { headers: noStore });
  } catch (error) {
    return errorResponse(error, "Could not load products right now.");
  }
}

export async function handlePostProductReview(request: Request, deps: ProductReviewHandlerDeps = {}): Promise<NextResponse> {
  try {
    const actor = await requireActor({ allowedRoles: ["root", "location_admin"] }, deps.guard);
    const body = (await request.json().catch(() => null)) as { viewFilter?: unknown; viewStoreId?: unknown } | null;
    const input = productReviewActionSchema.parse(body);
    let message: string;
    switch (input.action) {
      case "set_hidden":
        message = await setProductHidden(actor, input);
        break;
      case "photo":
        message = await decideProductPhoto(actor, input);
        break;
      case "shop_page":
        message = await setShopPageHidden(actor, input);
        break;
      case "add_for_store":
        if (actor.role !== "root") {
          return NextResponse.json({ error: "Only Root admins can add products for a store." }, { status: 403 });
        }
        await submitStoreProduct(input.product);
        message = "Product added. It's live now.";
        break;
    }
    return NextResponse.json(
      // The first page of whatever filter the admin is on.
      { message, ...(await (deps.load ?? loadView)(actor, queryFrom({ filter: body?.viewFilter, storeId: body?.viewStoreId }))) },
      { headers: noStore },
    );
  } catch (error) {
    return errorResponse(error, "Could not update the product right now.");
  }
}
