import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type StoreCreditEntryDocument,
  type StoreCreditKind,
} from "@/lib/db/collections";

/**
 * Store-bound credit ledger.
 *
 * Gumdrup never holds gift money: the store's share is split to the store at payment.
 * An entry here records how much a store owes a recipient. Her balance at a store,
 * for a kind, is the sum of signed `amountKobo` across her entries for that pair.
 * There is no stored balance field anywhere, by design.
 *
 * - `credit`     + written only after a verified payment success event
 * - `debit`      - redemption (goods) or dispatch/rider spend (delivery); never creates a payout
 * - `rollover`   ± moves an unspent balance into her current cycle at the SAME store
 * - `adjustment` ± Root-only manual correction, with a note
 */

export class InsufficientCreditError extends Error {
  readonly availableKobo: number;
  constructor(availableKobo: number) {
    super("Not enough credit at this store.");
    this.name = "InsufficientCreditError";
    this.availableKobo = availableKobo;
  }
}

export interface StoreCreditStore {
  /** Inserts an entry. Returns false when its idempotency key already exists. */
  insertIdempotent(entry: StoreCreditEntryDocument): Promise<boolean>;
  /** Removes an entry this process just wrote (used only to undo an overspending debit). */
  deleteByKey(idempotencyKey: string): Promise<void>;
  listForRecipient(recipientId: string): Promise<StoreCreditEntryDocument[]>;
  listForStore(storeId: string): Promise<StoreCreditEntryDocument[]>;
}

export interface StoreCreditDeps {
  store?: StoreCreditStore;
  now?: () => Date;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: number }).code === 11000
  );
}

export function createMongoStoreCreditStore(): StoreCreditStore {
  return {
    async insertIdempotent(entry) {
      const db = await getDb();
      try {
        await getCollections(db).storeCreditEntries.insertOne(entry);
        return true;
      } catch (error) {
        if (isDuplicateKeyError(error)) return false;
        throw error;
      }
    },
    async deleteByKey(idempotencyKey) {
      const db = await getDb();
      await getCollections(db).storeCreditEntries.deleteOne({ idempotencyKey });
    },
    async listForRecipient(recipientId) {
      const db = await getDb();
      return getCollections(db)
        .storeCreditEntries.find({ recipientId })
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
    },
    async listForStore(storeId) {
      const db = await getDb();
      return getCollections(db)
        .storeCreditEntries.find({ storeId })
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
    },
  };
}

/** In-memory ledger for tests. Enforces the same idempotency-key uniqueness as the index. */
export function createInMemoryStoreCreditStore(): StoreCreditStore & {
  entries: StoreCreditEntryDocument[];
} {
  const entries: StoreCreditEntryDocument[] = [];
  return {
    entries,
    async insertIdempotent(entry) {
      if (entries.some((e) => e.idempotencyKey === entry.idempotencyKey)) return false;
      entries.push({ ...entry });
      return true;
    },
    async deleteByKey(key) {
      const i = entries.findIndex((e) => e.idempotencyKey === key);
      if (i >= 0) entries.splice(i, 1);
    },
    async listForRecipient(recipientId) {
      return entries.filter((e) => e.recipientId === recipientId);
    },
    async listForStore(storeId) {
      return entries.filter((e) => e.storeId === storeId);
    },
  };
}

function storeOf(deps: StoreCreditDeps): StoreCreditStore {
  return deps.store ?? createMongoStoreCreditStore();
}

function clock(deps: StoreCreditDeps): Date {
  return (deps.now ?? (() => new Date()))();
}

export function sumEntries(entries: ReadonlyArray<Pick<StoreCreditEntryDocument, "amountKobo">>): number {
  return entries.reduce((sum, e) => sum + e.amountKobo, 0);
}

export interface StoreBalance {
  storeId: string;
  kind: StoreCreditKind;
  balanceKobo: number;
}

/** Balances per (store, kind), summed across every cycle. Rollover entries net to zero. */
export function computeStoreBalances(
  entries: ReadonlyArray<StoreCreditEntryDocument>,
): StoreBalance[] {
  const byKey = new Map<string, StoreBalance>();
  for (const e of entries) {
    const key = `${e.storeId}|${e.kind}`;
    const current = byKey.get(key) ?? { storeId: e.storeId, kind: e.kind, balanceKobo: 0 };
    current.balanceKobo += e.amountKobo;
    byKey.set(key, current);
  }
  return Array.from(byKey.values());
}

