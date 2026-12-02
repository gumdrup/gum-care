"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import {
  BasketError,
  createBasket,
  deleteBasket,
  moveBasket,
  setBasketClosed,
  setBasketShopper,
  setBasketStore,
  updateBasket,
  type SetBasketStoreResult,
} from "@/lib/lists/baskets";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import type {
  BasketFundingMode,
  RecipientLocationRecord,
} from "@/lib/db/collections";
import {
  getOwnerProfileSummary,
  type ProfileSummaryForOwner,
  type WishlistSelectionInput,
} from "@/lib/profile/service";
import {
  confirmNoWhatsApp,
  sendWhatsAppVerificationCode,
  verifyWhatsAppCode,
  WhatsAppVerifyError,
} from "@/lib/profile/whatsapp-verify";
import {
  runClaimUsernameAction,
  runCompleteOnboardingAction,
  runSaveAccountAction,
  runSaveBasketFundingAction,
  runSaveCityAddressAction,
  runSaveCycleAction,
  runSaveWishlistAction,
  type OnboardingDraftPayload,
} from "@/lib/profile/action-handlers";

export async function saveAccountAction(input: {
  name: string;
  phone: string;
}) {
  return runSaveAccountAction(input);
}

export async function claimUsernameAction(username: string) {
  return runClaimUsernameAction(username);
}

export async function saveCycleAction(input: {
  restockDate: string;
  restockIntervalCycles?: 1 | 2;
  monthlyGoalKobo?: number | null;
}) {
  return runSaveCycleAction(input);
}

export async function saveCityAddressAction(input: {
  city?: string;
  street?: string;
  area?: string;
  landmark?: string;
  deliveryNote?: string;
  location?: RecipientLocationRecord | null;
}) {
  return runSaveCityAddressAction(input);
}

export async function saveWishlistAction(basketId: string, selections: WishlistSelectionInput[]) {
  return runSaveWishlistAction(basketId, selections);
}

export type BasketActionResult<T = undefined> =
  | { ok: true; value: T; profile: ProfileSummaryForOwner }
  | { ok: false; error: string };

async function basketAction<T>(task: (userId: string) => Promise<T>, fallback: string): Promise<BasketActionResult<T>> {
  try {
    const actor = await requireActor();
    const value = await task(actor.userId);
    revalidatePath("/my-list");
    return { ok: true, value, profile: await getOwnerProfileSummary(actor.userId) };
  } catch (error) {
    if (isAuthorizationError(error) || error instanceof BasketError) return { ok: false, error: error.message };
    if (error instanceof ZodError) return { ok: false, error: error.issues[0]?.message ?? fallback };
    return { ok: false, error: fallback };
  }
}

export async function createBasketAction(input: { name: string }) {
  return basketAction(async (userId) => {
    const basket = await createBasket(userId, { ...input, position: "top" });
    return { basketId: basket._id!.toHexString() };
  }, "Could not add the basket right now.");
}

export async function updateBasketAction(input: { basketId: string; name?: string; slug?: string }) {
  return basketAction(async (userId) => {
    await updateBasket(userId, input);
  }, "Could not save the basket right now.");
}

/** Picks or changes a basket's store (warns before dropping items the new store does not stock). */
export async function setBasketStoreAction(input: { basketId: string; storeId: string; confirmDropUnstocked?: boolean }) {
  return basketAction<SetBasketStoreResult>((userId) => setBasketStore(userId, input), "Could not change the store right now.");
}

/** Her "Allow a personal shopper" switch for one basket. */
export async function setBasketShopperAction(input: { basketId: string; allowShopper: boolean }) {
  return basketAction(async (userId) => {
    const actor = await requireActor();
    await setBasketShopper(userId, input, actor.email);
  }, "Could not update the personal shopper setting right now.");
}

export async function moveBasketAction(input: { basketId: string; direction: "up" | "down" }) {
  return basketAction(async (userId) => {
    await moveBasket(userId, input);
  }, "Could not reorder your baskets right now.");
}

export async function deleteBasketAction(basketId: string) {
  return basketAction((userId) => deleteBasket(userId, basketId), "Could not delete the basket right now.");
}

export async function setBasketClosedAction(basketId: string, closed: boolean) {
  return basketAction(async (userId) => {
    await setBasketClosed(userId, basketId, closed);
  }, "Could not update the basket right now.");
}

export async function saveBasketFundingAction(input: {
  fundingMode: BasketFundingMode;
  selfBuyReminderOptedIn?: boolean;
}) {
  return runSaveBasketFundingAction(input);
}

export async function completeOnboardingAction(draft: OnboardingDraftPayload) {
  return runCompleteOnboardingAction(draft);
}

export async function sendWhatsAppCodeAction(input: {
  phone: string;
}): Promise<
  | { ok: true; pendingPhone: string; devCode?: string }
  | { ok: false; error: string }
> {
  try {
    const actor = await requireActor();
    const res = await sendWhatsAppVerificationCode(actor.userId, input.phone);
    return {
      ok: true,
      pendingPhone: res.pendingPhone,
      devCode: res.devCode,
    };
  } catch (error) {
    if (isAuthorizationError(error) || error instanceof WhatsAppVerifyError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not send WhatsApp code right now." };
  }
}

export async function verifyWhatsAppCodeAction(input: {
  code: string;
}): Promise<
  | { ok: true; profile: ProfileSummaryForOwner }
  | { ok: false; error: string }
> {
  try {
    const actor = await requireActor();
    await verifyWhatsAppCode(actor.userId, input.code);
    const profile = await getOwnerProfileSummary(actor.userId);
    revalidatePath("/my-list", "layout");
    return { ok: true, profile };
  } catch (error) {
    if (isAuthorizationError(error) || error instanceof WhatsAppVerifyError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not verify WhatsApp code right now." };
  }
}

export async function confirmNoWhatsAppAction(): Promise<
  | { ok: true; profile: ProfileSummaryForOwner }
  | { ok: false; error: string }
> {
  try {
    const actor = await requireActor();
    await confirmNoWhatsApp(actor.userId);
    const profile = await getOwnerProfileSummary(actor.userId);
    revalidatePath("/my-list", "layout");
    return { ok: true, profile };
  } catch (error) {
    if (isAuthorizationError(error) || error instanceof WhatsAppVerifyError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not save WhatsApp preference right now." };
  }
}
