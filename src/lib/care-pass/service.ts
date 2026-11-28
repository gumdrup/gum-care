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
  type RecipientProfileDocument,
  type WishlistDocument,
} from "@/lib/db/collections";
import {
  getCycleCreditSummary,
  recordRedemptionDebit,
  type CareCreditsDeps,
} from "@/lib/credits/ledger";
import { ensureCycleRolloverForOwner } from "@/lib/credits/rollover";
import { formatStoreDisplayName } from "@/lib/stores/service";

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
  availableKobo: number;
  fundedKobo: number;
  rolledInKobo: number;
  redeemedKobo: number;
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
      requestedAmountKobo: number;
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
      pinCode: string;
      expiresAt: string;
      crossStoreNotice: boolean;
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
}

export interface CarePassDeps {
  repo?: CarePassRepository;
  creditsDeps?: CareCreditsDeps;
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
 * iOS/Android cameras open the Partner Store Redeem screen directly instead
 * of displaying "No usable data found" for plain-text QR payloads.
 */
export function buildCarePassQrUrl(
  code: string,
  tokenSecret: string,
  origin?: string,
): string {
  const token = signCarePassQrPayload(code, tokenSecret);
  const base = resolveCarePassOrigin(origin);
  return `${base}/partner?pass=${token}`;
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
      return partnerStores.findOne({ _id: new ObjectId(storeId), active: true });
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

  let summary = {
    fundedKobo: 0,
    rolledInKobo: 0,
    redeemedKobo: 0,
    availableKobo: 0,
  };

  if (activePkg?._id) {
    const rolled = await ensureCycleRolloverForOwner(
      {
        ownerUserId: userId,
        activePackageId: activePkg._id.toHexString(),
        activeCycleStartDate: activePkg.cycleStartDate,
      },
      deps.creditsDeps,
    );
    summary = {
      fundedKobo: rolled.activeCycleSummary.fundedKobo,
      rolledInKobo: rolled.activeCycleSummary.rolledInKobo,
      redeemedKobo: rolled.activeCycleSummary.redeemedKobo,
      availableKobo: rolled.activeCycleSummary.availableKobo,
    };
  }

  return {
    code: pass.code,
    qrPayload: buildCarePassQrUrl(pass.code, pass.tokenSecret),
    ...summary,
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
    throw new CarePassError(404, "STORE_NOT_FOUND", "Partner store is not active.");
  }

  const [profile, wishlist, activePkg] = await Promise.all([
    repo.findProfileByUserId(pass.userId),
    repo.findWishlistByUserId(pass.userId),
    repo.findActivePackageForUser(pass.userId),
  ]);

  const recipientFirstName = extractFirstName(profile?.name);
  const storeDisplayName = formatStoreDisplayName(store.name, store.branchName);

  // Determine whether her basket was curated at another store (cross-store heads-up).
  const curatedStoreIds = Array.from(
    new Set(
      (wishlist?.items ?? [])
        .map((item) => item.storeId?.trim() || "")
        .filter(Boolean),
    ),
  );
  const crossStoreNotice =
    curatedStoreIds.length > 0 && !curatedStoreIds.includes(parsed.storeId);

  let availableKobo = 0;
  let packageId = "none";
  let cycleStartDate = now.toISOString().slice(0, 10);

  if (activePkg?._id) {
    packageId = activePkg._id.toHexString();
    cycleStartDate = activePkg.cycleStartDate;
    const rollover = await ensureCycleRolloverForOwner(
      {
        ownerUserId: pass.userId,
        activePackageId: packageId,
        activeCycleStartDate: cycleStartDate,
      },
      deps.creditsDeps,
    );
    availableKobo = rollover.activeCycleSummary.availableKobo;
  }

  // Expire any older unfinished prompt for this customer so only the latest till request is live.
  await repo.expireOtherPendingForOwner(pass.userId, now);

  const expiresAt = new Date(now.getTime() + PIN_TTL_MS);
  const covered = availableKobo >= parsed.amountKobo;

  if (!covered) {
    const doc = await repo.insertRedemption({
      ownerUserId: pass.userId,
      recipientFirstName,
      packageId,
      cycleStartDate,
      storeId: parsed.storeId,
      storeName: storeDisplayName,
      cashierEmail: cashierEmail.trim().toLowerCase(),
      requestedAmountKobo: parsed.amountKobo,
      availableAtRequestKobo: availableKobo,
      covered: false,
      crossStoreNotice,
      pinHash: null,
      pinSalt: null,
      pinCode: null,
      attempts: 0,
      maxAttempts: PIN_MAX_ATTEMPTS,
      status: "insufficient_credits",
      receiptCode: null,
      payoutId: null,
      expiresAt,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    return {
      redemptionId: doc._id ? doc._id.toHexString() : "",
      status: "insufficient_credits",
      recipientFirstName,
      storeName: storeDisplayName,
      requestedAmountKobo: parsed.amountKobo,
      message: "Please check with customer to adjust or split the amount.",
    };
  }

  const pin = (deps.randomPin ?? generateFourDigitPin)();
  const pinSalt = crypto.randomBytes(16).toString("hex");
  const pinHash = hashPin(pin, pinSalt);

  const doc = await repo.insertRedemption({
    ownerUserId: pass.userId,
    recipientFirstName,
    packageId,
    cycleStartDate,
    storeId: parsed.storeId,
    storeName: storeDisplayName,
    cashierEmail: cashierEmail.trim().toLowerCase(),
    requestedAmountKobo: parsed.amountKobo,
    availableAtRequestKobo: availableKobo,
    covered: true,
    crossStoreNotice,
    pinHash,
    pinSalt,
    pinCode: pin,
    attempts: 0,
    maxAttempts: PIN_MAX_ATTEMPTS,
    status: "awaiting_pin",
    receiptCode: null,
    payoutId: null,
    expiresAt,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
  });

  return {
    redemptionId: doc._id ? doc._id.toHexString() : "",
    status: "awaiting_pin",
    recipientFirstName,
    storeName: storeDisplayName,
    requestedAmountKobo: parsed.amountKobo,
    expiresAt: expiresAt.toISOString(),
    crossStoreNotice,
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
        pinCode: latest.pinCode,
        expiresAt: latest.expiresAt.toISOString(),
        crossStoreNotice: latest.crossStoreNotice,
      };
    }

    if (latest.status === "insufficient_credits") {
      return {
        id,
        status: "insufficient_credits",
        storeName: latest.storeName,
        requestedAmountKobo: latest.requestedAmountKobo,
        availableKobo: latest.availableAtRequestKobo,
        shortfallKobo: Math.max(
          0,
          latest.requestedAmountKobo - latest.availableAtRequestKobo,
        ),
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

  // Live balance re-check right before atomic completion to prevent concurrent double-spend.
  const liveSummary = await getCycleCreditSummary(
    doc.ownerUserId,
    doc.packageId,
    deps.creditsDeps,
  );
  if (liveSummary.availableKobo < doc.requestedAmountKobo) {
    await repo.markExpired(parsed.redemptionId, now);
    throw new CarePassError(
      409,
      "INSUFFICIENT_CREDITS",
      "Please check with customer to adjust or split the amount.",
    );
  }

  const receiptCode = generateReceiptCode();
  const completed = await repo.completeAtomically({
    id: parsed.redemptionId,
    storeId: parsed.storeId,
    receiptCode,
    now,
  });

  if (!completed) {
    throw new CarePassError(
      409,
      "ALREADY_CONSUMED",
      "This PIN was already used or expired.",
    );
  }

  // Debit Care Credits ledger idempotently (keyed on redemptionId).
  await recordRedemptionDebit(
    {
      ownerUserId: completed.ownerUserId,
      packageId: completed.packageId,
      cycleStartDate: completed.cycleStartDate,
      amountKobo: completed.requestedAmountKobo,
      redemptionRef: parsed.redemptionId,
      storeId: completed.storeId,
      note: `Care Pass redemption at ${completed.storeName} (${receiptCode})`,
    },
    deps.creditsDeps,
  );

  return {
    redemptionId: parsed.redemptionId,
    receiptCode,
    storeName: completed.storeName,
    recipientFirstName: completed.recipientFirstName,
    amountKobo: completed.requestedAmountKobo,
    completedAt: (completed.completedAt ?? now).toISOString(),
  };
}
