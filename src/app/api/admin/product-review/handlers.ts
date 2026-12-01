import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  listActiveCareCategories,
  type CareCategoryDto,
} from "@/lib/stores/categories";
import {
  listStoreProductsForReview,
  reviewStoreProduct,
  submitStoreProduct,
  type StoreProductDto,
} from "@/lib/stores/products";
import type { StoreProductApprovalStatus } from "@/lib/db/collections";
import { listPartnerStores, StoreServiceError } from "@/lib/stores/service";

/**
 * Store product review for the control app. Root and support staff review;
 * only Root adds a product for a store (approved straight away).
 */
export interface ProductReviewView {
  /** One page of products in the requested status, newest first. */
  products: StoreProductDto[];
  nextCursor: string | null;
  counts: Record<StoreProductApprovalStatus, number> | null;
  /** Just enough to pick a store when Root adds a product; no bank or contact details. */
  stores: Array<{ id: string; displayName: string; city: string }>;
  categories: CareCategoryDto[];
}

export interface ProductReviewHandlerDeps {
  guard?: AuthGuardDeps;
  load?: (query: ReviewQuery) => Promise<ProductReviewView>;
}

export const productReviewActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("review"),
    productId: z.string().trim().min(1, "Pick a product."),
    decision: z.enum(["approved", "rejected"]),
    rejectionReason: z.string().trim().max(240).optional(),
  }),
  z.object({ action: z.literal("add_for_store"), product: z.unknown() }),
]);

/** `status` filters on the server ("all" or missing = every status); `cursor` asks for the next page. */
export interface ReviewQuery {
  status?: StoreProductApprovalStatus;
  cursor?: string | null;
}

function reviewQueryFrom(params: { status?: unknown; cursor?: unknown }): ReviewQuery {
  const status =
    params.status === "pending" || params.status === "approved" || params.status === "rejected" ? params.status : undefined;
  return { status, cursor: typeof params.cursor === "string" && params.cursor ? params.cursor : null };
}

async function loadProductReviewView(query: ReviewQuery): Promise<ProductReviewView> {
  const [page, stores, categories] = await Promise.all([
    listStoreProductsForReview(query.status, { cursor: query.cursor }),
    listPartnerStores(),
    listActiveCareCategories(),
  ]);
  return {
    products: page.products,
    nextCursor: page.nextCursor,
    counts: page.counts,
    stores: stores.map((s) => ({
      id: s.id,
      displayName: s.displayName,
      city: s.city,
    })),
    categories,
  };
}

const noStore = { "Cache-Control": "no-store" };

function errorResponse(error: unknown, fallback: string): NextResponse {
  if (isAuthorizationError(error)) return toAuthErrorResponse(error);
  if (error instanceof StoreServiceError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: error.issues[0]?.message ?? "Check product details." },
      { status: 400 },
    );
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function handleGetProductReview(
  deps: ProductReviewHandlerDeps = {},
  request?: Request,
): Promise<NextResponse> {
  try {
    await requireActor(
      { allowedRoles: ["root", "location_admin"] },
      deps.guard,
    );
    const params = request ? new URL(request.url).searchParams : null;
    const query = reviewQueryFrom({ status: params?.get("status") ?? undefined, cursor: params?.get("cursor") ?? undefined });
    return NextResponse.json(await (deps.load ?? loadProductReviewView)(query), {
      headers: noStore,
    });
  } catch (error) {
    return errorResponse(
      error,
      "Could not load products for review right now.",
    );
  }
}

export async function handlePostProductReview(
  request: Request,
  deps: ProductReviewHandlerDeps = {},
): Promise<NextResponse> {
  try {
    const actor = await requireActor(
      { allowedRoles: ["root", "location_admin"] },
      deps.guard,
    );
    const body = (await request.json().catch(() => null)) as { viewStatus?: unknown } | null;
    const input = productReviewActionSchema.parse(body);
    let message: string;
    if (input.action === "review") {
      await reviewStoreProduct({
        productId: input.productId,
        decision: input.decision,
        rejectionReason: input.rejectionReason,
      });
      message =
        input.decision === "approved"
          ? "Product approved and live for women around that store."
          : "Product rejected.";
    } else {
      if (actor.role !== "root") {
        return NextResponse.json(
          { error: "Only Root admins can add products for a store." },
          { status: 403 },
        );
      }
      await submitStoreProduct(input.product, { autoApprove: true });
      message = "Product added and approved.";
    }
    return NextResponse.json(
      // The first page of whatever filter the reviewer is on (`viewStatus`).
      { message, ...(await (deps.load ?? loadProductReviewView)(reviewQueryFrom({ status: body?.viewStatus }))) },
      { headers: noStore },
    );
  } catch (error) {
    return errorResponse(
      error,
      "Could not update the product review right now.",
    );
  }
}
