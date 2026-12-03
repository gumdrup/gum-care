import crypto from "node:crypto";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CarePassDocument,
  type CarePassRedemptionDocument,
  type PackageDocument,
  type PartnerStoreDocument,
  type PersonalShopperOrderDocument,
  type RecipientProfileDocument,
  type WishlistDocument,
} from "@/lib/db/collections";
import {
  InsufficientCreditError,
  getBalanceKobo,
  listBalancesForRecipient,
  recordDebit,
  rollOverToCycle,
  type StoreCreditDeps,
} from "@/lib/credits/ledger";
import {
  closeBasketAfterStoreRedemption,
  createMongoBasketClosureStore,
  previewEarlyBasketClosureForStoreRedemption,
  type BasketClosureStore,
} from "@/lib/cycle/basket-closure";
import { getStoreAppUrl } from "@/lib/env";
import { formatStoreDisplayName, storeAcceptsWalkIns } from "@/lib/stores/service";

const PASS_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PASS_CODE_LENGTH = 6;
const PIN_TTL_MS = 2 * 60 * 1000; // 2 minutes
const PIN_MAX_ATTEMPTS = 3;
const COMPLETED_RECEIPT_POLL_WINDOW_MS = 90 * 1000;

export class CarePassError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "CarePassError";
    this.status = status;
    this.code = code;
  }
}

export interface CarePassSummaryDto {
  code: string;
  qrPayload: string;
  /** Goods credit across all her stores (each store's credit is only spendable there). */
  availableKobo: number;
  /** "Credit at <store>": goods credit per store, largest first. */
  credits: Array<{
    storeId: string;
    storeName: string;
    goodsKobo: number;
    deliveryKobo: number;
    /** The store does not accept walk-ins: this credit is redeemed by delivery only. */
    deliveryOnly: boolean;
    /** True when the partner store is currently paused/deactivated on Gumdrup. */
    storeInactive: boolean;
    /** True when a Personal Shopper delivery at this store is active or awaiting till approval. */
    deliveryInFlight: boolean;
  }>;
}

export interface CashierLookupResultDto {
  passCode: string;
  recipientFirstName: string;
}

export type CashierInitiationResultDto =
  | {
      redemptionId: string;
      status: "awaiting_pin";
      recipientFirstName: string;
      storeName: string;
      /** What Gumdrup credit covers: min(till total, her credit here). */
      requestedAmountKobo: number;
      tillAmountKobo: number;
      /** Collect this at the counter (0 when credit covers the whole till). */
      counterShortfallKobo: number;
      expiresAt: string;
      crossStoreNotice: boolean;
    }
  | {
      redemptionId: string;
      status: "insufficient_credits";
      recipientFirstName: string;
      storeName: string;
      requestedAmountKobo: number;
      /** Neutral, discreet prompt for the cashier (NEVER leaks customer's balance). */
      message: string;
    };

export type RecipientActiveRequestDto =
  | {
      id: string;
      status: "awaiting_pin";
      storeName: string;
      requestedAmountKobo: number;
      tillAmountKobo: number;
      counterShortfallKobo: number;
      pinCode: string;
      expiresAt: string;
      crossStoreNotice: boolean;
      closesBasketEarly: boolean;
      earlyCloseBasketName: string | null;
      earlyCloseGiftedCount: number;
      earlyCloseListedCount: number;
      earlyCloseCutoffDate: string | null;
      willStrandDeliveryCredit: boolean;
      strandedDeliveryCreditKobo: number;
    }
  | {
      id: string;
      status: "insufficient_credits";
      storeName: string;
      requestedAmountKobo: number;
      availableKobo: number;
      shortfallKobo: number;
      expiresAt: string;
      crossStoreNotice: boolean;
    }
  | {
      id: string;
      status: "completed";
      storeName: string;
      requestedAmountKobo: number;
      receiptCode: string;
      completedAt: string;
      crossStoreNotice: boolean;
    };

export interface VerifiedReceiptDto {
  redemptionId: string;
  receiptCode: string;
  storeName: string;
  recipientFirstName: string;
  amountKobo: number;
  /** Collect this at the counter. */
  counterShortfallKobo: number;
  completedAt: string;
}