export async function getBalanceKobo(
  params: { recipientId: string; storeId: string; kind: StoreCreditKind },
  deps: StoreCreditDeps = {},
): Promise<number> {
  const entries = await storeOf(deps).listForRecipient(params.recipientId);
  return sumEntries(
    entries.filter((e) => e.storeId === params.storeId && e.kind === params.kind),
  );
}

export async function listBalancesForRecipient(
  recipientId: string,
  deps: StoreCreditDeps = {},
): Promise<StoreBalance[]> {
  const entries = await storeOf(deps).listForRecipient(recipientId);
  return computeStoreBalances(entries);
}

function assertPositiveKobo(amountKobo: number): void {
  if (!Number.isInteger(amountKobo) || amountKobo <= 0) {
    throw new RangeError("Ledger amounts must be positive integer kobo.");
  }
}

/**
 * Credits her after a verified payment. Idempotent per (order, kind), so a replayed
 * webhook never writes a second entry.
 */
export async function recordPaymentCredit(
  params: {
    recipientId: string;
    storeId: string;
    cycleId: string;
    kind: StoreCreditKind;
    amountKobo: number;
    orderId: string;
    /** Tracing only: balances stay per store. */
    basketId?: string | null;
    note?: string | null;
  },
  deps: StoreCreditDeps = {},
): Promise<boolean> {
  assertPositiveKobo(params.amountKobo);
  return storeOf(deps).insertIdempotent({
    basketId: params.basketId ?? null,
    idempotencyKey: `credit:${params.orderId}:${params.kind}`,
    recipientId: params.recipientId,
    storeId: params.storeId,
    cycleId: params.cycleId,
    kind: params.kind,
    type: "credit",
    amountKobo: params.amountKobo,
    orderId: params.orderId,
    redemptionId: null,
    note: params.note ?? null,
    createdAt: clock(deps),
  });
}

/**
 * Spends credit at one store. Refuses to overspend: after writing, it re-reads the
 * balance and undoes its own entry if a concurrent debit took it below zero.
 * Idempotent per `idempotencyKey`. Returns false if this debit was already recorded.
 */
export async function recordDebit(
  params: {
    idempotencyKey: string;
    recipientId: string;
    storeId: string;
    cycleId: string;
    kind: StoreCreditKind;
    amountKobo: number;
    redemptionId?: string | null;
    orderId?: string | null;
    note?: string | null;
  },
  deps: StoreCreditDeps = {},
): Promise<boolean> {
  assertPositiveKobo(params.amountKobo);
  const ledger = storeOf(deps);
  const scope = { recipientId: params.recipientId, storeId: params.storeId, kind: params.kind };

  const existing = await ledger.listForRecipient(params.recipientId);
  // A replay of a debit that was already recorded is a no-op, never an "insufficient" error.
  if (existing.some((e) => e.idempotencyKey === params.idempotencyKey)) return false;
  const before = sumEntries(
    existing.filter((e) => e.storeId === scope.storeId && e.kind === scope.kind),
  );
  if (before < params.amountKobo) throw new InsufficientCreditError(before);

  const inserted = await ledger.insertIdempotent({
    idempotencyKey: params.idempotencyKey,
    recipientId: params.recipientId,
    storeId: params.storeId,
    cycleId: params.cycleId,
    kind: params.kind,
    type: "debit",
    amountKobo: -params.amountKobo,
    orderId: params.orderId ?? null,
    redemptionId: params.redemptionId ?? null,
    note: params.note ?? null,
    createdAt: clock(deps),
  });
  if (!inserted) return false;

  const after = await getBalanceKobo(scope, deps);
  if (after < 0) {
    await ledger.deleteByKey(params.idempotencyKey);
    throw new InsufficientCreditError(after + params.amountKobo);
  }
  return true;
}

