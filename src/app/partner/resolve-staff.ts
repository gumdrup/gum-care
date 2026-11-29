import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isAuthorizationError } from "@/lib/auth/guard";
import {
  requirePartnerStoreStaff,
  type PartnerStaffContext,
} from "@/lib/partner/auth";

export const PARTNER_STORE_COOKIE = "gumdrup_partner_store_id";

export async function resolvePartnerPageStaff(options: {
  callbackPath: string;
  requestedStoreId?: string | null;
}): Promise<PartnerStaffContext | null> {
  const cookieStore = await cookies();
  const cookieStoreId = cookieStore.get(PARTNER_STORE_COOKIE)?.value?.trim();
  const preferredId = options.requestedStoreId?.trim() || cookieStoreId || undefined;

  try {
    return await requirePartnerStoreStaff(preferredId);
  } catch (error) {
    if (isAuthorizationError(error) && error.status === 401) {
      redirect(
        `/auth/signin?callbackUrl=${encodeURIComponent(options.callbackPath)}`,
      );
    }
    // If a stale cookie pointed at an inaccessible store, fall back to their default store.
    if (preferredId && !options.requestedStoreId) {
      try {
        return await requirePartnerStoreStaff();
      } catch (fallbackError) {
        if (isAuthorizationError(fallbackError) && fallbackError.status === 401) {
          redirect(
            `/auth/signin?callbackUrl=${encodeURIComponent(options.callbackPath)}`,
          );
        }
        return null;
      }
    }
    return null;
  }
}
