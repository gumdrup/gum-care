import {
  AuthorizationError,
  requireActor,
  type AuthGuardDeps,
  type AuthenticatedActor,
} from "@/lib/auth/guard";
import type { PartnerStoreDocument } from "@/lib/db/collections";
import {
  createMongoPartnerStoreRepository,
  formatStoreDisplayName,
  type PartnerStoreRepository,
} from "@/lib/stores/service";

export type PartnerStoreRole = "manager" | "staff";

export interface AuthorizedPartnerStore {
  id: string;
  name: string;
  branchName: string;
  displayName: string;
  area: string;
  city: string;
  bankName: string;
  bankLast4: string;
  maxProductSlotsOverride: number | null;
  role: PartnerStoreRole;
}

export interface PartnerStaffContext {
  actor: AuthenticatedActor;
  stores: AuthorizedPartnerStore[];
  activeStore: AuthorizedPartnerStore;
  isManager: boolean;
}

function resolveStoreRole(
  doc: PartnerStoreDocument,
  actor: AuthenticatedActor,
): PartnerStoreRole {
  if (actor.role === "root") return "manager";
  if (
    doc.managerEmail.trim().toLowerCase() === actor.email.trim().toLowerCase()
  ) {
    return "manager";
  }
  return "staff";
}

function serializeAuthorizedStore(
  doc: PartnerStoreDocument,
  actor: AuthenticatedActor,
): AuthorizedPartnerStore {
  return {
    id: doc._id ? doc._id.toHexString() : doc.slug,
    name: doc.name,
    branchName: doc.branchName,
    displayName: formatStoreDisplayName(doc.name, doc.branchName),
    area: doc.area,
    city: doc.city,
    bankName: doc.bankName,
    bankLast4: doc.bankLast4,
    maxProductSlotsOverride: doc.maxProductSlotsOverride ?? null,
    role: resolveStoreRole(doc, actor),
  };
}

/**
 * Authorises a signed-in user for `/partner` and `/api/partner/*`.
 * - Root admins can access all active partner stores (for support & QA).
 * - Store staff/managers (listed in `partner_stores.staffEmails` or `managerEmail`)
 *   can access only their assigned active store(s), using Google or email-code login.
 */
export async function requirePartnerStoreStaff(
  requestedStoreId?: string | null,
  deps: { auth?: AuthGuardDeps; storeRepo?: PartnerStoreRepository } = {},
): Promise<PartnerStaffContext> {
  const actor = await requireActor({}, deps.auth);
  const repo = deps.storeRepo ?? createMongoPartnerStoreRepository();

  const docs =
    actor.role === "root"
      ? (await repo.listAll()).filter((s) => s.active)
      : await repo.findByStaffEmail(actor.email.trim().toLowerCase());

  if (docs.length === 0) {
    throw new AuthorizationError(
      403,
      "FORBIDDEN",
      "This account is not authorised to access any Gumdrup partner store.",
    );
  }

  const stores = docs.map((doc) => serializeAuthorizedStore(doc, actor));
  const activeStore =
    (requestedStoreId
      ? stores.find((s) => s.id === requestedStoreId)
      : undefined) ?? stores[0]!;

  if (requestedStoreId && activeStore.id !== requestedStoreId) {
    throw new AuthorizationError(
      403,
      "FORBIDDEN",
      "You do not have access to that partner store.",
    );
  }

  return {
    actor,
    stores,
    activeStore,
    isManager: activeStore.role === "manager",
  };
}

/**
 * Authorises a signed-in store manager (or root admin) for manager-only store
 * capabilities such as Store Payouts and managing Store Products.
 */
export async function requirePartnerStoreManager(
  requestedStoreId?: string | null,
  deps: { auth?: AuthGuardDeps; storeRepo?: PartnerStoreRepository } = {},
): Promise<PartnerStaffContext> {
  const ctx = await requirePartnerStoreStaff(requestedStoreId, deps);
  if (!ctx.isManager) {
    throw new AuthorizationError(
      403,
      "FORBIDDEN",
      "Only a store manager can perform this action.",
    );
  }
  return ctx;
}
