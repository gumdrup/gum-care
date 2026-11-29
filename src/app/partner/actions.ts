"use server";

import { ZodError } from "zod";
import { isAuthorizationError } from "@/lib/auth/guard";
import {
  mirrorExternalProductImageUrl,
  ProductImageError,
} from "@/lib/media/product-image";
import {
  requirePartnerStoreManager,
  requirePartnerStoreStaff,
} from "@/lib/partner/auth";
import {
  advancePersonalShopperOrderStatus,
  attachTillRedemptionToDelivery,
  claimPersonalShopperOrder,
  listPartnerDeliveriesForStore,
  PersonalShopperError,
  requestRiderFareAdjustment,
  type PartnerDeliveryOrderDto,
} from "@/lib/personal-shopper/service";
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

export type PartnerDeliveryActionResult =
  | { ok: true; deliveries: PartnerDeliveryOrderDto[]; message: string }
  | { ok: false; error: string };

function mapError(error: unknown, fallback: string): { ok: false; error: string } {
  if (isAuthorizationError(error)) {
    return { ok: false, error: error.message };
  }
  if (
    error instanceof StoreServiceError ||
    error instanceof PersonalShopperError ||
    error instanceof ProductImageError
  ) {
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
    const staff = await requirePartnerStoreManager(input.storeId);
    const rawPhotoUrl = (input.photoUrl ?? "").trim();
    const safePhotoUrl = rawPhotoUrl
      ? await mirrorExternalProductImageUrl({
          storeId: staff.activeStore.id,
          url: rawPhotoUrl,
        })
      : "";
    await submitStoreProduct(
      {
        storeId: staff.activeStore.id,
        categoryId: input.categoryId,
        name: input.name,
        description: input.description,
        brandName: input.brandName ?? null,
        photoUrl: safePhotoUrl,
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
    const staff = await requirePartnerStoreManager(input.storeId);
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
    const staff = await requirePartnerStoreManager(input.storeId);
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

export async function refreshPartnerDeliveriesAction(input: {
  storeId: string;
}): Promise<PartnerDeliveryActionResult> {
  try {
    const staff = await requirePartnerStoreStaff(input.storeId);
    const deliveries = await listPartnerDeliveriesForStore(staff.activeStore.id);
    return { ok: true, deliveries, message: "Deliveries refreshed." };
  } catch (error) {
    return mapError(error, "Could not refresh deliveries right now.");
  }
}

export async function claimPartnerDeliveryAction(input: {
  storeId: string;
  orderId: string;
}): Promise<PartnerDeliveryActionResult> {
  try {
    const staff = await requirePartnerStoreStaff(input.storeId);
    await claimPersonalShopperOrder(
      input.orderId,
      staff.activeStore.id,
      staff.actor.email,
    );
    const deliveries = await listPartnerDeliveriesForStore(staff.activeStore.id);
    return {
      ok: true,
      deliveries,
      message:
        "Order claimed! Contact the customer to confirm drop-off address and any item preferences.",
    };
  } catch (error) {
    return mapError(error, "Could not claim delivery right now.");
  }
}

export async function advancePartnerDeliveryStatusAction(input: {
  storeId: string;
  orderId: string;
  nextStatus: "shopping" | "out_for_delivery" | "delivered";
  tillReceiptPhotoUrl?: string | null;
}): Promise<PartnerDeliveryActionResult> {
  try {
    const staff = await requirePartnerStoreStaff(input.storeId);
    await advancePersonalShopperOrderStatus(
      {
        orderId: input.orderId,
        nextStatus: input.nextStatus,
        tillReceiptPhotoUrl: input.tillReceiptPhotoUrl ?? undefined,
      },
      staff.activeStore.id,
    );
    const deliveries = await listPartnerDeliveriesForStore(staff.activeStore.id);
    const labelMap = {
      shopping: "Marked as shopping in store.",
      out_for_delivery: "Marked as out for delivery.",
      delivered:
        "Marked delivered! Concierge fee and delivery allowance are now queued in Store Payouts.",
    } as const;
    return {
      ok: true,
      deliveries,
      message: labelMap[input.nextStatus],
    };
  } catch (error) {
    return mapError(error, "Could not update delivery status right now.");
  }
}

export async function attachPartnerDeliveryRedemptionAction(input: {
  storeId: string;
  orderId: string;
  redemptionId: string;
  tillAmountKobo: number;
  tillReceiptPhotoUrl?: string | null;
}): Promise<PartnerDeliveryActionResult> {
  try {
    const staff = await requirePartnerStoreStaff(input.storeId);
    await attachTillRedemptionToDelivery(
      {
        orderId: input.orderId,
        redemptionId: input.redemptionId,
        tillAmountKobo: input.tillAmountKobo,
        tillReceiptPhotoUrl: input.tillReceiptPhotoUrl ?? undefined,
      },
      staff.activeStore.id,
    );
    const deliveries = await listPartnerDeliveriesForStore(staff.activeStore.id);
    return {
      ok: true,
      deliveries,
      message: "Till spend verified and linked to this delivery.",
    };
  } catch (error) {
    return mapError(error, "Could not attach till verification right now.");
  }
}

export async function requestPartnerRiderAdjustmentAction(input: {
  storeId: string;
  orderId: string;
  actualFareKobo: number;
  receiptPhotoUrl: string;
  note?: string | null;
}): Promise<PartnerDeliveryActionResult> {
  try {
    const staff = await requirePartnerStoreStaff(input.storeId);
    await requestRiderFareAdjustment(
      {
        orderId: input.orderId,
        actualFareKobo: input.actualFareKobo,
        receiptPhotoUrl: input.receiptPhotoUrl,
        note: input.note ?? undefined,
      },
      staff.activeStore.id,
      staff.actor.email,
    );
    const deliveries = await listPartnerDeliveriesForStore(staff.activeStore.id);
    return {
      ok: true,
      deliveries,
      message:
        "Rider fare adjustment submitted with receipt — Gumdrup finance will review before payout.",
    };
  } catch (error) {
    return mapError(error, "Could not submit rider fare adjustment right now.");
  }
}
