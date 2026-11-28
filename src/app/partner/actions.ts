"use server";

import { ZodError } from "zod";
import { isAuthorizationError } from "@/lib/auth/guard";
import { requirePartnerStoreStaff } from "@/lib/partner/auth";
import {
  deactivateStoreProduct,
  listStoreProductsForStore,
  submitStoreProduct,
  updateStoreProductPrice,
  type StoreProductDto,
} from "@/lib/stores/products";
import { StoreServiceError } from "@/lib/stores/service";

export type PartnerProductActionResult =
  | { ok: true; products: StoreProductDto[]; message: string }
  | { ok: false; error: string };

function mapError(error: unknown, fallback: string): { ok: false; error: string } {
  if (isAuthorizationError(error)) {
    return { ok: false, error: error.message };
  }
  if (error instanceof StoreServiceError) {
    return { ok: false, error: error.message };
  }
  if (error instanceof ZodError) {
    return { ok: false, error: error.issues[0]?.message ?? fallback };
  }
  return { ok: false, error: fallback };
}

export async function submitPartnerProductAction(input: {
  storeId: string;
  categoryId: string;
  name: string;
  description: string;
  brandName?: string | null;
  photoUrl?: string;
  priceKobo: number;
  replaceProductId?: string;
}): Promise<PartnerProductActionResult> {
  try {
    const staff = await requirePartnerStoreStaff(input.storeId);
    await submitStoreProduct(
      {
        storeId: staff.activeStore.id,
        categoryId: input.categoryId,
        name: input.name,
        description: input.description,
        brandName: input.brandName ?? null,
        photoUrl: input.photoUrl ?? "",
        priceKobo: input.priceKobo,
        replaceProductId: input.replaceProductId || undefined,
      },
      { autoApprove: false },
    );
    const products = await listStoreProductsForStore(staff.activeStore.id);
    return {
      ok: true,
      products,
      message: "Submitted for Gumdrup review. Once approved, it goes live immediately.",
    };
  } catch (error) {
    return mapError(error, "Could not submit product right now.");
  }
}

export async function updatePartnerProductPriceAction(input: {
  storeId: string;
  productId: string;
  priceKobo: number;
}): Promise<PartnerProductActionResult> {
  try {
    const staff = await requirePartnerStoreStaff(input.storeId);
    await updateStoreProductPrice({
      storeId: staff.activeStore.id,
      productId: input.productId,
      priceKobo: input.priceKobo,
    });
    const products = await listStoreProductsForStore(staff.activeStore.id);
    return {
      ok: true,
      products,
      message: "Shelf price updated immediately.",
    };
  } catch (error) {
    return mapError(error, "Could not update shelf price right now.");
  }
}

export async function deactivatePartnerProductAction(input: {
  storeId: string;
  productId: string;
}): Promise<PartnerProductActionResult> {
  try {
    const staff = await requirePartnerStoreStaff(input.storeId);
    await deactivateStoreProduct({
      storeId: staff.activeStore.id,
      productId: input.productId,
    });
    const products = await listStoreProductsForStore(staff.activeStore.id);
    return {
      ok: true,
      products,
      message: "Product deactivated and slot freed up.",
    };
  } catch (error) {
    return mapError(error, "Could not deactivate product right now.");
  }
}
