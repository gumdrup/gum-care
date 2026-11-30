"use server";

import { ZodError } from "zod";
import { isAuthorizationError } from "@/lib/auth/guard";
import { requirePartnerStoreSetupAccess } from "@/lib/partner/auth";
import {
  completeStoreSetup,
  previewBankAccount,
  requestBankChange,
  StoreServiceError,
  updateStoreAddress,
  type PartnerStoreAdminDto,
} from "@/lib/stores/service";

export type SetupActionResult<T> = { ok: true; value: T } | { ok: false; error: string };

async function guarded<T>(storeId: string, task: (actorEmail: string, isRoot: boolean) => Promise<T>): Promise<SetupActionResult<T>> {
  try {
    const { actor } = await requirePartnerStoreSetupAccess(storeId);
    return { ok: true, value: await task(actor.email, actor.role === "root") };
  } catch (error) {
    if (isAuthorizationError(error) || error instanceof StoreServiceError) return { ok: false, error: error.message };
    if (error instanceof ZodError) return { ok: false, error: error.issues[0]?.message ?? "Check your details." };
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

/** Resolves the account name so the store can confirm it before saving. */
export async function previewBankAccountAction(storeId: string, input: unknown) {
  return guarded(storeId, () => previewBankAccount(input));
}

export async function completeSetupAction(storeId: string, input: unknown): Promise<SetupActionResult<PartnerStoreAdminDto>> {
  return guarded(storeId, (email) => completeStoreSetup(storeId, input, email));
}

export async function requestBankChangeAction(storeId: string, input: unknown): Promise<SetupActionResult<PartnerStoreAdminDto>> {
  return guarded(storeId, (email) => requestBankChange(storeId, input, email));
}

export async function updateAddressAction(storeId: string, input: unknown): Promise<SetupActionResult<PartnerStoreAdminDto>> {
  return guarded(storeId, (email, isRoot) => updateStoreAddress(storeId, input, { email, asRoot: isRoot }));
}