export interface CarePassRepository {
  findPassByUserId(userId: string): Promise<CarePassDocument | null>;
  findPassByCode(code: string): Promise<CarePassDocument | null>;
  insertPass(doc: CarePassDocument): Promise<CarePassDocument>;
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  findWishlistByUserId(userId: string): Promise<WishlistDocument | null>;
  findActivePackageForUser(userId: string): Promise<PackageDocument | null>;
  findPartnerStoreById(storeId: string): Promise<PartnerStoreDocument | null>;
  insertRedemption(
    doc: CarePassRedemptionDocument,
  ): Promise<CarePassRedemptionDocument>;
  findRedemptionById(id: string): Promise<CarePassRedemptionDocument | null>;
  findLatestRedemptionForOwner(
    ownerUserId: string,
  ): Promise<CarePassRedemptionDocument | null>;
  expireOtherPendingForOwner(ownerUserId: string, now: Date): Promise<void>;
  markExpired(id: string, now: Date): Promise<void>;
  cancelByOwner(
    id: string,
    ownerUserId: string,
    now: Date,
  ): Promise<boolean>;
  incrementWrongAttempt(
    id: string,
    nextAttempts: number,
    locked: boolean,
    now: Date,
  ): Promise<void>;
  /** Atomic awaiting_pin -> completed transition. Returns updated doc or null if already consumed/expired. */
  completeAtomically(params: {
    id: string;
    storeId: string;
    receiptCode: string;
    now: Date;
  }): Promise<CarePassRedemptionDocument | null>;
  /**
   * Returns an active Personal Shopper delivery (or one with an unapproved/escalated till spend)
   * at `storeId` that must block walk-in redemptions so goods credit cannot be double-spent.
   */
  findBlockingPersonalShopperOrder?(
    ownerUserId: string,
    storeId: string,
  ): Promise<PersonalShopperOrderDocument | null>;
  /** Lists store IDs where the recipient currently has a blocking Personal Shopper delivery. */
  listBlockingPersonalShopperStoreIds?(ownerUserId: string): Promise<string[]>;
}

/**
 * True when a Personal Shopper order is in flight or delivered without an approved/debited till spend.
 * `awaiting_recipient` does NOT block walk-in (she hasn't sent it to the store yet).
 */
export function isBlockingPersonalShopperOrder(
  order: Pick<PersonalShopperOrderDocument, "status" | "redemptionId" | "tillSpend">,
): boolean {
  if (order.status === "awaiting_recipient") return false;
  if (order.redemptionId) return false;
  if (order.tillSpend?.status === "approved") return false;
  return true;
}

function blockingPersonalShopperMessage(
  order: Pick<PersonalShopperOrderDocument, "status">,
): string {
  if (order.status === "delivered") {
    return "You have a delivered Personal Shopper order at this store awaiting till-receipt approval. Approve or resolve it in Actions before redeeming in store.";
  }
  return "A Personal Shopper delivery is currently in progress at this store. Wait until it is delivered and the till receipt is approved before redeeming in store.";
}

export interface CarePassDeps {
  repo?: CarePassRepository;
  /** Per-basket closing. Defaults to Mongo unless a test repo is injected. */
  basketClosure?: BasketClosureStore;
  creditsDeps?: StoreCreditDeps;
  now?: () => Date;
  randomPin?: () => string;
}

function generatePassCode(): string {
  const bytes = crypto.randomBytes(PASS_CODE_LENGTH);
  let out = "";
  for (let i = 0; i < PASS_CODE_LENGTH; i += 1) {
    out += PASS_CODE_ALPHABET[bytes[i]! % PASS_CODE_ALPHABET.length]!;
  }
  return out;
}

function generateFourDigitPin(): string {
  const value = crypto.randomInt(0, 10_000);
  return String(value).padStart(4, "0");
}

function generateReceiptCode(): string {
  const num = crypto.randomInt(100_000, 999_999);
  return `GD-${num}`;
}

export function signCarePassQrPayload(code: string, tokenSecret: string): string {
  const sig = crypto
    .createHmac("sha256", tokenSecret)
    .update(`gumdrup:pass:v1:${code}`)
    .digest("hex")
    .slice(0, 12);
  return `GD-PASS:${code}:${sig}`;
}

function resolveCarePassOrigin(explicitOrigin?: string): string {
  const raw = explicitOrigin?.trim() || process.env.AUTH_URL?.trim() || "https://gumdrup.com";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    // Fall back to canonical production origin when AUTH_URL is malformed.
  }
  return "https://gumdrup.com";
}

/**
 * Wraps the signed Care Pass token inside an actionable HTTPS URL so native
 * iOS/Android cameras open the store app's cashier screen directly instead of
 * displaying "No usable data found" for plain-text QR payloads. `origin`
 * defaults to the store app (STORE_APP_URL). Older QR codes pointing at
 * gumdrup.com/partner?pass=… are redirected there (next.config.ts).
 */
export function buildCarePassQrUrl(
  code: string,
  tokenSecret: string,
  origin?: string,
): string {
  const token = signCarePassQrPayload(code, tokenSecret);
  const base = resolveCarePassOrigin(origin ?? getStoreAppUrl());
  return `${base}/?pass=${token}`;
}

function hashPin(pin: string, salt: string): string {
  return crypto
    .createHash("sha256")
    .update(`${salt}:${pin}`)
    .digest("hex");
}

