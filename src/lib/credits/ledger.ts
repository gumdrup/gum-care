import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CareCreditEntryDocument,
  type OrderPayerType,
  type PackageDocument,
} from "@/lib/db/collections";

export interface CareCreditSummary {
  fundedKobo: number;
  rolledInKobo: number;
  redeemedKobo: number;
  rolledOutKobo: number;
  refundReversedKobo: number;
  /** Spendable Care Credits remaining in this cycle: funded + rolledIn - redeemed - rolledOut - refundReversed (floored at 0). */
  availableKobo: number;
}

export function computeCycleCreditSummary(
  entries: ReadonlyArray<Pick<CareCreditEntryDocument, "type" | "amountKobo">>,
): CareCreditSummary {
  let fundedKobo = 0;
  let rolledInKobo = 0;
  let redeemedKobo = 0;
  let rolledOutKobo = 0;
  let refundReversedKobo = 0;

  for (const entry of entries) {
    const amt = Math.max(0, Math.round(entry.amountKobo));
    switch (entry.type) {
      case "contribution":
        fundedKobo += amt;
        break;
      case "rollover_in":
        rolledInKobo += amt;
        break;
      case "redemption":
        redeemedKobo += amt;
        break;
      case "rollover_out":
        rolledOutKobo += amt;
        break;
      case "refund_reversal":
        refundReversedKobo += amt;
        break;
    }
  }

  const availableKobo = Math.max(
    0,
    fundedKobo + rolledInKobo - redeemedKobo - rolledOutKobo - refundReversedKobo,
  );

  return {
    fundedKobo,
    rolledInKobo,
    redeemedKobo,
    rolledOutKobo,
    refundReversedKobo,
    availableKobo,
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: number }).code === 11000
  );
}

export interface CareCreditsStore {
  /** Inserts an entry idempotently by `idempotencyKey`. Returns false if already recorded. */
  insertEntryIdempotent(entry: CareCreditEntryDocument): Promise<boolean>;
  listEntriesForPackage(
    ownerUserId: string,
    packageId: string,
  ): Promise<CareCreditEntryDocument[]>;
  listEntriesForOwner(ownerUserId: string): Promise<CareCreditEntryDocument[]>;
  listPackagesForOwner(ownerUserId: string): Promise<PackageDocument[]>;
}

export interface CareCreditsDeps {
  store?: CareCreditsStore;
  now?: () => Date;
}

export function createMongoCareCreditsStore(): CareCreditsStore {
  return {
    async insertEntryIdempotent(entry) {
      const db = await getDb();
      const { careCreditEntries } = getCollections(db);
      try {
        await careCreditEntries.insertOne(entry);
        return true;
      } catch (error) {
        if (isDuplicateKeyError(error)) return false;
        throw error;
      }
    },

    async listEntriesForPackage(ownerUserId, packageId) {
      const db = await getDb();
      const { careCreditEntries } = getCollections(db);
      return careCreditEntries
        .find({ ownerUserId, packageId })
        .sort({ createdAt: 1 })
        .toArray();
    },

    async listEntriesForOwner(ownerUserId) {
      const db = await getDb();
      const { careCreditEntries } = getCollections(db);
      return careCreditEntries
        .find({ ownerUserId })
        .sort({ createdAt: 1 })
        .toArray();
    },

    async listPackagesForOwner(ownerUserId) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages
        .find({ userId: ownerUserId })
        .sort({ cycleStartDate: 1 })
        .toArray();
    },
  };
}

/**
 * Credits 100% of a settled order's gifted items subtotal into the recipient's
 * Care Credits ledger for the target cycle. Idempotent per (orderReference, packageId).
 */
export async function recordContributionCredit(
  params: {
    ownerUserId: string;
    packageId: string;
    cycleStartDate: string;
    amountKobo: number;
    orderReference: string;
    payerType: OrderPayerType;
    note?: string | null;
  },
  deps: CareCreditsDeps = {},
): Promise<boolean> {
  if (!Number.isInteger(params.amountKobo) || params.amountKobo <= 0) {
    return false;
  }
  const store = deps.store ?? createMongoCareCreditsStore();
  const now = (deps.now ?? (() => new Date()))();

  return store.insertEntryIdempotent({
    idempotencyKey: `contribution:${params.orderReference}:${params.packageId}`,
    ownerUserId: params.ownerUserId,
    packageId: params.packageId,
    cycleStartDate: params.cycleStartDate,
    type: "contribution",
    amountKobo: params.amountKobo,
    sourceRef: params.orderReference,
    payerType: params.payerType,
    storeId: null,
    note: params.note ?? null,
    createdAt: now,
  });
}

/**
 * Debits Care Credits when redeemed in-store or via Personal Shopper.
 * Idempotent per redemptionRef.
 */
export async function recordRedemptionDebit(
  params: {
    ownerUserId: string;
    packageId: string;
    cycleStartDate: string;
    amountKobo: number;
    redemptionRef: string;
    storeId: string;
    note?: string | null;
  },
  deps: CareCreditsDeps = {},
): Promise<boolean> {
  if (!Number.isInteger(params.amountKobo) || params.amountKobo <= 0) {
    return false;
  }
  const store = deps.store ?? createMongoCareCreditsStore();
  const now = (deps.now ?? (() => new Date()))();

  return store.insertEntryIdempotent({
    idempotencyKey: `redemption:${params.redemptionRef}`,
    ownerUserId: params.ownerUserId,
    packageId: params.packageId,
    cycleStartDate: params.cycleStartDate,
    type: "redemption",
    amountKobo: params.amountKobo,
    sourceRef: params.redemptionRef,
    payerType: null,
    storeId: params.storeId,
    note: params.note ?? null,
    createdAt: now,
  });
}

export async function getCycleCreditSummary(
  ownerUserId: string,
  packageId: string,
  deps: CareCreditsDeps = {},
): Promise<CareCreditSummary> {
  const store = deps.store ?? createMongoCareCreditsStore();
  const entries = await store.listEntriesForPackage(ownerUserId, packageId);
  return computeCycleCreditSummary(entries);
}
