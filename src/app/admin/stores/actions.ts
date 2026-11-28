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
  listGroupedStoreRequests,
  listPartnerStores,
  resolveStoreRequest,
  savePartnerStore,
  StoreServiceError,
  togglePartnerStoreActive,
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

export async function savePartnerStoreAction(
  input: unknown,
): Promise<StoreActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const store = await savePartnerStore(input);
    const [stores, requests] = await Promise.all([
      listPartnerStores(),
      listGroupedStoreRequests(),
    ]);
    return { ok: true, store, stores, requests };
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
        error: error.issues[0]?.message ?? "Check partner store details.",
      };
    }
    return { ok: false, error: "Could not save partner store right now." };
  }
}

export async function togglePartnerStoreAction(
  id: string,
  active: boolean,
): Promise<StoreActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const updated = await togglePartnerStoreActive(id, active);
    if (!updated) return { ok: false, error: "Partner store not found." };
    const [stores, requests] = await Promise.all([
      listPartnerStores(),
      listGroupedStoreRequests(),
    ]);
    return { ok: true, store: updated, stores, requests };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not update store status." };
  }
}

export async function resolveStoreRequestAction(
  target: ResolveStoreRequestTarget,
  status: "onboarded" | "dismissed",
): Promise<StoreActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    await resolveStoreRequest(target, status);
    const [stores, requests] = await Promise.all([
      listPartnerStores(),
      listGroupedStoreRequests(),
    ]);
    return { ok: true, stores, requests };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not update store request." };
  }
}

export async function updatePartnerApplicationStatusAction(
  id: string,
  status: PartnerApplicationStatus,
): Promise<
  | { ok: true; applications: PartnerApplicationDto[] }
  | { ok: false; error: string }
> {
  try {
    await requireActor({ allowedRoles: ["root"] });
    const updated = await updatePartnerApplicationStatus(id, status);
    if (!updated) {
      return { ok: false, error: "Partner application not found." };
    }
    const applications = await listPartnerApplications();
    return { ok: true, applications };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "Could not update application status." };
  }
}
