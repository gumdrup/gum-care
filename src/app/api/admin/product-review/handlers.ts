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
import { listPartnerStores, StoreServiceError } from "@/lib/stores/service";

/**
 * Store product review for the control app. Root and support staff review;
 * only Root adds a product for a store (approved straight away).
 */
export interface ProductReviewView {
  products: StoreProductDto[];
  /** Just enough to pick a store when Root adds a product; no bank or contact details. */
  stores: Array<{ id: string; displayName: string; city: string }>;
  categories: CareCategoryDto[];
}

export interface ProductReviewHandlerDeps {
  guard?: AuthGuardDeps;
  load?: () => Promise<ProductReviewView>;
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

async function loadProductReviewView(): Promise<ProductReviewView> {
  const [products, stores, categories] = await Promise.all([
    listStoreProductsForReview(),
    listPartnerStores(),
    listActiveCareCategories(),
  ]);
  return {
    products,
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
): Promise<NextResponse> {
  try {
    await requireActor(
      { allowedRoles: ["root", "location_admin"] },
      deps.guard,
    );
    return NextResponse.json(await (deps.load ?? loadProductReviewView)(), {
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
    const input = productReviewActionSchema.parse(
      await request.json().catch(() => null),
    );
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
      { message, ...(await (deps.load ?? loadProductReviewView)()) },
      { headers: noStore },
    );
  } catch (error) {
    return errorResponse(
      error,
      "Could not update the product review right now.",
    );
  }
}