function verifyPinHash(pin: string, salt: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashPin(pin, salt), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function extractFirstName(fullName?: string | null): string {
  const cleaned = (fullName ?? "").trim();
  if (!cleaned) return "Gumdrup customer";
  return cleaned.split(/\s+/)[0] || "Gumdrup customer";
}

function parseCodeOrQr(raw: string): { code: string; sig: string | null } {
  let trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const fromQuery = parsed.searchParams.get("pass")?.trim();
      if (fromQuery) {
        trimmed = fromQuery;
      }
    } catch {
      // Fall through to raw parsing.
    }
  }
  if (trimmed.toUpperCase().startsWith("GD-PASS:")) {
    const parts = trimmed.split(":");
    const code = (parts[1] ?? "").trim().toUpperCase();
    const sig = (parts[2] ?? "").trim().toLowerCase() || null;
    return { code, sig };
  }
  return {
    code: trimmed.replace(/[\s-]+/g, "").toUpperCase(),
    sig: null,
  };
}

export function createMongoCarePassRepository(): CarePassRepository {
  return {
    async findPassByUserId(userId) {
      const db = await getDb();
      const { carePasses } = getCollections(db);
      return carePasses.findOne({ userId });
    },

    async findPassByCode(code) {
      const db = await getDb();
      const { carePasses } = getCollections(db);
      return carePasses.findOne({ code });
    },

    async insertPass(doc) {
      const db = await getDb();
      const { carePasses } = getCollections(db);
      const { insertedId } = await carePasses.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },

    async findWishlistByUserId(userId) {
      const db = await getDb();
      const { wishlists } = getCollections(db);
      return wishlists.findOne({ userId });
    },

    async findActivePackageForUser(userId) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOne(
        { userId },
        { sort: { cycleStartDate: -1 } },
      );
    },

    async findPartnerStoreById(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores.findOne({ _id: new ObjectId(storeId) });
    },

    async insertRedemption(doc) {
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      const { insertedId } = await carePassRedemptions.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async findRedemptionById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      return carePassRedemptions.findOne({ _id: new ObjectId(id) });
    },

    async findLatestRedemptionForOwner(ownerUserId) {
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      return carePassRedemptions.findOne(
        { ownerUserId },
        { sort: { createdAt: -1, _id: -1 } },
      );
    },

    async expireOtherPendingForOwner(ownerUserId, now) {
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      await carePassRedemptions.updateMany(
        {
          ownerUserId,
          status: { $in: ["awaiting_pin", "insufficient_credits"] },
        },
        {
          $set: {
            status: "expired",
            pinCode: null,
            updatedAt: now,
          },
        },
      );
    },

    async markExpired(id, now) {
      if (!ObjectId.isValid(id)) return;
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      await carePassRedemptions.updateOne(
        {
          _id: new ObjectId(id),
          status: { $in: ["awaiting_pin", "insufficient_credits"] },
        },
        { $set: { status: "expired", pinCode: null, updatedAt: now } },
      );
    },

    async cancelByOwner(id, ownerUserId, now) {
      if (!ObjectId.isValid(id)) return false;
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      const result = await carePassRedemptions.updateOne(
        {
          _id: new ObjectId(id),
          ownerUserId,
          status: { $in: ["awaiting_pin", "insufficient_credits"] },
        },
        { $set: { status: "cancelled", pinCode: null, updatedAt: now } },
      );
      return result.modifiedCount > 0;
    },

    async incrementWrongAttempt(id, nextAttempts, locked, now) {
      if (!ObjectId.isValid(id)) return;
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      await carePassRedemptions.updateOne(
        { _id: new ObjectId(id), status: "awaiting_pin" },
        {
          $set: {
            attempts: nextAttempts,
            ...(locked ? { status: "locked" as const, pinCode: null } : {}),
            updatedAt: now,
          },
        },
      );
    },

    async completeAtomically({ id, storeId, receiptCode, now }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { carePassRedemptions } = getCollections(db);
      return carePassRedemptions.findOneAndUpdate(
        {
          _id: new ObjectId(id),
          storeId,
          status: "awaiting_pin",
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: "completed",
            pinCode: null,
            receiptCode,
            completedAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async findBlockingPersonalShopperOrder(ownerUserId, storeId) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      const candidates = await personalShopperOrders
        .find({
          ownerUserId,
          storeId,
          status: { $in: ["open", "claimed", "shopping", "out_for_delivery", "delivered"] },
          redemptionId: null,
        })
        .sort({ updatedAt: -1 })
        .limit(10)
        .toArray();
      return candidates.find(isBlockingPersonalShopperOrder) ?? null;
    },

    async listBlockingPersonalShopperStoreIds(ownerUserId) {
      const db = await getDb();
      const { personalShopperOrders } = getCollections(db);
      const candidates = await personalShopperOrders
        .find({
          ownerUserId,
          status: { $in: ["open", "claimed", "shopping", "out_for_delivery", "delivered"] },
          redemptionId: null,
        })
        .toArray();
      return Array.from(
        new Set(candidates.filter(isBlockingPersonalShopperOrder).map((o) => o.storeId)),
      );
    },
  };
}

export async function getOrCreateCarePass(
  userId: string,
  deps: CarePassDeps = {},
): Promise<CarePassDocument> {
  const repo = deps.repo ?? createMongoCarePassRepository();
  const existing = await repo.findPassByUserId(userId);
  if (existing) return existing;

  const now = (deps.now ?? (() => new Date()))();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generatePassCode();
    const collision = await repo.findPassByCode(code);
    if (collision) continue;
    return repo.insertPass({
      userId,
      code,
      tokenSecret: crypto.randomBytes(24).toString("hex"),
      createdAt: now,
      updatedAt: now,
    });
  }
  throw new CarePassError(500, "PASS_CREATE_FAILED", "Could not create Care Pass right now.");
}

