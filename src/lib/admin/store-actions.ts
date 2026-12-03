import { z } from "zod";
import { updatePartnerApplicationStatus } from "@/lib/inquiries/service";
import {
  activateStore,
  approveBankChange,
  createInternalStore,
  inviteStore,
  rejectBankChange,
  resolveStoreRequest,
  setStoreDisabled,
  recreateStoreSubaccount,
  setStoreWalkIns,
  StoreServiceError,
  updateStoreAddress,
  updateStoreConfig,
  type PartnerStoreAdminDto,
} from "@/lib/stores/service";

/**
 * Root's partner-store actions as one JSON command, for the control app's
 * POST /api/admin/stores. Field-level validation stays in the store service.
 */
const storeId = z.string().trim().min(1, "Pick a store.");
const optionalNote = z.string().trim().max(500).optional();

export const storeAdminActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), name: z.string(), email: z.string() }),
  z.object({ action: z.literal("create_internal"), input: z.record(z.unknown()) }),
  z.object({ action: z.literal("update_config"), config: z.record(z.unknown()) }),
  z.object({ action: z.literal("update_address"), storeId, address: z.record(z.unknown()) }),
  z.object({ action: z.literal("activate"), storeId, overrideNote: optionalNote }),
  z.object({ action: z.literal("approve_bank_change"), storeId, overrideNote: optionalNote }),
  z.object({ action: z.literal("reject_bank_change"), storeId, note: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("set_disabled"), storeId, disabled: z.boolean() }),
  z.object({ action: z.literal("recreate_subaccount"), storeId }),
  z.object({ action: z.literal("set_walk_ins"), storeId, acceptsWalkIns: z.boolean(), overrideNote: optionalNote }),
  z.object({
    action: z.literal("resolve_request"),
    target: z.object({
      placeId: z.string().nullable().optional(),
      storeNameNormalized: z.string().optional(),
      areaNormalized: z.string().optional(),
    }),
    status: z.enum(["onboarded", "dismissed"]),
  }),
  z.object({
    action: z.literal("application_status"),
    applicationId: z.string().trim().min(1),
    status: z.enum(["new", "reviewed", "onboarded", "dismissed"]),
  }),
]);

export type StoreAdminAction = z.infer<typeof storeAdminActionSchema>;

/** Runs one action. Returns the store it touched, when there is one. */
export async function runStoreAdminAction(
  rawInput: unknown,
  actorEmail: string,
): Promise<PartnerStoreAdminDto | null> {
  const input = storeAdminActionSchema.parse(rawInput);
  switch (input.action) {
    case "invite":
      return inviteStore({ name: input.name, email: input.email }, actorEmail);
    case "create_internal":
      return createInternalStore(input.input, actorEmail);
    case "update_config":
      return updateStoreConfig(input.config);
    case "update_address":
      return updateStoreAddress(input.storeId, input.address, { email: actorEmail, asRoot: true });
    case "activate":
      return (await activateStore(input.storeId, { overrideNote: input.overrideNote }, actorEmail)).store;
    case "approve_bank_change":
      return approveBankChange(input.storeId, { overrideNote: input.overrideNote }, actorEmail);
    case "reject_bank_change":
      return rejectBankChange(input.storeId, input.note, actorEmail);
    case "set_disabled":
      return setStoreDisabled(input.storeId, input.disabled, actorEmail);
    case "recreate_subaccount":
      return recreateStoreSubaccount(input.storeId, actorEmail);
    case "set_walk_ins":
      return setStoreWalkIns(
        input.storeId,
        { acceptsWalkIns: input.acceptsWalkIns, overrideNote: input.overrideNote },
        { email: actorEmail, asRoot: true },
      );
    case "resolve_request":
      await resolveStoreRequest(input.target, input.status);
      return null;
    case "application_status": {
      const updated = await updatePartnerApplicationStatus(input.applicationId, input.status);
      if (!updated) throw new StoreServiceError(404, "APPLICATION_NOT_FOUND", "Partner application not found.");
      return null;
    }
  }
}
