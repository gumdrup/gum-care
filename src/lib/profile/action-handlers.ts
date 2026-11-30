import { selectListStore } from "@/lib/lists/store-pin";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  claimOrChangeUsername,
  getOwnerProfileSummary,
  ProfileDomainError,
  saveAccountDetails,
  saveBasketFundingPreferences,
  saveCityAndAddress,
  saveCycleDetails,
  saveWishlistSelection,
  type ProfileServiceDeps,
  type ProfileSummaryForOwner,
  type SaveCityAddressResult,
  type WishlistSelectionInput,
} from "./service";
import type {
  BasketFundingMode,
  RecipientLocationRecord,
} from "@/lib/db/collections";

export type OwnerActionResult<T extends object = object> =
  | ({ ok: true; profile: ProfileSummaryForOwner } & T)
  | { ok: false; status: number; error: string };

function mapError(error: unknown): { ok: false; status: number; error: string } {
  if (isAuthorizationError(error)) {
    return { ok: false, status: error.status, error: error.message };
  }
  if (error instanceof ProfileDomainError) {
    return { ok: false, status: error.status, error: error.message };
  }
  if (error instanceof ZodError) {
    return {
      ok: false,
      status: 400,
      error: error.issues[0]?.message ?? "Please check your details and try again.",
    };
  }
  return {
    ok: false,
    status: 500,
    error: "Something went wrong. Please try again.",
  };
}

export async function runSaveAccountAction(
  input: { name: string; phone: string },
  deps: { auth?: AuthGuardDeps; profile?: ProfileServiceDeps } = {},
): Promise<OwnerActionResult> {
  try {
    const actor = await requireActor({}, deps.auth);
    await saveAccountDetails(actor.userId, input, deps.profile);
    const profile = await getOwnerProfileSummary(actor.userId, deps.profile);
    if (!deps.profile?.store) revalidatePath("/my-list", "layout");
    return { ok: true, profile };
  } catch (error) {
    return mapError(error);
  }
}

export async function runClaimUsernameAction(
  username: string,
  deps: { auth?: AuthGuardDeps; profile?: ProfileServiceDeps } = {},
): Promise<OwnerActionResult<{ previousUsername: string | null }>> {
  try {
    const actor = await requireActor({}, deps.auth);
    const result = await claimOrChangeUsername(
      actor.userId,
      username,
      deps.profile,
    );
    const profile = await getOwnerProfileSummary(actor.userId, deps.profile);
    if (!deps.profile?.store) revalidatePath("/my-list", "layout");
    return { ok: true, profile, previousUsername: result.previousUsername };
  } catch (error) {
    return mapError(error);
  }
}

export async function runSaveCycleAction(
  input: {
    lastPeriodStartDate: string;
    cycleLengthDays: number;
    restockIntervalCycles?: 1 | 2 | 3;
  },
  deps: { auth?: AuthGuardDeps; profile?: ProfileServiceDeps } = {},
): Promise<OwnerActionResult> {
  try {
    const actor = await requireActor({}, deps.auth);
    await saveCycleDetails(actor.userId, input, deps.profile);
    const profile = await getOwnerProfileSummary(actor.userId, deps.profile);
    if (!deps.profile?.store) revalidatePath("/my-list", "layout");
    return { ok: true, profile };
  } catch (error) {
    return mapError(error);
  }
}

export async function runSaveCityAddressAction(
  input: {
    city?: string;
    street?: string;
    area?: string;
    landmark?: string;
    deliveryNote?: string;
    location?: RecipientLocationRecord | null;
  },
  deps: { auth?: AuthGuardDeps; profile?: ProfileServiceDeps } = {},
): Promise<OwnerActionResult<{ cityResult: SaveCityAddressResult }>> {
  try {
    const actor = await requireActor({}, deps.auth);
    const cityResult = await saveCityAndAddress(
      actor.userId,
      actor.email,
      input,
      deps.profile,
    );
    const profile = await getOwnerProfileSummary(actor.userId, deps.profile);
    if (!deps.profile?.store) revalidatePath("/my-list", "layout");
    return { ok: true, profile, cityResult };
  } catch (error) {
    return mapError(error);
  }
}

