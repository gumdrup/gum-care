import { z } from "zod";
import type { PartnerStoreDocument, PartnerStoreStatus } from "@/lib/db/collections";
import {
  buildMerchantAgreementPayload,
  MERCHANT_AGREEMENT_VERSION,
  type MerchantAgreementPayload,
} from "@/lib/legal/merchant-agreement";
import { getPaymentProvider, type BankOption } from "@/lib/payments";
import {
  acceptMerchantAgreement,
  completeStoreSetup,
  confirmStoreDeliveries,
  hasAcceptedCurrentMerchantAgreement,
  previewBankAccount,
  setStoreInterstateDeliveryFee,
  setStoreWalkIns,
  storeAcceptsWalkIns,
  requestBankChange,
  sendStoreWhatsAppCode,
  updateStoreAddress,
  verifyStoreWhatsAppCode,
} from "@/lib/stores/service";

/**
 * A store manager's setup, bank and address actions as one JSON command, for the
 * store app's POST /api/partner/setup. Replaces src/app/partner/setup/actions.ts.
 * Each payload is validated by the store service, so it passes through as-is.
 */
export const setupActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview_bank"), bank: z.unknown() }),
  z.object({ action: z.literal("complete_setup"), setup: z.unknown() }),
  z.object({ action: z.literal("request_bank_change"), bank: z.unknown() }),
  z.object({ action: z.literal("update_address"), address: z.unknown() }),
  // WhatsApp for delivery alerts: confirmed with a 6-digit code, like a user's.
  z.object({ action: z.literal("send_whatsapp_code"), whatsappPhone: z.string() }),
  z.object({ action: z.literal("verify_whatsapp_code"), code: z.string() }),
  // Store options: the walk-in switch, delivery confirmation, and (when nationwide is enabled by Gumdrup) flat inter-state fee.
  z.object({ action: z.literal("set_walk_ins"), acceptsWalkIns: z.boolean() }),
  z.object({ action: z.literal("confirm_deliveries") }),
  z.object({ action: z.literal("set_interstate_fee"), interstateDeliveryFeeKobo: z.number().int() }),
  z.object({ action: z.literal("accept_merchant_agreement"), merchantAgreement: z.unknown() }),
]);

export type SetupAction = z.infer<typeof setupActionSchema>;

export interface SetupView {
  storeId: string;
  storeName: string;
  status: PartnerStoreStatus;
  banks: BankOption[];
  current: {
    formattedAddress: string;
    placeId: string | null;
    area: string;
    city: string;
    lat: number | null;
    lng: number | null;
    phone: string;
    whatsappPhone: string;
    /** The WhatsApp number confirmed with a code (E.164), or null. */
    whatsappVerifiedPhone: string | null;
    bankName: string;
    bankLast4: string;
    resolvedAccountName: string | null;
  };
  pendingBankChange: { bankName: string; bankLast4: string } | null;
  /** "We accept walk-ins" (off = delivery only). */
  acceptsWalkIns: boolean;
  /** "We can handle deliveries", confirmed. */
  deliveryConfirmed: boolean;
  /** True when Gumdrup has enabled nationwide inter-state delivery for this store. */
  nationwide: boolean;
  /** Store's configured flat inter-state delivery fee in kobo (when nationwide is enabled). */
  interstateDeliveryFeeKobo: number | null;
  /** True for Gumdrup internal stores. */
  isInternal: boolean;
  /** Canonical Merchant Agreement document + this store's acceptance status. */
  merchantAgreement: MerchantAgreementPayload & {
    accepted: {
      version: string;
      acceptedAt: string;
      acceptedByEmail: string;
      signatoryName: string;
      signatoryRole: string;
      acceptedCurrent: boolean;
    } | null;
    needsAcceptance: boolean;
  };
}

