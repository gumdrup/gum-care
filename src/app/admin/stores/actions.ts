"use server";

import { ZodError } from "zod";
import { isAuthorizationError, requireActor } from "@/lib/auth/guard";
import type { PartnerApplicationStatus } from "@/lib/db/collections";
import {
  listPartnerApplications,
  updatePartnerApplicationStatus,
  type PartnerApplicationDto,
} from "@/lib/inquiries/service";
import {
  activateStore,
  approveBankChange,
  inviteStore,
  listGroupedStoreRequests,
  listPartnerStores,
  rejectBankChange,
  resolveStoreRequest,
  setStoreDisabled,
  StoreServiceError,
  updateStoreAddress,
  updateStoreConfig,
  type GroupedStoreRequestDto,
  type PartnerStoreAdminDto,
  type ResolveStoreRequestTarget,
} from "@/lib/stores/service";

export type StoreActionResult =
  | {
      ok: true;
      store?: PartnerStoreAdminDto;
      stores: PartnerStoreAdminDto[];
      requests: GroupedStoreRequestDto[];
    }
  | { ok: false; error: string };

/** Every store action is Root-only and returns the refreshed list. */
async function rootAction(
  task: (actorEmail: string) => Promise<PartnerStoreAdminDto | undefined | void>,
  fallback: string,
): Promise<StoreActionResult> {
  try {
    const actor = await requireActor({ allowedRoles: ["root"] });
    const store = (await task(actor.email)) ?? undefined;
    const [stores, requests] = await Promise.all([listPartnerStores(), listGroupedStoreRequests()]);
    return { ok: true, store, stores, requests };
  } catch (error) {
    if (isAuthorizationError(error)) return { ok: false, error: error.message };
    if (error instanceof StoreServiceError) return { ok: false, error: error.message };
    if (error instanceof ZodError) {
      return { ok: false, error: error.issues[0]?.message ?? "Check the store details." };
    }
    return { ok: false, error: fallback };
  }
}

export async function inviteStoreAction(input: unknown): Promise<StoreActionResult> {
  return rootAction((email) => inviteStore(input, email), "Could not invite the store right now.");
}

export async function updateStoreConfigAction(input: unknown): Promise<StoreActionResult> {
  return rootAction(() => updateStoreConfig(input), "Could not save the store right now.");
}

export async function updateStoreAddressAction(id: string, address: unknown): Promise<StoreActionResult> {
  return rootAction(
    (email) => updateStoreAddress(id, address, { email, asRoot: true }),
    "Could not update the address right now.",
  );
}

export async function activateStoreAction(id: string, overrideNote?: string): Promise<StoreActionResult> {
  return rootAction(
    async (email) => (await activateStore(id, { overrideNote }, email)).store,
    "Could not activate the store right now.",
  );
}

export async function approveBankChangeAction(id: string, overrideNote?: string): Promise<StoreActionResult> {
  return rootAction(
    (email) => approveBankChange(id, { overrideNote }, email),
    "Could not approve the bank change right now.",
  );
}

export async function rejectBankChangeAction(id: string, note: string): Promise<StoreActionResult> {
  return rootAction((email) => rejectBankChange(id, note, email), "Could not reject the bank change right now.");
}

export async function setStoreDisabledAction(id: string, disabled: boolean): Promise<StoreActionResult> {
  return rootAction((email) => setStoreDisabled(id, disabled, email), "Could not update the store right now.");
}

export async function resolveStoreRequestAction(
  target: ResolveStoreRequestTarget,
  status: "onboarded" | "dismissed",
): Promise<StoreActionResult> {
  return rootAction(async () => {
    await resolveStoreRequest(target, status);
  }, "Could not update store request.");
}

export async function updatePartnerApplicationStatusAction(
  id: string,
  status: PartnerApplicationStatus,
): Promise<{ ok: true; applications: PartnerApplicationDto[] } | { ok: false; error: string }> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const updated = await updatePartnerApplicationStatus(id, status);
    if (!updated) return { ok: false, error: "Partner application not found." };
    return { ok: true, applications: await listPartnerApplications() };
  } catch (error) {
    if (isAuthorizationError(error)) return { ok: false, error: error.message };
    return { ok: false, error: "Could not update application status." };
  }
}