export async function getCarePassSummaryForOwner(
  userId: string,
  deps: CarePassDeps = {},
): Promise<CarePassSummaryDto> {
  const repo = deps.repo ?? createMongoCarePassRepository();
  const [pass, activePkg] = await Promise.all([
    getOrCreateCarePass(userId, deps),
    repo.findActivePackageForUser(userId),
  ]);

  if (activePkg?._id) {
    await rollOverToCycle({ recipientId: userId, activeCycleId: activePkg._id.toHexString() }, deps.creditsDeps);
  }
  const [balances, blockingStoreIds] = await Promise.all([
    listBalancesForRecipient(userId, deps.creditsDeps),
    repo.listBlockingPersonalShopperStoreIds
      ? repo.listBlockingPersonalShopperStoreIds(userId)
      : Promise.resolve([] as string[]),
  ]);
  const blockingSet = new Set(blockingStoreIds);
  const byStore = new Map<string, CarePassSummaryDto["credits"][number]>();
  for (const b of balances) {
    const entry = byStore.get(b.storeId) ?? {
      storeId: b.storeId,
      storeName: "",
      goodsKobo: 0,
      deliveryKobo: 0,
      deliveryOnly: false,
      storeInactive: false,
      deliveryInFlight: blockingSet.has(b.storeId),
    };
    if (b.kind === "goods") entry.goodsKobo += b.balanceKobo;
    else entry.deliveryKobo += b.balanceKobo;
    byStore.set(b.storeId, entry);
  }
  const credits = await Promise.all(
    Array.from(byStore.values())
      .filter((c) => c.goodsKobo > 0 || c.deliveryKobo > 0)
      .map(async (c) => {
        const store = await repo.findPartnerStoreById(c.storeId);
        return {
          ...c,
          storeName: store ? formatStoreDisplayName(store.name, store.branchName) : "Partner store",
          deliveryOnly: Boolean(store) && !storeAcceptsWalkIns(store),
          storeInactive: Boolean(store && !store.active),
        };
      }),
  );
  credits.sort((a, b) => b.goodsKobo - a.goodsKobo);

  return {
    code: pass.code,
    qrPayload: buildCarePassQrUrl(pass.code, pass.tokenSecret),
    availableKobo: credits.reduce((sum, c) => sum + c.goodsKobo, 0),
    credits,
  };
}

async function resolveVerifiedPass(
  rawCodeOrQr: string,
  repo: CarePassRepository,
): Promise<CarePassDocument> {
  const { code, sig } = parseCodeOrQr(rawCodeOrQr);
  if (code.length < 4 || code.length > 12) {
    throw new CarePassError(
      400,
      "INVALID_PASS_CODE",
      "Enter a valid 6-character Care Pass code or scan the customer's QR code.",
    );
  }
  const pass = await repo.findPassByCode(code);
  if (!pass) {
    throw new CarePassError(
      404,
      "PASS_NOT_FOUND",
      "No Gumdrup Care Pass matches that code.",
    );
  }
  if (sig !== null) {
    const expectedPayload = signCarePassQrPayload(pass.code, pass.tokenSecret);
    const expectedSig = expectedPayload.split(":")[2] ?? "";
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new CarePassError(
        400,
        "INVALID_QR_SIGNATURE",
        "That QR code could not be verified. Ask the customer to refresh their Care Pass.",
      );
    }
  }
  return pass;
}

/**
 * Looks up a customer's Care Pass for the cashier.
 * Strictly returns ONLY first name + normalized code — NEVER balance, phone, or basket items.
 */
export async function lookupPassForCashier(
  rawCodeOrQr: string,
  deps: CarePassDeps = {},
): Promise<CashierLookupResultDto> {
  const repo = deps.repo ?? createMongoCarePassRepository();
  const pass = await resolveVerifiedPass(rawCodeOrQr, repo);
  const profile = await repo.findProfileByUserId(pass.userId);
  return {
    passCode: pass.code,
    recipientFirstName: extractFirstName(profile?.name),
  };
}

