"use server";

import { ZodError } from "zod";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import {
  listStoreProductsForReview,
  reviewStoreProduct,
  submitStoreProduct,
  type StoreProductDto,
} from "@/lib/stores/products";
import { StoreServiceError } from "@/lib/stores/service";

export type ProductReviewActionResult =
  | { ok: true; products: StoreProductDto[] }
  | { ok: false; error: string };

export async function reviewStoreProductAction(
  productId: string,
  decision: "approved" | "rejected",
  rejectionReason?: string,
): Promise<ProductReviewActionResult> {
  try {
    await requireActor({ allowedRoles: ["root", "location_admin"] });
    await reviewStoreProduct({ productId, decision, rejectionReason });
    const products = await listStoreProductsForReview();
    return { ok: true, products };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    if (error instanceof StoreServiceError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not update product review." };
  }
}

export async function rootAddStoreProductAction(
  input: unknown,
): Promise<ProductReviewActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    await submitStoreProduct(input, { autoApprove: true });
    const products = await listStoreProductsForReview();
    return { ok: true, products };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    if (error instanceof StoreServiceError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof ZodError) {
      return {
        ok: false,
        error: error.issues[0]?.message ?? "Check product details.",
      };
    }
    return { ok: false, error: "Could not add store product." };
  }
}
