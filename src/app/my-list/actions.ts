"use server";

import { revalidatePath } from "next/cache";
import {
  ListStoreError,
  selectListStore,
  type SelectListStoreResult,
} from "@/lib/lists/store-pin";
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
  lastPeriodStartDate: string;
  cycleLengthDays: number;
  restockIntervalCycles?: 1 | 2 | 3;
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

export async function saveWishlistAction(selections: WishlistSelectionInput[]) {
  return runSaveWishlistAction(selections);
}

/** Picks or changes the one store her list is pinned to. */
export async function selectListStoreAction(input: { storeId: string; confirmDropUnstocked?: boolean }): Promise<
  | { ok: true; result: SelectListStoreResult; profile: ProfileSummaryForOwner }
  | { ok: false; error: string }
> {
  try {
    const actor = await requireActor();
    const result = await selectListStore(actor.userId, input);
    revalidatePath("/my-list");
    return { ok: true, result, profile: await getOwnerProfileSummary(actor.userId) };
  } catch (error) {
    if (isAuthorizationError(error) || error instanceof ListStoreError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not change your store right now." };
  }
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
