import {
  computeCycleCreditSummary,
  createMongoCareCreditsStore,
  type CareCreditsDeps,
  type CareCreditSummary,
} from "./ledger";

export interface RolloverAllocatableItem {
  productId: string;
  priceKobo: number;
}

export interface RolloverAllocationResult {
  /** Product IDs dynamically covered by rollover credits (NEVER locked). */
  rolloverCoveredProductIds: string[];
  allocatedRolloverKobo: number;
  remainingUnallocatedRolloverKobo: number;
}

/**
 * Dynamically allocates rolled-in Care Credits across unpaid basket items.
 *
 * Crucial design invariant: rollover-covered items are NOT locked. If the woman
 * swaps or removes a rollover-covered item, calling this function on her updated
 * basket automatically re-allocates her rollover credits to the new items.
 */
export function allocateRolloverAcrossBasket(params: {
  items: ReadonlyArray<RolloverAllocatableItem>;
  rolledInKobo: number;
  paidProductIds: ReadonlySet<string>;
}): RolloverAllocationResult {
  let remaining = Math.max(0, Math.round(params.rolledInKobo));
  const covered: string[] = [];
  let allocated = 0;

  for (const item of params.items) {
    if (params.paidProductIds.has(item.productId)) {
      continue;
    }
    const price = Math.max(0, Math.round(item.priceKobo));
    if (price <= 0) continue;
    if (remaining >= price) {
      covered.push(item.productId);
      remaining -= price;
      allocated += price;
    }
  }

  return {
    rolloverCoveredProductIds: covered,
    allocatedRolloverKobo: allocated,
    remainingUnallocatedRolloverKobo: remaining,
  };
}

export interface CycleRolloverOutcome {
  rolledOverKobo: number;
  activeCycleSummary: CareCreditSummary;
}

/**
 * Automatically rolls any unspent Care Credits from earlier cycles
 * (`cycleStartDate < activeCycleStartDate`) into the active cycle.
 *
 * Safe to invoke on read (idempotent via unique `idempotencyKey` per prior -> active pair).
 */
export async function ensureCycleRolloverForOwner(
  params: {
    ownerUserId: string;
    activePackageId: string;
    activeCycleStartDate: string;
  },
  deps: CareCreditsDeps = {},
): Promise<CycleRolloverOutcome> {
  const store = deps.store ?? createMongoCareCreditsStore();
  const now = (deps.now ?? (() => new Date()))();

  const [packages, allEntries] = await Promise.all([
    store.listPackagesForOwner(params.ownerUserId),
    store.listEntriesForOwner(params.ownerUserId),
  ]);

  const entriesByPackage = new Map<string, typeof allEntries>();
  for (const entry of allEntries) {
    const list = entriesByPackage.get(entry.packageId) ?? [];
    list.push(entry);
    entriesByPackage.set(entry.packageId, list);
  }

  let rolledOverKobo = 0;

  for (const pkg of packages) {
    const priorPackageId = pkg._id ? pkg._id.toHexString() : "";
    if (!priorPackageId || priorPackageId === params.activePackageId) {
      continue;
    }
    if (pkg.cycleStartDate >= params.activeCycleStartDate) {
      continue;
    }

    const priorEntries = entriesByPackage.get(priorPackageId) ?? [];
    const priorSummary = computeCycleCreditSummary(priorEntries);
    if (priorSummary.availableKobo <= 0) {
      continue;
    }

    const transferKobo = priorSummary.availableKobo;
    const outKey = `rollover_out:${priorPackageId}->${params.activePackageId}`;
    const inKey = `rollover_in:${priorPackageId}->${params.activePackageId}`;

    const recordedOut = await store.insertEntryIdempotent({
      idempotencyKey: outKey,
      ownerUserId: params.ownerUserId,
      packageId: priorPackageId,
      cycleStartDate: pkg.cycleStartDate,
      type: "rollover_out",
      amountKobo: transferKobo,
      sourceRef: params.activePackageId,
      payerType: null,
      storeId: null,
      note: `Rolled over to cycle ${params.activeCycleStartDate}`,
      createdAt: now,
    });

    if (recordedOut) {
      await store.insertEntryIdempotent({
        idempotencyKey: inKey,
        ownerUserId: params.ownerUserId,
        packageId: params.activePackageId,
        cycleStartDate: params.activeCycleStartDate,
        type: "rollover_in",
        amountKobo: transferKobo,
        sourceRef: priorPackageId,
        payerType: null,
        storeId: null,
        note: `Rolled in from cycle ${pkg.cycleStartDate}`,
        createdAt: now,
      });
      rolledOverKobo += transferKobo;
    }
  }

  const activeEntries = await store.listEntriesForPackage(
    params.ownerUserId,
    params.activePackageId,
  );
  return {
    rolledOverKobo,
    activeCycleSummary: computeCycleCreditSummary(activeEntries),
  };
}
