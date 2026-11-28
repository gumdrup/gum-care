"use server";

import type {
  BasketFundingMode,
  RecipientLocationRecord,
} from "@/lib/db/collections";
import type { WishlistSelectionInput } from "@/lib/profile/service";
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

export async function saveBasketFundingAction(input: {
  fundingMode: BasketFundingMode;
  selfBuyReminderOptedIn?: boolean;
}) {
  return runSaveBasketFundingAction(input);
}

export async function completeOnboardingAction(draft: OnboardingDraftPayload) {
  return runCompleteOnboardingAction(draft);
}