export const initiateRedemptionSchema = z.object({
  rawCodeOrQr: z.string().trim().min(4, "Scan QR or enter the 6-character code."),
  storeId: z.string().trim().min(1, "Store is required."),
  amountKobo: z
    .number({ invalid_type_error: "Enter a valid till total." })
    .int("Amount must be integer kobo.")
    .min(100, "Till total must be at least ₦1.")
    .max(100_000_000, "Amount exceeds single-transaction limit."),
});

export async function initiateRedemptionRequest(
  rawInput: unknown,
  cashierEmail: string,
  deps: CarePassDeps = {},
): Promise<CashierInitiationResultDto> {
  const parsed = initiateRedemptionSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoCarePassRepository();
  const now = (deps.now ?? (() => new Date()))();

  const [pass, store] = await Promise.all([
    resolveVerifiedPass(parsed.rawCodeOrQr, repo),
    repo.findPartnerStoreById(parsed.storeId),
  ]);

  if (!store) {
    throw new CarePassError(404, "STORE_NOT_FOUND", "Partner store was not found.");
  }
  if (!store.active) {
    throw new CarePassError(
      409,
      "STORE_INACTIVE",
      "This partner store is currently paused on Gumdrup. Please contact Gumdrup support at hello@gumdrup.com for help with remaining Care Credits.",
    );
  }
  if (!storeAcceptsWalkIns(store)) {
    throw new CarePassError(
      409,
      "DELIVERY_ONLY_STORE",
      "This store is delivery only, so it cannot redeem at the counter. Her credit here is used through Personal Shopper deliveries.",
    );
  }

  // Block walk-in while a Personal Shopper delivery at this store is active or awaiting till approval
  // so goods credit cannot be double-spent before the delivery's till receipt is settled.
  if (repo.findBlockingPersonalShopperOrder) {
    const blockingOrder = await repo.findBlockingPersonalShopperOrder(pass.userId, parsed.storeId);
    if (blockingOrder) {
      throw new CarePassError(
        409,
        "PERSONAL_SHOPPER_IN_FLIGHT",
        blockingPersonalShopperMessage(blockingOrder),
      );
    }
  }

  const [profile, activePkg] = await Promise.all([
    repo.findProfileByUserId(pass.userId),
    repo.findActivePackageForUser(pass.userId),
  ]);

  const recipientFirstName = extractFirstName(profile?.name);
  const storeDisplayName = formatStoreDisplayName(store.name, store.branchName);

  let packageId = "none";
  let cycleStartDate = now.toISOString().slice(0, 10);
  if (activePkg?._id) {
    packageId = activePkg._id.toHexString();
    cycleStartDate = activePkg.cycleStartDate;
    await rollOverToCycle({ recipientId: pass.userId, activeCycleId: packageId }, deps.creditsDeps);
  }
  // Credit is store-bound: only her goods credit at THIS store can pay this till.
  const availableKobo = Math.max(
    0,
    await getBalanceKobo({ recipientId: pass.userId, storeId: parsed.storeId, kind: "goods" }, deps.creditsDeps),
  );

  // Expire any older unfinished prompt for this customer so only the latest till request is live.
  await repo.expireOtherPendingForOwner(pass.userId, now);

  const expiresAt = new Date(now.getTime() + PIN_TTL_MS);
  const redeemKobo = Math.min(parsed.amountKobo, availableKobo);
  const counterShortfallKobo = parsed.amountKobo - redeemKobo;
  const base = {
    ownerUserId: pass.userId,
    recipientFirstName,
    packageId,
    cycleStartDate,
    storeId: parsed.storeId,
    storeName: storeDisplayName,
    cashierEmail: cashierEmail.trim().toLowerCase(),
    tillAmountKobo: parsed.amountKobo,
    availableAtRequestKobo: availableKobo,
    crossStoreNotice: false,
    attempts: 0,
    maxAttempts: PIN_MAX_ATTEMPTS,
    receiptCode: null,
    expiresAt,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  if (redeemKobo <= 0) {
    const doc = await repo.insertRedemption({
      ...base,
      requestedAmountKobo: 0,
      counterShortfallKobo: parsed.amountKobo,
      covered: false,
      pinHash: null,
      pinSalt: null,
      pinCode: null,
      status: "insufficient_credits",
    });
    return {
      redemptionId: doc._id ? doc._id.toHexString() : "",
      status: "insufficient_credits",
      recipientFirstName,
      storeName: storeDisplayName,
      requestedAmountKobo: parsed.amountKobo,
      message: "This customer has no Gumdrup credit at this store. Please take payment as normal.",
    };
  }

  const closure = deps.basketClosure ?? (deps.repo ? null : createMongoBasketClosureStore());
  const [earlyClosePreview, deliveryBalanceKobo] = await Promise.all([
    closure
      ? previewEarlyBasketClosureForStoreRedemption({ userId: pass.userId, storeId: parsed.storeId }, closure, now).catch(
          () => null,
        )
      : Promise.resolve(null),
    getBalanceKobo({ recipientId: pass.userId, storeId: parsed.storeId, kind: "delivery" }, deps.creditsDeps).then((v) =>
      Math.max(0, v),
    ),
  ]);
  const willStrandDeliveryCredit = availableKobo - redeemKobo <= 0 && deliveryBalanceKobo > 0;

  const pin = (deps.randomPin ?? generateFourDigitPin)();
  const pinSalt = crypto.randomBytes(16).toString("hex");
  const doc = await repo.insertRedemption({
    ...base,
    requestedAmountKobo: redeemKobo,
    counterShortfallKobo,
    covered: counterShortfallKobo === 0,
    closesBasketEarly: Boolean(earlyClosePreview),
    earlyCloseBasketName: earlyClosePreview?.basketName ?? null,
    earlyCloseGiftedCount: earlyClosePreview?.giftedItemCount ?? 0,
    earlyCloseListedCount: earlyClosePreview?.listedItemCount ?? 0,
    earlyCloseCutoffDate: earlyClosePreview?.giftingCutoffDate ?? null,
    willStrandDeliveryCredit,
    strandedDeliveryCreditKobo: willStrandDeliveryCredit ? deliveryBalanceKobo : 0,
    pinHash: hashPin(pin, pinSalt),
    pinSalt,
    pinCode: pin,
    status: "awaiting_pin",
  });

  return {
    redemptionId: doc._id ? doc._id.toHexString() : "",
    status: "awaiting_pin",
    recipientFirstName,
    storeName: storeDisplayName,
    requestedAmountKobo: redeemKobo,
    tillAmountKobo: parsed.amountKobo,
    counterShortfallKobo,
    expiresAt: expiresAt.toISOString(),
    crossStoreNotice: false,
  };
}

/**
 * Polled every 2 seconds by her Care Pass screen.
 * Shows active 4-digit PIN, gentle split-payment message, or recently completed Verified Receipt.
 */
export async function getActiveRequestForRecipient(
  ownerUserId: string,
  deps: CarePassDeps = {},
): Promise<RecipientActiveRequestDto | null> {
  const repo = deps.repo ?? createMongoCarePassRepository();
  const now = (deps.now ?? (() => new Date()))();
  const latest = await repo.findLatestRedemptionForOwner(ownerUserId);
  if (!latest || !latest._id) return null;

  const id = latest._id.toHexString();

  if (latest.status === "awaiting_pin" || latest.status === "insufficient_credits") {
    if (latest.expiresAt.getTime() <= now.getTime()) {
      await repo.markExpired(id, now);
      return null;
    }

    if (latest.status === "awaiting_pin" && latest.pinCode) {
      return {
        id,
        status: "awaiting_pin",
        storeName: latest.storeName,
        requestedAmountKobo: latest.requestedAmountKobo,
        tillAmountKobo: latest.tillAmountKobo,
        counterShortfallKobo: latest.counterShortfallKobo,
        pinCode: latest.pinCode,
        expiresAt: latest.expiresAt.toISOString(),
        crossStoreNotice: latest.crossStoreNotice,
        closesBasketEarly: Boolean(latest.closesBasketEarly),
        earlyCloseBasketName: latest.earlyCloseBasketName ?? null,
        earlyCloseGiftedCount: latest.earlyCloseGiftedCount ?? 0,
        earlyCloseListedCount: latest.earlyCloseListedCount ?? 0,
        earlyCloseCutoffDate: latest.earlyCloseCutoffDate ?? null,
        willStrandDeliveryCredit: Boolean(latest.willStrandDeliveryCredit),
        strandedDeliveryCreditKobo: latest.strandedDeliveryCreditKobo ?? 0,
      };
    }

    if (latest.status === "insufficient_credits") {
      return {
        id,
        status: "insufficient_credits",
        storeName: latest.storeName,
        requestedAmountKobo: latest.tillAmountKobo,
        availableKobo: latest.availableAtRequestKobo,
        shortfallKobo: latest.counterShortfallKobo,
        expiresAt: latest.expiresAt.toISOString(),
        crossStoreNotice: latest.crossStoreNotice,
      };
    }
  }

  if (
    latest.status === "completed" &&
    latest.completedAt &&
    now.getTime() - latest.completedAt.getTime() <= COMPLETED_RECEIPT_POLL_WINDOW_MS &&
    latest.receiptCode
  ) {
    return {
      id,
      status: "completed",
      storeName: latest.storeName,
      requestedAmountKobo: latest.requestedAmountKobo,
      receiptCode: latest.receiptCode,
      completedAt: latest.completedAt.toISOString(),
      crossStoreNotice: latest.crossStoreNotice,
    };
  }

  return null;
}

export async function cancelRedemptionByRecipient(
  ownerUserId: string,
  redemptionId: string,
  deps: CarePassDeps = {},
): Promise<boolean> {
  const repo = deps.repo ?? createMongoCarePassRepository();
  const now = (deps.now ?? (() => new Date()))();
  return repo.cancelByOwner(redemptionId, ownerUserId, now);
}

/**
 * Records a Personal Shopper till spend she approved in the app as a completed
 * redemption, and debits her goods credit at the store. Same ledger entry and
 * store history as a till PIN; the approval replaces the PIN.
 * Idempotent per `idempotencyKey` (a replay debits nothing).
 */
export async function recordApprovedDeliverySpend(
  params: {
    idempotencyKey: string;
    ownerUserId: string;
    storeId: string;
    storeName: string;
    packageId: string;
    cycleStartDate: string;
    amountKobo: number;
    submittedByEmail: string;
  },
  deps: CarePassDeps = {},
): Promise<{ redemptionId: string; receiptCode: string }> {
  const repo = deps.repo ?? createMongoCarePassRepository();
  const now = (deps.now ?? (() => new Date()))();
  const profile = await repo.findProfileByUserId(params.ownerUserId);
  const available = await getBalanceKobo(
    { recipientId: params.ownerUserId, storeId: params.storeId, kind: "goods" },
    deps.creditsDeps,
  );
  if (available < params.amountKobo) {
    throw new CarePassError(
      409,
      "INSUFFICIENT_CREDITS",
      "Your credit at this store is lower than this receipt now. Tell us something's wrong so the store can resubmit.",
    );
  }
  const receiptCode = generateReceiptCode();
  const doc = await repo.insertRedemption({
    ownerUserId: params.ownerUserId,
    recipientFirstName: extractFirstName(profile?.name),
    packageId: params.packageId,
    cycleStartDate: params.cycleStartDate,
    storeId: params.storeId,
    storeName: params.storeName,
    cashierEmail: params.submittedByEmail.trim().toLowerCase(),
    tillAmountKobo: params.amountKobo,
    requestedAmountKobo: params.amountKobo,
    counterShortfallKobo: 0,
    availableAtRequestKobo: available,
    covered: true,
    crossStoreNotice: false,
    pinHash: null,
    pinSalt: null,
    pinCode: null,
    attempts: 0,
    maxAttempts: 0,
    status: "completed",
    receiptCode,
    expiresAt: now,
    completedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  const redemptionId = doc._id ? doc._id.toHexString() : "";
  try {
    await recordDebit(
      {
        idempotencyKey: params.idempotencyKey,
        recipientId: params.ownerUserId,
        storeId: params.storeId,
        cycleId: params.packageId,
        kind: "goods",
        amountKobo: params.amountKobo,
        redemptionId,
        note: `Personal Shopper delivery approved in app at ${params.storeName} (${receiptCode})`,
      },
      deps.creditsDeps,
    );
  } catch (error) {
    // Keep the store's history honest: no debit, no completed redemption.
    if (redemptionId) await repo.markExpired(redemptionId, now);
    if (error instanceof InsufficientCreditError) {
      throw new CarePassError(
        409,
        "INSUFFICIENT_CREDITS",
        "Your credit at this store is lower than this receipt now. Tell us something's wrong so the store can resubmit.",
      );
    }
    throw error;
  }
  return { redemptionId, receiptCode };
}

export const verifyPinSchema = z.object({
  redemptionId: z.string().trim().min(1, "Redemption ID is required."),
  storeId: z.string().trim().min(1, "Store ID is required."),
  pin: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Enter the 4-digit PIN shown on the customer's phone."),
});

export async function verifyRedemptionPin(
  rawInput: unknown,
  deps: CarePassDeps = {},
): Promise<VerifiedReceiptDto> {
  const parsed = verifyPinSchema.parse(rawInput);
  const repo = deps.repo ?? createMongoCarePassRepository();
  const now = (deps.now ?? (() => new Date()))();

  const doc = await repo.findRedemptionById(parsed.redemptionId);
  if (!doc || !doc._id) {
    throw new CarePassError(404, "REDEMPTION_NOT_FOUND", "Redemption request not found.");
  }

  // Strictly bind PIN to the initiating partner store.
  if (doc.storeId !== parsed.storeId) {
    throw new CarePassError(
      403,
      "STORE_MISMATCH",
      "This PIN belongs to a different partner store.",
    );
  }

  if (doc.status === "completed") {
    throw new CarePassError(
      409,
      "ALREADY_COMPLETED",
      "This redemption has already been completed.",
    );
  }

  if (doc.status === "cancelled") {
    throw new CarePassError(
      409,
      "CANCELLED_BY_CUSTOMER",
      "The customer cancelled this request on their phone.",
    );
  }

  if (doc.status === "locked") {
    throw new CarePassError(
      423,
      "PIN_LOCKED",
      "Too many wrong PIN attempts. Request a fresh approval from the customer.",
    );
  }

  if (doc.status !== "awaiting_pin") {
    throw new CarePassError(
      410,
      "PIN_EXPIRED",
      "This approval request is no longer active. Please enter the amount again.",
    );
  }

  if (doc.expiresAt.getTime() <= now.getTime()) {
    await repo.markExpired(parsed.redemptionId, now);
    throw new CarePassError(
      410,
      "PIN_EXPIRED",
      "This 4-digit PIN has expired (2-minute limit). Request a fresh approval.",
    );
  }

  if (!doc.pinHash || !doc.pinSalt || !verifyPinHash(parsed.pin, doc.pinSalt, doc.pinHash)) {
    const nextAttempts = doc.attempts + 1;
    const locked = nextAttempts >= doc.maxAttempts;
    await repo.incrementWrongAttempt(parsed.redemptionId, nextAttempts, locked, now);
    if (locked) {
      throw new CarePassError(
        423,
        "PIN_LOCKED",
        "PIN locked after 3 incorrect attempts. Request a fresh approval.",
      );
    }
    const remaining = doc.maxAttempts - nextAttempts;
    throw new CarePassError(
      400,
      "INVALID_PIN",
      `Incorrect PIN. ${remaining} ${remaining === 1 ? "attempt" : "attempts"} remaining.`,
    );
  }

  // Live re-check for any Personal Shopper delivery started during the 2-minute PIN window.
  if (repo.findBlockingPersonalShopperOrder) {
    const blockingOrder = await repo.findBlockingPersonalShopperOrder(doc.ownerUserId, doc.storeId);
    if (blockingOrder) {
      await repo.markExpired(parsed.redemptionId, now);
      throw new CarePassError(
        409,
        "PERSONAL_SHOPPER_IN_FLIGHT",
        blockingPersonalShopperMessage(blockingOrder),
      );
    }
  }

  // Live re-check right before completion so a concurrent redemption cannot double-spend.
  const liveKobo = await getBalanceKobo(
    { recipientId: doc.ownerUserId, storeId: doc.storeId, kind: "goods" },
    deps.creditsDeps,
  );
  if (liveKobo < doc.requestedAmountKobo) {
    await repo.markExpired(parsed.redemptionId, now);
    throw new CarePassError(409, "INSUFFICIENT_CREDITS", "Her credit changed. Please enter the till total again.");
  }

  const receiptCode = generateReceiptCode();
  const completed = await repo.completeAtomically({ id: parsed.redemptionId, storeId: parsed.storeId, receiptCode, now });
  if (!completed) {
    throw new CarePassError(409, "ALREADY_CONSUMED", "This PIN was already used or expired.");
  }

  // Debit her credit at this store. No payout is created: the store already has the money.
  try {
    await recordDebit(
      {
        idempotencyKey: `redemption:${parsed.redemptionId}`,
        recipientId: completed.ownerUserId,
        storeId: completed.storeId,
        cycleId: completed.packageId,
        kind: "goods",
        amountKobo: completed.requestedAmountKobo,
        redemptionId: parsed.redemptionId,
        note: `Care Pass redemption at ${completed.storeName} (${receiptCode})`,
      },
      deps.creditsDeps,
    );
  } catch (error) {
    if (error instanceof InsufficientCreditError) {
      throw new CarePassError(409, "INSUFFICIENT_CREDITS", "Her credit changed. Please enter the till total again.");
    }
    throw error;
  }

  // Shopping with this cycle's gifts uses up her basket at this store: it takes no more
  // gifts until her other baskets are done too. Never blocks the completed redemption.
  const closure = deps.basketClosure ?? (deps.repo ? null : createMongoBasketClosureStore());
  if (closure) {
    try {
      await closeBasketAfterStoreRedemption({ userId: completed.ownerUserId, storeId: completed.storeId }, closure, now);
    } catch (error) {
      void import("@/lib/observability/telemetry").then(({ reportMonitoredError }) =>
        reportMonitoredError("care_pass.close_basket_failed", error, { storeId: completed.storeId }),
      );
    }
  }

  if (!deps.repo) {
    void import("@/lib/lifecycle/dormancy").then(({ touchRecipientActivity }) =>
      touchRecipientActivity(completed.ownerUserId, now),
    );
  }

  return {
    redemptionId: parsed.redemptionId,
    receiptCode,
    storeName: completed.storeName,
    recipientFirstName: completed.recipientFirstName,
    amountKobo: completed.requestedAmountKobo,
    counterShortfallKobo: completed.counterShortfallKobo,
    completedAt: (completed.completedAt ?? now).toISOString(),
  };
}