export async function buildSetupView(store: PartnerStoreDocument): Promise<SetupView> {
  // Without the bank list the form still renders; the store just can't pick a bank yet.
  const banks = await getPaymentProvider()
    .listBanks()
    .catch(() => [] as BankOption[]);
  const coords = store.location?.coordinates ?? null;
  return {
    storeId: store._id!.toHexString(),
    storeName: store.name,
    status: store.status,
    banks,
    current: {
      formattedAddress: store.formattedAddress,
      placeId: store.placeId ?? null,
      area: store.area,
      city: store.city,
      lat: coords ? coords[1] : null,
      lng: coords ? coords[0] : null,
      phone: store.phone,
      whatsappPhone: store.whatsappPhone,
      whatsappVerifiedPhone: store.whatsappVerifiedPhone ?? null,
      bankName: store.bankName,
      bankLast4: store.bankLast4,
      resolvedAccountName: store.resolvedAccountName ?? null,
    },
    pendingBankChange: store.pendingBankChange
      ? { bankName: store.pendingBankChange.bankName, bankLast4: store.pendingBankChange.bankLast4 }
      : null,
    acceptsWalkIns: storeAcceptsWalkIns(store),
    deliveryConfirmed: Boolean(store.deliveryConfirmedAt),
    nationwide: Boolean(store.nationwide),
    interstateDeliveryFeeKobo:
      typeof store.interstateDeliveryFeeKobo === "number" && store.interstateDeliveryFeeKobo > 0
        ? store.interstateDeliveryFeeKobo
        : null,
    isInternal: Boolean(store.isInternal),
    merchantAgreement: {
      ...buildMerchantAgreementPayload(process.env.NEXT_PUBLIC_APP_URL || "https://www.gumdrup.com"),
      accepted: store.merchantAgreement
        ? {
            version: store.merchantAgreement.version,
            acceptedAt: store.merchantAgreement.acceptedAt.toISOString(),
            acceptedByEmail: store.merchantAgreement.acceptedByEmail,
            signatoryName: store.merchantAgreement.signatoryName,
            signatoryRole: store.merchantAgreement.signatoryRole,
            acceptedCurrent: store.merchantAgreement.version === MERCHANT_AGREEMENT_VERSION,
          }
        : null,
      needsAcceptance: !hasAcceptedCurrentMerchantAgreement(store),
    },
  };
}

export type SetupActionResult =
  | { action: "preview_bank"; accountName: string }
  | {
      action: "send_whatsapp_code";
      pendingPhone: string;
      deliveryMode: "whatsapp" | "dev_fallback";
      /** Development only (Meta not configured): the code to type in. */
      devCode?: string;
    }
  | { action: "verify_whatsapp_code"; whatsappPhone: string; message: string }
  | {
      action:
        | "complete_setup"
        | "request_bank_change"
        | "update_address"
        | "set_walk_ins"
        | "confirm_deliveries"
        | "set_interstate_fee"
        | "accept_merchant_agreement";
      message: string;
    };

/** Runs one action on `storeId` (setup access already checked). */
export async function runSetupAction(
  rawInput: unknown,
  storeId: string,
  actor: { email: string; isRoot: boolean; ip?: string | null; userAgent?: string | null },
): Promise<SetupActionResult> {
  const input = setupActionSchema.parse(rawInput);
  switch (input.action) {
    case "preview_bank":
      return { action: input.action, accountName: (await previewBankAccount(input.bank)).accountName };
    case "complete_setup":
      await completeStoreSetup(storeId, input.setup, {
        email: actor.email,
        ip: actor.ip,
        userAgent: actor.userAgent,
      });
      return { action: input.action, message: "Thanks. Gumdrup will review and activate your store shortly." };
    case "request_bank_change":
      await requestBankChange(storeId, input.bank, actor.email);
      return {
        action: input.action,
        message:
          "Bank change sent for approval. You keep being paid into your current account until Gumdrup approves it.",
      };
    case "send_whatsapp_code": {
      const sent = await sendStoreWhatsAppCode(storeId, input.whatsappPhone);
      return { action: input.action, ...sent };
    }
    case "verify_whatsapp_code": {
      const { whatsappPhone } = await verifyStoreWhatsAppCode(storeId, input.code);
      return { action: input.action, whatsappPhone, message: "WhatsApp number verified." };
    }
    case "update_address":
      await updateStoreAddress(storeId, input.address, { email: actor.email, asRoot: actor.isRoot });
      return { action: input.action, message: "Address updated." };
    case "set_walk_ins":
      // Root overrides with a note from Control, not from here.
      await setStoreWalkIns(storeId, { acceptsWalkIns: input.acceptsWalkIns }, { email: actor.email, asRoot: false });
      return {
        action: input.action,
        message: input.acceptsWalkIns
          ? "Walk-ins are on. Customers can redeem at your counter."
          : "Your store is now delivery only. Customers' credit is unchanged.",
      };
    case "confirm_deliveries":
      await confirmStoreDeliveries(storeId, actor.email);
      return { action: input.action, message: "Thanks. Deliveries confirmed." };
    case "set_interstate_fee":
      await setStoreInterstateDeliveryFee(
        storeId,
        { interstateDeliveryFeeKobo: input.interstateDeliveryFeeKobo },
        { email: actor.email, asRoot: actor.isRoot },
      );
      return { action: input.action, message: "Flat inter-state delivery rate updated." };
    case "accept_merchant_agreement":
      await acceptMerchantAgreement(storeId, input.merchantAgreement, {
        email: actor.email,
        ip: actor.ip,
        userAgent: actor.userAgent,
      });
      return { action: input.action, message: "Merchant Agreement signed and recorded." };
  }
}