export async function runSaveWishlistAction(
  selections: WishlistSelectionInput[],
  deps: { auth?: AuthGuardDeps; profile?: ProfileServiceDeps } = {},
): Promise<OwnerActionResult> {
  try {
    const actor = await requireActor({}, deps.auth);
    await saveWishlistSelection(actor.userId, selections, deps.profile);
    const profile = await getOwnerProfileSummary(actor.userId, deps.profile);
    if (!deps.profile?.store) revalidatePath("/my-list", "layout");
    return { ok: true, profile };
  } catch (error) {
    return mapError(error);
  }
}

export async function runSaveBasketFundingAction(
  input: {
    fundingMode: BasketFundingMode;
    selfBuyReminderOptedIn?: boolean;
  },
  deps: { auth?: AuthGuardDeps; profile?: ProfileServiceDeps } = {},
): Promise<OwnerActionResult> {
  try {
    const actor = await requireActor({}, deps.auth);
    await saveBasketFundingPreferences(actor.userId, input, deps.profile);
    const profile = await getOwnerProfileSummary(actor.userId, deps.profile);
    if (!deps.profile?.store) {
      revalidatePath("/my-list", "layout");
    }
    return { ok: true, profile };
  } catch (error) {
    return mapError(error);
  }
}

export interface OnboardingDraftPayload {
  name: string;
  phone: string;
  username: string;
  city: string;
  area: string;
  street: string;
  landmark?: string;
  deliveryNote?: string;
  location?: RecipientLocationRecord | null;
  lastPeriodStartDate: string;
  cycleLengthDays: number;
  restockIntervalCycles?: 1 | 2 | 3;
  productIds: string[];
  wishlistItems?: Array<{
    productId: string;
    quantity?: number;
    brandId?: string | null;
    storeId?: string | null;
    storeName?: string | null;
  }>;
  basketFundingMode?: BasketFundingMode;
  selfBuyReminderOptedIn?: boolean;
}

export async function runCompleteOnboardingAction(
  draft: OnboardingDraftPayload,
  deps: {
    auth?: AuthGuardDeps;
    profile?: ProfileServiceDeps;
    selectListStore?: typeof selectListStore;
  } = {},
): Promise<OwnerActionResult> {
  try {
    const actor = await requireActor({}, deps.auth);

    await saveAccountDetails(
      actor.userId,
      { name: draft.name, phone: draft.phone },
      deps.profile,
    );
    await claimOrChangeUsername(actor.userId, draft.username, deps.profile);
    await saveCycleDetails(
      actor.userId,
      {
        lastPeriodStartDate: draft.lastPeriodStartDate,
        cycleLengthDays: draft.cycleLengthDays,
        restockIntervalCycles: draft.restockIntervalCycles,
      },
      deps.profile,
    );
    const cityResult = await saveCityAndAddress(
      actor.userId,
      actor.email,
      {
        city: draft.city || draft.location?.city,
        area: draft.area || draft.location?.area,
        street: draft.street || draft.location?.formattedAddress,
        landmark: draft.landmark,
        deliveryNote: draft.deliveryNote,
        location: draft.location ?? null,
      },
      deps.profile,
    );

    const initialSelections: WishlistSelectionInput[] =
      draft.wishlistItems && draft.wishlistItems.length > 0
        ? draft.wishlistItems
        : draft.productIds;
    if (cityResult.status === "open" && initialSelections.length > 0) {
      // Her list is pinned to one store: use the store most of her picks came from,
      // and keep only that store's items.
      const counts = new Map<string, number>();
      for (const item of draft.wishlistItems ?? []) {
        if (item.storeId) counts.set(item.storeId, (counts.get(item.storeId) ?? 0) + 1);
      }
      const pinned = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      if (pinned) {
        await (deps.selectListStore ?? selectListStore)(actor.userId, { storeId: pinned, confirmDropUnstocked: true });
        const sameStore = (draft.wishlistItems ?? []).filter((item) => item.storeId === pinned);
        await saveWishlistSelection(actor.userId, sameStore, deps.profile);
      }
    }

    await saveBasketFundingPreferences(
      actor.userId,
      {
        fundingMode: draft.basketFundingMode ?? "friends_family",
        selfBuyReminderOptedIn:
          draft.basketFundingMode === "me" || draft.basketFundingMode === "both"
            ? Boolean(draft.selfBuyReminderOptedIn)
            : false,
      },
      deps.profile,
    );

    const profile = await getOwnerProfileSummary(actor.userId, deps.profile);
    if (!deps.profile?.store) revalidatePath("/my-list", "layout");
    return { ok: true, profile };
  } catch (error) {
    return mapError(error);
  }
}