/** Root-only manual correction (the refund path). Signed amount; requires a note. */
export async function recordAdjustment(
  params: {
    idempotencyKey: string;
    recipientId: string;
    storeId: string;
    cycleId: string;
    kind: StoreCreditKind;
    amountKobo: number;
    note: string;
    actorEmail: string;
    orderId?: string | null;
  },
  deps: StoreCreditDeps = {},
): Promise<boolean> {
  if (!Number.isInteger(params.amountKobo) || params.amountKobo === 0) {
    throw new RangeError("Adjustments must be a non-zero integer number of kobo.");
  }
  if (!params.note.trim()) throw new RangeError("Adjustments need a note.");
  if (params.amountKobo < 0) {
    const balance = await getBalanceKobo(
      { recipientId: params.recipientId, storeId: params.storeId, kind: params.kind },
      deps,
    );
    if (balance + params.amountKobo < 0) throw new InsufficientCreditError(balance);
  }
  return storeOf(deps).insertIdempotent({
    idempotencyKey: params.idempotencyKey,
    recipientId: params.recipientId,
    storeId: params.storeId,
    cycleId: params.cycleId,
    kind: params.kind,
    type: "adjustment",
    amountKobo: params.amountKobo,
    orderId: params.orderId ?? null,
    redemptionId: null,
    note: params.note.trim(),
    actorEmail: params.actorEmail.trim().toLowerCase(),
    createdAt: clock(deps),
  });
}

/**
 * Moves every unspent (store, kind) balance from earlier cycles into her current cycle,
 * at the SAME store. Credit never moves between stores: it stays "Credit at <store>"
 * even if she picks another store for the new cycle.
 *
 * Safe to call on every read. Each transfer is a pair of `rollover` entries whose keys
 * include the source group's entry count, so the same state never rolls twice and a
 * later late entry on an old cycle still rolls forward.
 */
export async function rollOverToCycle(
  params: { recipientId: string; activeCycleId: string },
  deps: StoreCreditDeps = {},
): Promise<number> {
  const ledger = storeOf(deps);
  const entries = await ledger.listForRecipient(params.recipientId);
  const groups = new Map<string, StoreCreditEntryDocument[]>();
  for (const e of entries) {
    if (e.cycleId === params.activeCycleId) continue;
    const key = `${e.cycleId}|${e.storeId}|${e.kind}`;
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }

  const now = clock(deps);
  let moved = 0;
  for (const group of groups.values()) {
    const balance = sumEntries(group);
    if (balance <= 0) continue;
    const { cycleId, storeId, kind } = group[0]!;
    const base = `rollover:${cycleId}->${params.activeCycleId}:${storeId}:${kind}:${group.length}`;
    const common = { recipientId: params.recipientId, storeId, kind, type: "rollover" as const };
    const outOk = await ledger.insertIdempotent({
      ...common,
      idempotencyKey: `${base}:out`,
      cycleId,
      amountKobo: -balance,
      note: "Rolled over to the next cycle at the same store",
      createdAt: now,
    });
    // The "in" half is written even when "out" was a replay, so a crash between the two heals.
    await ledger.insertIdempotent({
      ...common,
      idempotencyKey: `${base}:in`,
      cycleId: params.activeCycleId,
      amountKobo: balance,
      note: "Rolled over from an earlier cycle at the same store",
      createdAt: now,
    });
    if (outOk) moved += balance;
  }
  return moved;
}

export interface StoreLedgerTotals {
  storeId: string;
  /** Sum of payment credits (what the store has received for her). */
  creditedKobo: number;
  /** Sum of debits (what she has spent there), as a positive number. */
  redeemedKobo: number;
  /** Sum of manual adjustments (signed). */
  adjustedKobo: number;
  /** What the store still owes customers: credited - redeemed + adjusted. */
  outstandingKobo: number;
  /**
   * The same outstanding amount by kind. `goods` is money she can spend at the till;
   * `delivery` is "concierge credit": the Personal Shopper service (store's concierge
   * share + delivery) paid in advance, owed as a delivery rather than as money.
   */
  outstandingByKind: Record<StoreCreditKind, number>;
}

export function computeStoreLedgerTotals(
  storeId: string,
  entries: ReadonlyArray<StoreCreditEntryDocument>,
): StoreLedgerTotals {
  let creditedKobo = 0;
  let redeemedKobo = 0;
  let adjustedKobo = 0;
  const outstandingByKind: Record<StoreCreditKind, number> = { goods: 0, delivery: 0 };
  for (const e of entries) {
    if (e.type === "credit") creditedKobo += e.amountKobo;
    else if (e.type === "debit") redeemedKobo += -e.amountKobo;
    else if (e.type === "adjustment") adjustedKobo += e.amountKobo;
    else continue;
    outstandingByKind[e.kind] += e.amountKobo;
  }
  return {
    storeId,
    creditedKobo,
    redeemedKobo,
    adjustedKobo,
    outstandingKobo: creditedKobo - redeemedKobo + adjustedKobo,
    outstandingByKind,
  };
}
