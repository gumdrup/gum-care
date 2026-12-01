import crypto from "node:crypto";
import { z } from "zod";
import { calculateRestockSchedule, type CycleSchedule } from "@/lib/cycle/calculator";
import { formatProductWithBrand } from "@/lib/catalogue/brands";
import { createMongoStoreCreditStore, recordPaymentCredit, type StoreCreditDeps } from "@/lib/credits/ledger";
import type {
  BasketDocument,
  FeeBearer,
  GiftItemDocument,
  OrderDocument,
  OrderFeeSnapshot,
  OrderKind,
  OrderLine,
  OrderLineBreakdown,
  OrderPayerType,
  PackageDocument,
  PartnerStoreDocument,
  RecipientProfileDocument,
  RefundDueDocument,
} from "@/lib/db/collections";
import { getPaymentProvider, type PaymentProvider } from "@/lib/payments";
import { isBasketClosed } from "@/lib/cycle/basket-closure";
import { checkSplitPayment, estimateProviderFeesKobo, isSplitConfirmed } from "@/lib/payments/split-guard";
import type { RootAlertSender } from "@/lib/notifications/root-alerts";
import { formatKobo } from "@/lib/money";
import { computePaymentBreakdown, serviceRuleFromSettings, vatInsideKobo } from "@/lib/pricing/fees";
import {
  buildPersonalShopperSummary,
  completeDeliveryShortfallAndDispatch,
  createMongoPersonalShopperRepository,
  createPersonalShopperOrderOnSettlement,
  prepareDeliveryShortfall,
  settleRiderTopUp,
  type PersonalShopperDeps,
  type PersonalShopperSummaryDto,
} from "@/lib/personal-shopper/service";
import {
  isProfileReadyForDelivery,
  isProfileReadyForPublicSharing,
  normalizeItemQuantity,
} from "@/lib/profile/service";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import type { AppSettings } from "@/lib/settings/schema";
import { findApprovedStoreProductsByIds, type StoreProductDto } from "@/lib/stores/products";
import { formatStoreDisplayName, isStoreSelectable, storeAcceptsWalkIns } from "@/lib/stores/service";
import { normalizeUsername } from "@/lib/username/rules";
import { createMongoGiftStore, packageIdOf, type GiftStore } from "./store";

/**
 * Gift checkout and settlement.
 *
 * Gumdrup never holds gift money. Each cycle is pinned to one store; every payment is
 * initialised as a split where `storeShareKobo` goes to that store's subaccount and only
 * the service charge (+ Gumdrup's 25% of the concierge fee) stays in the main account.
 * After a verified success webhook her credit is written to the store-bound ledger.
 */

export const REMINDER_CONSENT_TEXT_VERSION = "2026-11-v1";

export class GiftingError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "GiftingError";
    this.status = status;
    this.code = code;
  }
}

export interface GiftingDeps {
  store?: GiftStore;
  settingsDeps?: SettingsServiceDeps;
  creditsDeps?: StoreCreditDeps;
  personalShopperDeps?: PersonalShopperDeps;
  findApprovedStoreProductsByIds?: (ids: string[]) => Promise<StoreProductDto[]>;
  provider?: PaymentProvider;
  now?: () => Date;
  randomId?: () => string;
  /** Optional hook invoked when a package's basket fills up and becomes Open. */
  onPackageFull?: (packageId: string) => Promise<void>;
  /** Root admin alert sender (defaults to SMTP to ROOT_ADMIN_EMAILS). */
  rootAlerts?: RootAlertSender;
}

async function alertRoot(deps: GiftingDeps, subject: string, lines: string[]): Promise<void> {
  try {
    const send = deps.rootAlerts ?? (await import("@/lib/notifications/root-alerts")).sendRootAlertEmail;
    await send({ subject, lines });
  } catch {
    // Alerts are best-effort; the decision has already been made safely.
  }
}

function logGuard(deps: GiftingDeps, event: string, context: Record<string, unknown>): void {
  if (process.env.NODE_ENV === "test" || deps.store) return;
  void import("@/lib/observability/telemetry").then(({ reportMonitoredError }) =>
    reportMonitoredError(event, new Error(event), context),
  );
}

function clock(deps: GiftingDeps): Date {
  return (deps.now ?? (() => new Date()))();
}

function storeOf(deps: GiftingDeps): GiftStore {
  return deps.store ?? createMongoGiftStore();
}

function newId(deps: GiftingDeps): string {
  return (deps.randomId ?? (() => crypto.randomBytes(16).toString("hex")))();
}

function psDeps(deps: GiftingDeps): PersonalShopperDeps {
  return { creditsDeps: deps.creditsDeps, settingsDeps: deps.settingsDeps, now: deps.now, ...deps.personalShopperDeps };
}

/** Today's calendar date in Nigeria (UTC+1), as YYYY-MM-DD. Gifting closes at the end of the cutoff day. */
export function lagosDate(now: Date): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

type ReadyProfile = RecipientProfileDocument & {
  city: string;
  citySlug: string;
  zone: string;
  restockDate: string;
};

function isReadyPublic(profile: RecipientProfileDocument): profile is ReadyProfile & { username: string } {
  return isProfileReadyForPublicSharing(profile);
}

function isReadyForOwner(profile: RecipientProfileDocument): profile is ReadyProfile {
  return isProfileReadyForDelivery(profile);
}

/**
 * Finds the package a gift made today goes into. If this cycle's gifting cutoff has passed,
 * the gift goes into her NEXT package automatically.
 */
export function resolveTargetSchedule(params: {
  profile: ReadyProfile;
  settings: AppSettings;
  now: Date;
  /** Only accept a package whose cycle starts after this date (used to roll to "the next one"). */
  afterCycleStart?: string;
}): { schedule: CycleSchedule; rolledForward: boolean } {
  const today = lagosDate(params.now);
  const base = {
    restockDate: params.profile.restockDate,
    restockIntervalCycles: params.profile.restockIntervalCycles ?? 1,
    giftingCutoffDaysBeforeRestock: params.settings.giftingCutoffDaysBeforePeriod,
  };
  try {
    // Her current cycle: the next restock day from today. Gifts go there unless its cutoff passed.
    const current = calculateRestockSchedule({ ...base, restockOnOrAfter: today });
    const schedule = calculateRestockSchedule({
      ...base,
      cutoffOnOrAfter: today,
      ...(params.afterCycleStart ? { restockAfter: params.afterCycleStart } : {}),
    });
    return { schedule, rolledForward: schedule.restockDate !== current.restockDate };
  } catch {
    throw new GiftingError(503, "NO_PACKAGE", "Gifting is not available for this list right now.");
  }
}

interface ListEntry {
  id: string;
  basketId: string;
  name: string;
  description: string;
  photoUrl: string;
  quantity: number;
  unitPriceKobo: number;
  /** unitPriceKobo × quantity at the store's CURRENT price. */
  priceKobo: number;
  brandName: string | null;
}

/** One basket as gifting sees it: its store, and its items at that store's current prices. */
interface BasketContext {
  basket: BasketDocument;
  basketId: string;
  store: PartnerStoreDocument | null;
  catalogue: Map<string, ListEntry>;
  listedProductIds: string[];
}

interface GiftContext {
  profile: ReadyProfile;
  settings: AppSettings;
  pkg: PackageDocument;
  packageId: string;
  schedule: CycleSchedule;
  rolledForward: boolean;
  rolloverReason: "cycle_filled" | "cutoff_passed" | "cycle_closed" | null;
  /** Her open baskets in priority order. Closed baskets are hidden from givers. */
  baskets: BasketContext[];
  /** Baskets she already used this cycle: hidden from givers until the cycle rolls over. */
  closedThisCycle: string[];
  /** Union of every basket's items, keyed by product id (a product belongs to one basket). */
  catalogue: Map<string, ListEntry>;
  listedProductIds: string[];
}

type ContextResult =
  | { kind: "ok"; ctx: GiftContext }
  | { kind: "redirect"; targetUsername: string }
  | { kind: "not_found" };

async function loadStoreProducts(ids: string[], deps: GiftingDeps): Promise<StoreProductDto[]> {
  if (ids.length === 0) return [];
  if (deps.findApprovedStoreProductsByIds) return deps.findApprovedStoreProductsByIds(ids);
  if (deps.store) return [];
  return findApprovedStoreProductsByIds(ids);
}

/**
 * Whether a package still takes gifts. Once her Personal Shopper order is sent to the
 * store early (or the package is otherwise locked for fulfilment), this cycle is done:
 * new gifts go to her next cycle.
 */
export function isPackageCollecting(pkg: Pick<PackageDocument, "status" | "fulfilmentStatus">): boolean {
  return pkg.status === "open" && (pkg.fulfilmentStatus === undefined || pkg.fulfilmentStatus === "collecting");
}

/** The first package from `schedule` onwards that still takes gifts. */
async function firstCollectingPackage(
  store: GiftStore,
  profile: ReadyProfile,
  settings: AppSettings,
  schedule: CycleSchedule,
  now: Date,
): Promise<{ pkg: PackageDocument; schedule: CycleSchedule; skipped: boolean }> {
  let pkg = await upsertTargetPackage(store, profile, schedule, now);
  let skipped = false;
  for (let i = 0; i < 12 && !isPackageCollecting(pkg); i += 1) {
    schedule = resolveTargetSchedule({ profile, settings, now, afterCycleStart: schedule.restockDate }).schedule;
    pkg = await upsertTargetPackage(store, profile, schedule, now);
    skipped = true;
  }
  return { pkg, schedule, skipped };
}

async function upsertTargetPackage(store: GiftStore, profile: ReadyProfile, schedule: CycleSchedule, now: Date): Promise<PackageDocument> {
  return store.upsertPackage({
    userId: profile.userId,
    cycleStartDate: schedule.restockDate,
    shipDate: schedule.shipDate,
    giftingCutoffDate: schedule.giftingCutoffDate,
    city: profile.city,
    citySlug: profile.citySlug,
    zone: profile.zone,
    now,
  });
}

async function loadContext(
  username: string,
  deps: GiftingDeps,
  options: { allowPrivateOwner?: boolean; ownerUserId?: string } = {},
): Promise<ContextResult> {
  const store = storeOf(deps);
  let profile: RecipientProfileDocument | null = null;

  if (options.allowPrivateOwner && options.ownerUserId) {
    profile = await store.findProfileByUserId(options.ownerUserId);
    if (!profile) return { kind: "not_found" };
  } else {
    const normalized = normalizeUsername(username);
    if (!normalized) return { kind: "not_found" };
    profile = await store.findProfileByUsername(normalized);
    if (!profile) {
      if (options.allowPrivateOwner) return { kind: "not_found" };
      const redirected = await store.findRedirect(normalized);
      return redirected ? { kind: "redirect", targetUsername: redirected } : { kind: "not_found" };
    }
  }

  const ready = options.allowPrivateOwner ? isReadyForOwner(profile) : isReadyPublic(profile);
  if (!ready) return { kind: "not_found" };
  const readyProfile = profile as ReadyProfile;

  const now = clock(deps);
  const settings = await getSettings(deps.settingsDeps);
  const [wishlist, allBaskets] = await Promise.all([
    store.findWishlist(readyProfile.userId),
    store.listBaskets(readyProfile.userId),
  ]);
  const openBaskets = allBaskets.filter((b) => b.status !== "closed" && b.storeId);

  const target = resolveTargetSchedule({ profile: readyProfile, settings, now });
  let schedule = target.schedule;
  let rolledForward = target.rolledForward;
  let rolloverReason: GiftContext["rolloverReason"] = rolledForward ? "cutoff_passed" : null;
  const collecting = await firstCollectingPackage(store, readyProfile, settings, schedule, now);
  let pkg = collecting.pkg;
  if (collecting.skipped) {
    schedule = collecting.schedule;
    rolledForward = true;
    rolloverReason = "cycle_closed";
  }

  // A basket she already used this cycle takes no gifts until her other baskets are done.
  const closedIds = new Set(pkg.closedBasketIds ?? []);
  const closedThisCycle = openBaskets.filter((b) => closedIds.has(b._id!.toHexString())).map((b) => b.name);
  const giftableBaskets = openBaskets.filter((b) => !closedIds.has(b._id!.toHexString()));

  const [products, stores] = await Promise.all([
    loadStoreProducts((wishlist?.items ?? []).map((i) => i.productId), deps),
    Promise.all(giftableBaskets.map((b) => store.findPartnerStore(b.storeId!))),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));

  const baskets: BasketContext[] = giftableBaskets.map((basket, index) => {
    const basketId = basket._id!.toHexString();
    const catalogue = new Map<string, ListEntry>();
    const listedProductIds: string[] = [];
    for (const entry of wishlist?.items ?? []) {
      if (entry.basketId !== basketId) continue;
      const p = productById.get(entry.productId);
      // Each basket's catalogue and prices come from its own store only.
      if (!p || p.storeId !== basket.storeId) continue;
      const qty = normalizeItemQuantity(entry.quantity);
      listedProductIds.push(p.id);
      catalogue.set(p.id, {
        id: p.id,
        basketId,
        name: p.brandName ? formatProductWithBrand(p.name, p.brandName) : p.name,
        description: p.description,
        photoUrl: p.photoUrl,
        quantity: qty,
        unitPriceKobo: p.priceKobo,
        priceKobo: p.priceKobo * qty,
        brandName: p.brandName,
      });
    }
    return { basket, basketId, store: stores[index] ?? null, catalogue, listedProductIds };
  });
  const catalogue = new Map<string, ListEntry>();
  for (const b of baskets) for (const [id, entry] of b.catalogue) catalogue.set(id, entry);
  const listedProductIds = baskets.flatMap((b) => b.listedProductIds);

  await store.ensureItems(packageIdOf(pkg), listedProductIds, now);
  if (!options.allowPrivateOwner && !rolledForward && listedProductIds.length > 0) {
    const slots = await store.listItems(packageIdOf(pkg));
    const slotById = new Map(slots.map((slot) => [slot.productId, slot]));
    if (listedProductIds.every((id) => slotById.get(id)?.status === "gifted")) {
      const next = resolveTargetSchedule({ profile: readyProfile, settings, now, afterCycleStart: schedule.restockDate });
      const nextCollecting = await firstCollectingPackage(store, readyProfile, settings, next.schedule, now);
      schedule = nextCollecting.schedule;
      pkg = nextCollecting.pkg;
      await store.ensureItems(packageIdOf(pkg), listedProductIds, now);
      rolledForward = true;
      rolloverReason = "cycle_filled";
    }
  }

  return {
    kind: "ok",
    ctx: {
      profile: readyProfile,
      settings,
      pkg,
      packageId: packageIdOf(pkg),
      schedule,
      rolledForward,
      rolloverReason,
      baskets,
      closedThisCycle,
      catalogue,
      listedProductIds,
    },
  };
}

function activeHoldsFor(items: GiftItemDocument[], token: string | null, now: Date): GiftItemDocument[] {
  if (!token) return [];
  return items.filter(
    (item) =>
      item.status === "held" &&
      item.holdToken === token &&
      item.holdExpiresAt !== null &&
      item.holdExpiresAt.getTime() > now.getTime(),
  );
}

function basketById(ctx: GiftContext, basketId: string | null | undefined): BasketContext | undefined {
  return basketId ? ctx.baskets.find((b) => b.basketId === basketId) : undefined;
}

/** The basket the giver's current holds are in (a cart only ever spans one basket). */
function cartBasketId(ctx: GiftContext, items: GiftItemDocument[], token: string | null, now: Date): string | null {
  for (const hold of activeHoldsFor(items, token, now)) {
    const entry = ctx.catalogue.get(hold.productId);
    if (entry) return entry.basketId;
  }
  return null;
}

export type GiftItemState = "available" | "in_your_cart" | "being_gifted" | "gifted";

export interface GiftPageItem {
  id: string;
  name: string;
  description: string;
  photoUrl: string;
  quantity: number;
  unitPriceKobo: number;
  priceKobo: number;
  state: GiftItemState;
}

export interface CartSummary {
  /** The one basket this cart belongs to (null when empty). */
  basketId: string | null;
  productIds: string[];
  lines: Array<{ productId: string; name: string; priceKobo: number }>;
  itemsSubtotalKobo: number;
  /** Service charge on goods only. */
  serviceFeeKobo: number;
  totalKobo: number;
  /** Totals if the giver also adds the delivery lines (service charge covers goods + delivery). */
  withDelivery: { serviceFeeKobo: number; totalKobo: number } | null;
  maxItems: number;
}

export interface GiftPageBasket {
  id: string;
  slug: string;
  name: string;
  storeName: string | null;
  acceptingGifts: boolean;
  items: GiftPageItem[];
  /** Paid goods credit for this basket this cycle. */
  fundedKobo: number;
  /** Basket goods total at the store's current prices. */
  totalKobo: number;
  /** fundedKobo / totalKobo, capped at 100. */
  progressPercent: number;
  fullyFunded: boolean;
  personalShopper: PersonalShopperSummaryDto;
  /**
   * How friends can expect it to be used: "delivery" (store is delivery only),
   * "in_store" (she turned the personal shopper off), or "both". Never an address.
   */
  redeemTag: "delivery" | "in_store" | "both";
}

/** Everything here is safe for a stranger to see. No address, phone, email, cycle dates or bank details. */
export interface GiftPageData {
  username: string;
  displayName: string;
  city: string;
  zone: string;
  headerImageUrl: string | null;
  shipDate: string;
  giftingCutoffDate: string;
  nextPackageNotice: boolean;
  rolloverReason?: "cycle_filled" | "cutoff_passed" | "cycle_closed" | null;
  /** Her baskets in priority order. */
  baskets: GiftPageBasket[];
  /** Names of baskets she already used this cycle; they reopen next cycle. */
  closedBasketNames: string[];
  overallProgressPercent: number;
  /**
   * Her optional monthly goal and the goods gifted toward it this cycle (all baskets).
   * Baskets may add up to more than the goal. Null when she has not set one.
   */
  monthlyGoal: { goalKobo: number; giftedKobo: number; progressPercent: number } | null;
  /** First basket not fully funded (the highlighted default). */
  defaultBasketId: string | null;
  /** The basket this page shows the gift form for: the cart's basket, the linked one, or the default. */
  selectedBasketId: string | null;
  /** True when the visitor came through /[username]/[slug] and the slug matched. */
  basketLinked: boolean;
  /** Selected basket's store, items and delivery (kept for the single-basket view). */
  store: { name: string; acceptingGifts: boolean } | null;
  personalShopper: PersonalShopperSummaryDto;
  holdMinutes: number;
  items: GiftPageItem[];
  cart: CartSummary;
}

function listTotalOf(b: BasketContext): number {
  let total = 0;
  for (const entry of b.catalogue.values()) total += entry.priceKobo;
  return total;
}

async function personalShopperFor(ctx: GiftContext, b: BasketContext, deps: GiftingDeps) {
  const coveredBy = ctx.pkg.personalShopperCoverage?.[b.basketId] ?? null;
  const existingOrder =
    coveredBy && (!deps.store || deps.personalShopperDeps)
      ? await (deps.personalShopperDeps?.repo ?? createMongoPersonalShopperRepository()).findByPackageAndBasket(ctx.packageId, b.basketId)
      : null;
  return buildPersonalShopperSummary({
    settings: ctx.settings,
    store: b.store,
    recipientLocation: ctx.profile.location ?? null,
    listTotalKobo: listTotalOf(b),
    existingOrder,
    personalShopperCoveredByOrderId: coveredBy,
    allowShopper: b.basket.allowShopper !== false,
  });
}

function buildCart(params: {
  ctx: GiftContext;
  basket: BasketContext | undefined;
  items: GiftItemDocument[];
  token: string | null;
  now: Date;
  delivery: PersonalShopperSummaryDto | null;
  deliveryStoreShareKobo: number;
}): CartSummary {
  const { ctx, basket, items, token, now } = params;
  const held = basket ? activeHoldsFor(items, token, now).filter((h) => basket.catalogue.has(h.productId)) : [];
  const lines = held.flatMap((h) => {
    const entry = basket!.catalogue.get(h.productId);
    return entry
      ? [{ productId: entry.id, name: entry.quantity > 1 ? `${entry.quantity}× ${entry.name}` : entry.name, priceKobo: entry.priceKobo }]
      : [];
  });
  const goodsKobo = lines.reduce((sum, l) => sum + l.priceKobo, 0);
  const rule = serviceRuleFromSettings(ctx.settings);
  const goodsOnly = computePaymentBreakdown({ goodsKobo, rule });
  const withDelivery = params.delivery?.eligible
    ? computePaymentBreakdown({
        goodsKobo,
        delivery: {
          conciergeFeeKobo: params.delivery.conciergeFeeKobo,
          conciergeStoreShareKobo: params.deliveryStoreShareKobo,
          deliveryCostKobo: params.delivery.deliveryFeeKobo,
        },
        rule,
      })
    : null;
  return {
    basketId: lines.length > 0 && basket ? basket.basketId : null,
    productIds: lines.map((l) => l.productId),
    lines,
    itemsSubtotalKobo: goodsKobo,
    serviceFeeKobo: goodsOnly.serviceChargeKobo,
    totalKobo: goodsOnly.totalKobo,
    withDelivery: withDelivery ? { serviceFeeKobo: withDelivery.serviceChargeKobo, totalKobo: withDelivery.totalKobo } : null,
    maxItems: ctx.settings.itemsPerBasket,
  };
}

/** Paid goods credit per basket this cycle, from the ledger (credit entries carry basketId). */
async function fundedByBasket(ctx: GiftContext, deps: GiftingDeps): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (deps.store && !deps.creditsDeps) return result;
  const ledger = deps.creditsDeps?.store ?? createMongoStoreCreditStore();
  for (const e of await ledger.listForRecipient(ctx.profile.userId)) {
    if (e.type !== "credit" || e.kind !== "goods" || e.cycleId !== ctx.packageId || !e.basketId) continue;
    result.set(e.basketId, (result.get(e.basketId) ?? 0) + e.amountKobo);
  }
  return result;
}

function monthlyGoalOf(
  goalKobo: number | null | undefined,
  funded: Map<string, number>,
): GiftPageData["monthlyGoal"] {
  if (typeof goalKobo !== "number" || goalKobo <= 0) return null;
  let giftedKobo = 0;
  for (const amount of funded.values()) giftedKobo += amount;
  return { goalKobo, giftedKobo, progressPercent: percent(giftedKobo, goalKobo) };
}

function percent(part: number, whole: number): number {
  if (whole <= 0) return part > 0 ? 100 : 0;
  return Math.min(100, Math.floor((part / whole) * 100));
}

async function buildPageData(
  ctx: GiftContext,
  token: string | null,
  deps: GiftingDeps,
  options: { basketSlug?: string | null } = {},
): Promise<GiftPageData> {
  const store = storeOf(deps);
  const now = clock(deps);
  const [items, funded] = await Promise.all([store.listItems(ctx.packageId), fundedByBasket(ctx, deps)]);
  const byProduct = new Map(items.map((i) => [i.productId, i]));

  const toItems = (b: BasketContext): GiftPageItem[] =>
    b.listedProductIds.flatMap((id) => {
      const entry = b.catalogue.get(id);
      if (!entry) return [];
      const slot = byProduct.get(id);
      let state: GiftItemState = "available";
      if (slot?.status === "gifted") {
        state = "gifted";
      } else if (slot?.status === "held" && slot.holdExpiresAt && slot.holdExpiresAt.getTime() > now.getTime()) {
        // Expiry is checked on read: an expired hold counts as free.
        state = slot.holdToken !== null && slot.holdToken === token ? "in_your_cart" : "being_gifted";
      }
      return [{
        id: entry.id,
        name: entry.name,
        description: entry.description,
        photoUrl: entry.photoUrl,
        quantity: entry.quantity,
        unitPriceKobo: entry.unitPriceKobo,
        priceKobo: entry.priceKobo,
        state,
      }];
    });

  const pageBaskets: Array<GiftPageBasket & { deliveryStoreShareKobo: number }> = [];
  for (const b of ctx.baskets) {
    const { summary, quote } = await personalShopperFor(ctx, b, deps);
    const totalKobo = listTotalOf(b);
    const fundedKobo = funded.get(b.basketId) ?? 0;
    pageBaskets.push({
      id: b.basketId,
      slug: b.basket.slug,
      name: b.basket.name,
      storeName: b.store ? formatStoreDisplayName(b.store.name, b.store.branchName) : null,
      acceptingGifts: Boolean(b.store && isStoreSelectable(b.store)),
      items: toItems(b),
      fundedKobo,
      totalKobo,
      progressPercent: percent(fundedKobo, totalKobo),
      fullyFunded: totalKobo > 0 && fundedKobo >= totalKobo,
      personalShopper: summary,
      redeemTag: !storeAcceptsWalkIns(b.store) ? "delivery" : b.basket.allowShopper === false ? "in_store" : "both",
      deliveryStoreShareKobo: quote.conciergeStoreShareKobo,
    });
  }

  const defaultBasketId = pageBaskets.find((b) => !b.fullyFunded)?.id ?? pageBaskets[0]?.id ?? null;
  const slug = options.basketSlug?.toLowerCase() ?? null;
  const linked = slug ? pageBaskets.find((b) => b.slug === slug) : undefined;
  // The cart's basket always wins: a giver never sees two baskets in one checkout.
  const selectedBasketId = cartBasketId(ctx, items, token, now) ?? linked?.id ?? defaultBasketId;
  const selected = pageBaskets.find((b) => b.id === selectedBasketId);
  const selectedCtx = basketById(ctx, selectedBasketId);
  const overallFunded = pageBaskets.reduce((sum, b) => sum + Math.min(b.fundedKobo, b.totalKobo), 0);
  const overallTotal = pageBaskets.reduce((sum, b) => sum + b.totalKobo, 0);

  const approvedHeader =
    ctx.profile.headerImage && ctx.profile.headerImage.moderationStatus === "approved" ? ctx.profile.headerImage.url : null;
  const emptyShopper: PersonalShopperSummaryDto = {
    eligible: false,
    reason: "no_store",
    alreadyCovered: false,
    orderId: null,
    orderStatus: null,
    conciergeFeeKobo: 0,
    deliveryFeeKobo: 0,
    feeKobo: 0,
    storeId: null,
    storeName: null,
  };

  return {
    username: ctx.profile.username ?? "",
    displayName: ctx.profile.name,
    city: ctx.profile.city,
    zone: ctx.profile.zone,
    headerImageUrl: approvedHeader,
    shipDate: ctx.schedule.shipDate,
    giftingCutoffDate: ctx.schedule.giftingCutoffDate,
    nextPackageNotice: ctx.rolledForward,
    rolloverReason: ctx.rolloverReason,
    closedBasketNames: ctx.closedThisCycle,
    baskets: pageBaskets.map(({ deliveryStoreShareKobo: _omit, ...rest }) => rest),
    overallProgressPercent: percent(overallFunded, overallTotal),
    monthlyGoal: monthlyGoalOf(ctx.profile.monthlyGoalKobo, funded),
    defaultBasketId,
    selectedBasketId: selected?.id ?? null,
    basketLinked: Boolean(linked),
    store: selected && selected.storeName ? { name: selected.storeName, acceptingGifts: selected.acceptingGifts } : null,
    personalShopper: selected?.personalShopper ?? emptyShopper,
    holdMinutes: ctx.settings.holdDurations.initialMinutes,
    items: selected?.items ?? [],
    cart: buildCart({
      ctx,
      basket: selectedCtx,
      items,
      token,
      now,
      delivery: selected?.personalShopper ?? null,
      deliveryStoreShareKobo: selected?.deliveryStoreShareKobo ?? 0,
    }),
  };
}

export type GiftPageResult =
  | { kind: "found"; data: GiftPageData }
  | { kind: "redirect"; targetUsername: string }
  | { kind: "not_found" };

export async function getGiftPage(
  username: string,
  token: string | null,
  deps: GiftingDeps = {},
  options: { basketSlug?: string | null } = {},
): Promise<GiftPageResult> {
  const result = await loadContext(username, deps);
  if (result.kind !== "ok") return result;
  return { kind: "found", data: await buildPageData(result.ctx, token, deps, options) };
}

/** Lightweight data for the share preview. Name and approved banner only. */
export async function getGiftShareMeta(
  username: string,
  deps: GiftingDeps = {},
): Promise<{ displayName: string; headerImageUrl: string | null } | null> {
  const store = storeOf(deps);
  const profile = await store.findProfileByUsername(normalizeUsername(username));
  if (!profile || !isReadyPublic(profile)) return null;
  return {
    displayName: profile.name,
    headerImageUrl: profile.headerImage?.moderationStatus === "approved" ? profile.headerImage.url : null,
  };
}

async function requireContext(
  username: string,
  deps: GiftingDeps,
  options: { allowPrivateOwner?: boolean; ownerUserId?: string } = {},
): Promise<GiftContext> {
  const result = await loadContext(username, deps, options);
  if (result.kind !== "ok") throw new GiftingError(404, "LIST_NOT_FOUND", "That list could not be found.");
  return result.ctx;
}

function requireSelectableStore(b: BasketContext | undefined): PartnerStoreDocument & { subaccountCode: string } {
  if (!b?.store || !isStoreSelectable(b.store) || !b.store.subaccountCode) {
    throw new GiftingError(409, "STORE_UNAVAILABLE", "This basket's store is not taking gifts right now. Please try again later.");
  }
  return b.store as PartnerStoreDocument & { subaccountCode: string };
}

/**
 * Adds an item to the cart. The hold is ONE atomic conditional update: exactly one giver
 * can win. A cart only ever holds one basket: holding an item from a different basket is
 * refused with BASKET_SWITCH, and the giver must clear the cart first.
 */
export async function holdItem(username: string, token: string, productId: string, deps: GiftingDeps = {}): Promise<GiftPageData> {
  const ctx = await requireContext(username, deps);
  const store = storeOf(deps);
  const now = clock(deps);

  const entry = ctx.catalogue.get(productId);
  if (!entry) throw new GiftingError(404, "ITEM_NOT_ON_LIST", "That item is not on her list.");
  const basket = basketById(ctx, entry.basketId);
  requireSelectableStore(basket);

  const items = await store.listItems(ctx.packageId);
  const currentBasketId = cartBasketId(ctx, items, token, now);
  if (currentBasketId && currentBasketId !== entry.basketId) {
    throw new GiftingError(
      409,
      "BASKET_SWITCH",
      "Your cart has items from another basket. Clear your cart to switch baskets.",
    );
  }
  const mine = activeHoldsFor(items, token, now);
  const alreadyMine = mine.some((m) => m.productId === productId);
  if (!alreadyMine && mine.length >= ctx.settings.itemsPerBasket) {
    throw new GiftingError(409, "CART_FULL", `You can gift up to ${ctx.settings.itemsPerBasket} items at once.`);
  }

  const won = await store.claimHold({
    packageId: ctx.packageId,
    productId,
    token,
    now,
    expiresAt: addMinutes(now, ctx.settings.holdDurations.initialMinutes),
  });
  if (!won) throw new GiftingError(409, "ITEM_UNAVAILABLE", "Someone else is gifting that item right now.");

  return buildPageData(ctx, token, deps);
}

export async function releaseItem(username: string, token: string, productId: string, deps: GiftingDeps = {}): Promise<GiftPageData> {
  const ctx = await requireContext(username, deps);
  await storeOf(deps).releaseHold(ctx.packageId, productId, token);
  return buildPageData(ctx, token, deps);
}

/** Empties the giver's cart so they can open a different basket. */
export async function clearCart(
  username: string,
  token: string,
  deps: GiftingDeps = {},
  options: { basketSlug?: string | null } = {},
): Promise<GiftPageData> {
  const ctx = await requireContext(username, deps);
  await storeOf(deps).releaseAllHolds(ctx.packageId, token);
  return buildPageData(ctx, token, deps, options);
}

export const checkoutInputSchema = z
  .object({
    anonymous: z.boolean(),
    topCarerOptIn: z.boolean().default(false),
    giverName: z.string().trim().max(60, "Name is too long.").optional(),
    note: z.string().trim().max(240, "Note must be 240 characters or fewer.").optional(),
    /** Add the concierge fee + delivery cost lines to this same payment. */
    includePersonalShopper: z.boolean().default(false),
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254, "Email address is too long."),
    /** The basket being gifted to (needed when only delivery is being gifted). */
    basketId: z.string().trim().max(64).optional(),
    remindNextCycle: z.boolean().default(false),
    reminderWhatsappPhone: z
      .string()
      .trim()
      .max(24, "WhatsApp number is too long.")
      .optional()
      .transform((value) => (value && value.length > 0 ? value : undefined)),
  })
  .superRefine((value, ctx) => {
    if (!value.anonymous && !value.giverName) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["giverName"], message: "Enter your name, or choose to give anonymously." });
    }
  });

export type CheckoutInput = z.infer<typeof checkoutInputSchema>;

export interface ItemsCheckoutRequest {
  username: string;
  /** The one basket this checkout funds. Required for delivery-only checkouts; must match the items otherwise. */
  basketId?: string | null;
  /** Optional owner userId for private ("me"-only) self-buy checkouts. */
  ownerUserId?: string;
  productIds: string[];
  payerType: OrderPayerType;
  email: string;
  anonymous?: boolean;
  topCarerOptIn?: boolean;
  giverName?: string | null;
  note?: string | null;
  includePersonalShopper?: boolean;
  remindNextCycle?: boolean;
  reminderWhatsappPhone?: string | null;
  holdToken?: string;
  /** When true (giver cart flow), every item must already be actively held by holdToken. */
  requireExistingHold?: boolean;
  returnOrigin: string;
}

const checkoutEmailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254, "Email address is too long.");

function feeSnapshot(settings: AppSettings): OrderFeeSnapshot {
  return {
    serviceFeePercent: settings.serviceFeePercent,
    serviceFeeMinKobo: settings.serviceFeeMinKobo,
    serviceFeeMaxKobo: settings.serviceFeeMaxKobo,
    conciergePercent: settings.personalShopperConciergePercent,
    conciergeStoreSharePercent: settings.personalShopperStoreSharePercent,
    conciergeMinKobo: settings.personalShopperConciergeMinKobo,
    conciergeMaxKobo: settings.personalShopperConciergeMaxKobo,
    deliveryBaseKobo: settings.deliveryBaseKobo,
    deliveryPerStepKobo: settings.deliveryPerStepKobo,
    deliveryStepKm: settings.deliveryStepKm,
    providerFeePercent: settings.providerFeePercent,
    providerFeeCapKobo: settings.providerFeeCapKobo,
    providerFeeFlatKobo: settings.providerFeeFlatKobo,
    stampDutyKobo: settings.stampDutyKobo,
    stampDutyThresholdKobo: settings.stampDutyThresholdKobo,
    feeSafetyMarginKobo: settings.feeSafetyMarginKobo,
    vatPercent: settings.vatPercent,
    itemsPerBasket: settings.itemsPerBasket,
    holdMinutes: settings.holdDurations.initialMinutes,
    paymentHoldMinutes: settings.holdDurations.paymentExtensionMinutes,
  };
}

async function startSplitPayment(params: {
  order: OrderDocument;
  provider: PaymentProvider;
  email: string;
  description: string;
  returnUrl: string;
  deps: GiftingDeps;
}): Promise<{ reference: string; checkoutUrl: string }> {
  const { order, provider } = params;
  const store = storeOf(params.deps);

  // Rule 1: the provider takes its fee (and stamp duty) out of Gumdrup's remainder before
  // the split. If the remainder cannot cover it, the split would silently not happen and
  // the store would not be paid. Block instead, and never quietly raise the price.
  const guard = checkSplitPayment({ totalKobo: order.totalKobo, storeShareKobo: order.storeShareKobo }, order.snapshot);
  if (!guard.ok) {
    if (order.kind === "gift") await store.releaseAllHolds(order.packageId, order.holdToken);
    logGuard(params.deps, "split_guard_blocked", { reference: order.reference, ...guard });
    await alertRoot(params.deps, "Payment blocked by split safety check", [
      `A ${order.kind} payment at ${order.storeName} was blocked before it started.`,
      `Total ${formatKobo(guard.totalKobo)}, store share ${formatKobo(guard.storeShareKobo)}, Gumdrup remainder ${formatKobo(guard.gumdrupRemainderKobo)}.`,
      `Estimated provider fees ${formatKobo(guard.estimatedFeesKobo)}; required with margin ${formatKobo(guard.requiredKobo)}.`,
      "This means the fee settings or the service charge are misconfigured. Check Settings in the control app.",
      `Reference: ${order.reference}`,
    ]);
    throw new GiftingError(
      503,
      "PAYMENT_GUARD",
      "We can't take this payment right now. Our team has been told and is fixing it. Please try again later.",
    );
  }

  await store.insertOrder(order);
  try {
    const session = await provider.initializePayment({
      reference: order.reference,
      amountKobo: order.totalKobo,
      email: params.email,
      split: { subaccountCode: order.splitSnapshot.subaccountCode, storeShareKobo: order.splitSnapshot.storeShareKobo },
      feeBearer: order.splitSnapshot.feeBearer,
      description: params.description,
      returnUrl: params.returnUrl,
      metadata: { reference: order.reference, kind: order.kind, packageId: order.packageId, storeId: order.storeId },
    });
    await store.setOrderSession(order.reference, session.providerSessionId, session.appliedFeeBearer);
    return { reference: order.reference, checkoutUrl: session.checkoutUrl };
  } catch (error) {
    if (process.env.NODE_ENV !== "test" && !params.deps.store) {
      void import("@/lib/observability/telemetry").then(({ reportMonitoredError }) =>
        reportMonitoredError("checkout_provider_failed", error, { provider: provider.name, reference: order.reference }),
      );
    }
    await store.markOrderFailed(order.reference);
    if (order.kind === "gift") await store.releaseAllHolds(order.packageId, order.holdToken);
    throw new GiftingError(
      502,
      "PAYMENT_UNAVAILABLE",
      error instanceof Error && error.name === "ProviderNotConfiguredError"
        ? "Payments are not switched on yet. Please try again soon."
        : "We could not start the payment. Please try again.",
    );
  }
}

function buildOrder(params: {
  reference: string;
  kind: OrderKind;
  ctx: { packageId: string; ownerUserId: string; settings: AppSettings };
  basket: { basketId: string; name: string };
  store: PartnerStoreDocument & { subaccountCode: string };
  payerType: OrderPayerType;
  holdToken: string;
  giver: OrderDocument["giver"];
  lines: OrderLine[];
  breakdown: OrderLineBreakdown;
  personalShopperOrderId?: string | null;
  reminderConsent: OrderDocument["reminderConsent"];
  providerName: string;
  now: Date;
}): OrderDocument {
  const feeBearer: FeeBearer = params.ctx.settings.processingFeePaidBy;
  return {
    reference: params.reference,
    kind: params.kind,
    packageId: params.ctx.packageId,
    basketId: params.basket.basketId,
    basketName: params.basket.name,
    ownerUserId: params.ctx.ownerUserId,
    storeId: params.store._id!.toHexString(),
    storeName: formatStoreDisplayName(params.store.name, params.store.branchName),
    payerType: params.payerType,
    status: "pending",
    holdToken: params.holdToken,
    giver: params.giver,
    lines: params.lines,
    itemSubtotalKobo: params.breakdown.goodsKobo,
    serviceChargeKobo: params.breakdown.serviceChargeKobo,
    storeShareKobo: params.breakdown.storeShareKobo,
    totalKobo: params.breakdown.totalKobo,
    deliveryIncluded: params.breakdown.conciergeFeeKobo + params.breakdown.deliveryCostKobo > 0,
    lineBreakdown: params.breakdown,
    estimatedProviderFeesKobo: estimateProviderFeesKobo(params.breakdown.totalKobo, params.ctx.settings),
    vatKobo: params.breakdown.vatKobo ?? 0,
    estimatedProviderVatKobo: vatInsideKobo(
      estimateProviderFeesKobo(params.breakdown.totalKobo, params.ctx.settings),
      params.ctx.settings.vatPercent,
    ),
    providerVatKobo: null,
    splitSnapshot: {
      subaccountCode: params.store.subaccountCode,
      storeShareKobo: params.breakdown.storeShareKobo,
      feeBearer,
    },
    personalShopperOrderId: params.personalShopperOrderId ?? null,
    gumdrupRevenueKobo: null,
    paidAmountKobo: null,
    processorChargeKobo: null,
    providerReference: null,
    snapshot: feeSnapshot(params.ctx.settings),
    reminderConsent: params.reminderConsent,
    provider: params.providerName,
    providerSessionId: null,
    createdAt: params.now,
    paidAt: null,
  };
}

/**
 * Shared checkout for public giver carts (payerType "giver") and her own self-buy
 * (payerType "owner"). Totals are recomputed here from the store's current prices.
 */
export async function createCheckoutForItems(
  request: ItemsCheckoutRequest,
  deps: GiftingDeps = {},
): Promise<{ reference: string; checkoutUrl: string }> {
  const email = checkoutEmailSchema.parse(request.email);
  const ctx = await requireContext(request.username, deps, {
    allowPrivateOwner: request.payerType === "owner",
    ownerUserId: request.payerType === "owner" ? request.ownerUserId : undefined,
  });
  const gstore = storeOf(deps);
  const now = clock(deps);

  const uniqueProductIds = Array.from(new Set(request.productIds.filter(Boolean)));
  const includeDelivery = Boolean(request.includePersonalShopper);
  if (uniqueProductIds.length === 0 && !includeDelivery) {
    throw new GiftingError(400, "EMPTY_CART", "Your cart is empty or your hold has expired. Add an item again.");
  }
  const itemBasketIds = new Set<string>();
  for (const productId of uniqueProductIds) {
    const entry = ctx.catalogue.get(productId);
    if (!entry) throw new GiftingError(404, "ITEM_NOT_ON_LIST", "That item is not on her list.");
    itemBasketIds.add(entry.basketId);
  }
  // One basket per gift, so every payment is one split to one store.
  if (itemBasketIds.size > 1 || (request.basketId && itemBasketIds.size === 1 && !itemBasketIds.has(request.basketId))) {
    throw new GiftingError(400, "MULTIPLE_BASKETS", "A gift can only fund one basket. Clear your cart and pick items from one basket.");
  }
  const basketId = itemBasketIds.values().next().value ?? request.basketId ?? null;
  const basketCtx = basketById(ctx, basketId);
  if (!basketCtx) throw new GiftingError(404, "BASKET_NOT_FOUND", "That basket could not be found.");
  const store = requireSelectableStore(basketCtx);

  let delivery: { conciergeFeeKobo: number; conciergeStoreShareKobo: number; deliveryCostKobo: number } | null = null;
  if (includeDelivery && basketCtx.basket.allowShopper === false) {
    // Her switch: delivery lines are never sold for this basket. Goods-only checkout is unaffected.
    throw new GiftingError(
      400,
      "PERSONAL_SHOPPER_NOT_ALLOWED",
      "She has chosen to collect this basket in store, so delivery can't be added. You can still gift the items.",
    );
  }
  if (includeDelivery) {
    const { summary, quote } = await personalShopperFor(ctx, basketCtx, deps);
    if (summary.alreadyCovered) {
      throw new GiftingError(409, "PERSONAL_SHOPPER_ALREADY_COVERED", "Personal Shopper & Delivery has already been covered for this basket this cycle.");
    }
    if (!quote.eligible) {
      throw new GiftingError(400, "PERSONAL_SHOPPER_UNAVAILABLE", "Personal Shopper & Delivery is not available for this basket yet.");
    }
    delivery = {
      conciergeFeeKobo: quote.conciergeFeeKobo,
      conciergeStoreShareKobo: quote.conciergeStoreShareKobo,
      deliveryCostKobo: quote.deliveryCostKobo,
    };
  }

  const holdToken = request.holdToken ?? `checkout_${newId(deps)}`;
  const paymentExpiresAt = addMinutes(now, ctx.settings.holdDurations.paymentExtensionMinutes);
  if (uniqueProductIds.length > 0) {
    if (request.requireExistingHold) {
      const items = await gstore.listItems(ctx.packageId);
      const activeIds = new Set(activeHoldsFor(items, holdToken, now).map((i) => i.productId));
      if (!uniqueProductIds.every((id) => activeIds.has(id))) {
        throw new GiftingError(400, "EMPTY_CART", "Your cart is empty or your hold has expired. Add an item again.");
      }
      await gstore.extendHolds({ packageId: ctx.packageId, token: holdToken, now, expiresAt: paymentExpiresAt });
    } else {
      const claimed: string[] = [];
      for (const productId of uniqueProductIds) {
        const won = await gstore.claimHold({ packageId: ctx.packageId, productId, token: holdToken, now, expiresAt: paymentExpiresAt });
        if (!won) {
          for (const heldId of claimed) await gstore.releaseHold(ctx.packageId, heldId, holdToken);
          throw new GiftingError(409, "ITEM_UNAVAILABLE", "One or more selected items are already taken or being gifted right now.");
        }
        claimed.push(productId);
      }
    }
  }

  const lines: OrderLine[] = uniqueProductIds.flatMap((id) => {
    const entry = ctx.catalogue.get(id);
    if (!entry) return [];
    return [{
      productId: entry.id,
      quantity: entry.quantity,
      brandId: null,
      brandName: entry.brandName,
      name: entry.quantity > 1 ? `${entry.quantity}× ${entry.name}` : entry.name,
      priceKobo: entry.priceKobo,
      status: "pending" as const,
      packageId: ctx.packageId,
    }];
  });
  const breakdown = computePaymentBreakdown({
    goodsKobo: lines.reduce((sum, l) => sum + l.priceKobo, 0),
    delivery,
    rule: serviceRuleFromSettings(ctx.settings),
  });

  const isOwner = request.payerType === "owner";
  const anonymous = isOwner ? false : Boolean(request.anonymous);
  const displayName = isOwner ? ctx.profile.name : anonymous ? null : request.giverName?.trim() || null;
  const remindNextCycle = !isOwner && Boolean(request.remindNextCycle);
  const reminderWhatsappPhone = remindNextCycle && request.reminderWhatsappPhone?.trim() ? request.reminderWhatsappPhone.trim() : null;
  const provider = deps.provider ?? getPaymentProvider();
  const reference = newId(deps);

  const order = buildOrder({
    reference,
    kind: "gift",
    ctx: { packageId: ctx.packageId, ownerUserId: ctx.profile.userId, settings: ctx.settings },
    basket: { basketId: basketCtx.basketId, name: basketCtx.basket.name },
    store,
    payerType: request.payerType,
    holdToken,
    giver: {
      displayName,
      anonymous,
      topCarerOptIn: !isOwner && anonymous ? Boolean(request.topCarerOptIn) : false,
      note: isOwner ? null : request.note?.trim() || null,
      email,
    },
    lines,
    breakdown,
    reminderConsent: remindNextCycle
      ? {
          given: true,
          textVersion: REMINDER_CONSENT_TEXT_VERSION,
          at: now,
          ...(reminderWhatsappPhone ? { whatsappPhone: reminderWhatsappPhone } : {}),
        }
      : null,
    providerName: provider.name,
    now,
  });

  return startSplitPayment({
    order,
    provider,
    email,
    description: `Gumdrup gift for ${ctx.profile.name} (${basketCtx.basket.name})`,
    returnUrl: `${request.returnOrigin.replace(/\/+$/, "")}/order/${reference}`,
    deps,
  });
}

export async function createCheckout(
  username: string,
  token: string,
  rawInput: unknown,
  options: { returnOrigin: string },
  deps: GiftingDeps = {},
): Promise<{ reference: string; checkoutUrl: string }> {
  const input = checkoutInputSchema.parse(rawInput);
  const ctx = await requireContext(username, deps);
  const items = await storeOf(deps).listItems(ctx.packageId);
  const heldProductIds = activeHoldsFor(items, token, clock(deps))
    .filter((h) => ctx.catalogue.has(h.productId))
    .map((h) => h.productId);

  return createCheckoutForItems(
    {
      username,
      basketId: input.basketId ?? null,
      productIds: heldProductIds,
      payerType: "giver",
      email: input.email,
      anonymous: input.anonymous,
      topCarerOptIn: input.topCarerOptIn,
      giverName: input.giverName ?? null,
      note: input.note ?? null,
      includePersonalShopper: input.includePersonalShopper,
      remindNextCycle: input.remindNextCycle,
      reminderWhatsappPhone: input.reminderWhatsappPhone ?? null,
      holdToken: token || undefined,
      requireExistingHold: heldProductIds.length > 0,
      returnOrigin: options.returnOrigin,
    },
    deps,
  );
}

/** Delivery-only split checkout (shortfall at dispatch, rider top-up). 100% of the amount goes to the store. */
async function createDeliveryOnlyCheckout(params: {
  kind: "delivery_shortfall" | "rider_topup";
  ownerUserId: string;
  ownerEmail: string;
  psOrderId: string;
  packageId: string;
  basketId: string;
  basketName: string;
  storeId: string;
  amountKobo: number;
  reference: string;
  returnUrl: string;
  description: string;
  deps: GiftingDeps;
}): Promise<{ reference: string; checkoutUrl: string }> {
  const { deps } = params;
  const gstore = storeOf(deps);
  const [settings, store, profile] = await Promise.all([
    getSettings(deps.settingsDeps),
    gstore.findPartnerStore(params.storeId),
    gstore.findProfileByUserId(params.ownerUserId),
  ]);
  if (!store || !isStoreSelectable(store) || !store.subaccountCode) {
    throw new GiftingError(409, "STORE_UNAVAILABLE", "This store cannot take payment right now.");
  }
  const breakdown = computePaymentBreakdown({
    goodsKobo: 0,
    delivery: { conciergeFeeKobo: 0, conciergeStoreShareKobo: 0, deliveryCostKobo: params.amountKobo },
    rule: serviceRuleFromSettings(settings),
  });
  const provider = deps.provider ?? getPaymentProvider();
  const email = checkoutEmailSchema.parse(params.ownerEmail);
  const order = buildOrder({
    reference: params.reference,
    kind: params.kind,
    ctx: { packageId: params.packageId, ownerUserId: params.ownerUserId, settings },
    basket: { basketId: params.basketId, name: params.basketName },
    store: store as PartnerStoreDocument & { subaccountCode: string },
    payerType: "owner",
    holdToken: `${params.kind}:${params.reference}`,
    giver: { displayName: profile?.name ?? null, anonymous: false, note: null, email },
    lines: [],
    breakdown,
    personalShopperOrderId: params.psOrderId,
    reminderConsent: null,
    providerName: provider.name,
    now: clock(deps),
  });
  return startSplitPayment({ order, provider, email, description: params.description, returnUrl: params.returnUrl, deps });
}

/**
 * At dispatch, when delivery credit does not cover concierge + the recomputed delivery
 * cost, she pays the difference here. It is delivery cost, so it goes 100% to the store.
 */
export async function createDeliveryShortfallCheckout(
  params: { ownerUserId: string; ownerEmail: string; dispatch: unknown; returnOrigin: string },
  deps: GiftingDeps = {},
): Promise<{ reference: string; checkoutUrl: string; shortfallKobo: number }> {
  const reference = `gd_short_${crypto.randomBytes(8).toString("hex")}`;
  const { order, quote } = await prepareDeliveryShortfall(params.ownerUserId, params.dispatch, reference, psDeps(deps));
  const started = await createDeliveryOnlyCheckout({
    kind: "delivery_shortfall",
    ownerUserId: params.ownerUserId,
    ownerEmail: params.ownerEmail,
    psOrderId: order._id!.toHexString(),
    packageId: order.packageId,
    basketId: order.basketId,
    basketName: order.basketName,
    storeId: order.storeId,
    amountKobo: quote.shortfallKobo,
    reference,
    returnUrl: `${params.returnOrigin.replace(/\/+$/, "")}/my-list/actions?delivery=paid`,
    description: "Gumdrup delivery",
    deps,
  });
  return { ...started, shortfallKobo: quote.shortfallKobo };
}

/** She pays the part of an approved rider top-up her delivery credit did not cover. */
export async function createRiderTopUpCheckout(
  params: { ownerUserId: string; ownerEmail: string; psOrderId: string; returnOrigin: string },
  deps: GiftingDeps = {},
): Promise<{ reference: string; checkoutUrl: string; amountKobo: number }> {
  const repo = psDeps(deps).repo ?? createMongoPersonalShopperRepository();
  const order = await repo.findById(params.psOrderId);
  const rider = order?.riderAdjustment;
  const due = rider?.status === "approved" && !rider.outstandingPaidAt ? (rider.outstandingKobo ?? 0) : 0;
  if (!order || order.ownerUserId !== params.ownerUserId || due <= 0) {
    throw new GiftingError(404, "NOTHING_DUE", "There is no rider top-up to pay.");
  }
  const reference = `gd_rider_${crypto.randomBytes(8).toString("hex")}`;
  await repo.setRiderOutstandingReference(params.psOrderId, reference, clock(deps));
  const started = await createDeliveryOnlyCheckout({
    kind: "rider_topup",
    ownerUserId: params.ownerUserId,
    ownerEmail: params.ownerEmail,
    psOrderId: params.psOrderId,
    packageId: order.packageId,
    basketId: order.basketId,
    basketName: order.basketName,
    storeId: order.storeId,
    amountKobo: due,
    reference,
    returnUrl: `${params.returnOrigin.replace(/\/+$/, "")}/my-list/actions?rider=paid`,
    description: "Gumdrup rider fare top-up",
    deps,
  });
  return { ...started, amountKobo: due };
}

function orderIdOf(order: OrderDocument): string {
  return order._id ? order._id.toHexString() : order.reference;
}

async function recordRefundDue(
  deps: GiftingDeps,
  order: OrderDocument,
  due: Pick<RefundDueDocument, "productId" | "productName" | "kind" | "amountKobo">,
): Promise<void> {
  await storeOf(deps).insertRefundDue({
    orderId: orderIdOf(order),
    reference: order.reference,
    productId: due.productId,
    productName: due.productName,
    kind: due.kind,
    amountKobo: due.amountKobo,
    giverEmail: order.giver.email,
    status: "due",
    note: null,
    createdAt: clock(deps),
    resolvedAt: null,
  });
}

const ledgerEnabled = (deps: GiftingDeps) => !deps.store || Boolean(deps.creditsDeps);

/**
 * Turns a verified paid gift into credit. Safe to run more than once: every ledger write
 * is keyed by (order, kind), item slots are idempotent per order, and the store lock is
 * a no-op once set.
 */
async function settleGiftOrder(order: OrderDocument, deps: GiftingDeps): Promise<void> {
  const store = storeOf(deps);
  const now = clock(deps);

  // A payment that lands after the cutoff, or after this cycle's basket was already sent
  // to the store, goes into her next package automatically.
  let targetPackageId = order.packageId;
  let targetCycleStartDate = "";
  const original = await store.findPackageById(order.packageId);
  if (original) targetCycleStartDate = original.cycleStartDate;
  const basketDone = original ? !isPackageCollecting(original) || isBasketClosed(original, order.basketId) : false;
  if (original && (lagosDate(now) > original.giftingCutoffDate || basketDone)) {
    const profile = await store.findProfileByUserId(order.ownerUserId);
    if (profile && isReadyForOwner(profile)) {
      const settings = await getSettings(deps.settingsDeps);
      const { schedule } = resolveTargetSchedule({
        profile,
        settings,
        now,
        afterCycleStart: basketDone ? original.cycleStartDate : undefined,
      });
      const next = (await firstCollectingPackage(store, profile, settings, schedule, now)).pkg;
      targetPackageId = packageIdOf(next);
      targetCycleStartDate = next.cycleStartDate;
    }
  }

  const orderId = orderIdOf(order);
  const updatedLines: OrderLine[] = [];
  let giftedCount = 0;
  for (const line of order.lines) {
    if (line.status !== "pending") {
      updatedLines.push(line);
      continue;
    }
    await store.ensureItems(targetPackageId, [line.productId], now);
    const won = await store.markGifted({ packageId: targetPackageId, productId: line.productId, token: order.holdToken, orderId, now });
    if (targetPackageId !== order.packageId || !won) {
      await store.releaseHold(order.packageId, line.productId, order.holdToken);
    }
    if (won) giftedCount += 1;
    // Credit is naira, not items: a lost slot still became credit at the store.
    updatedLines.push({ ...line, status: won ? "gifted" : "credited", packageId: targetPackageId });
  }
  await store.updateOrderLines(order.reference, { lines: updatedLines, packageId: targetPackageId });

  // First paid gift to this basket in this cycle locks its store (and fixes its link).
  await store.lockBasket({ recipientId: order.ownerUserId, basketId: order.basketId, cycleId: targetPackageId, now });

  if (ledgerEnabled(deps)) {
    if (order.itemSubtotalKobo > 0) {
      await recordPaymentCredit(
        {
          recipientId: order.ownerUserId,
          storeId: order.storeId,
          cycleId: targetPackageId,
          kind: "goods",
          amountKobo: order.itemSubtotalKobo,
          orderId,
          basketId: order.basketId,
          note: order.giver.note,
        },
        deps.creditsDeps,
      );
    }
    // Delivery credit is only what the store received for delivery: its share of the
    // concierge fee plus the delivery cost. Gumdrup's concierge cut never reaches the
    // store, so it is not credit the store owes her.
    const deliveryCreditKobo = order.lineBreakdown.conciergeStoreShareKobo + order.lineBreakdown.deliveryCostKobo;
    if (deliveryCreditKobo > 0) {
      await recordPaymentCredit(
        {
          recipientId: order.ownerUserId,
          storeId: order.storeId,
          cycleId: targetPackageId,
          kind: "delivery",
          amountKobo: deliveryCreditKobo,
          orderId,
          basketId: order.basketId,
          note: "Store's concierge share + delivery cost",
        },
        deps.creditsDeps,
      );
    }
  }

  // Once per cycle. If another giver already covered delivery, this delivery credit
  // simply stays on her balance (and rolls over at the same store).
  if (order.deliveryIncluded) {
    const claimed = await store.claimPersonalShopper(targetPackageId, order.basketId, orderId, now);
    if (claimed && (!deps.store || deps.personalShopperDeps)) {
      const ps = await createPersonalShopperOrderOnSettlement(
        {
          packageId: targetPackageId,
          basketId: order.basketId,
          basketName: order.basketName,
          cycleStartDate: targetCycleStartDate || lagosDate(now),
          ownerUserId: order.ownerUserId,
          storeId: order.storeId,
          paidOrderReference: order.reference,
          payerType: order.payerType,
          conciergeFeeKobo: order.lineBreakdown.conciergeFeeKobo,
          storeConciergeShareKobo: order.lineBreakdown.conciergeStoreShareKobo,
          quotedDeliveryCostKobo: order.lineBreakdown.deliveryCostKobo,
        },
        psDeps(deps),
      );
      // Paid for, but no order to deliver it: never let that pass silently.
      if (!ps.order || ps.order.basketId !== order.basketId) {
        logGuard(deps, "personal_shopper_order_missing", { reference: order.reference, basketId: order.basketId });
        await alertRoot(deps, "Personal Shopper paid, but no delivery order was created", [
          `Payment ${order.reference} included Personal Shopper & Delivery for ${order.basketName} at ${order.storeName},`,
          "but its delivery order could not be created, so the store has nothing to fulfil.",
          "Run scripts/repair-personal-shopper-orders.mjs to create it.",
        ]);
      }
    }
  }

  if (order.reminderConsent?.given) {
    await store.insertReminderConsent({
      orderId,
      email: order.giver.email,
      emailNormalized: order.giver.email.trim().toLowerCase(),
      whatsappPhone: order.reminderConsent.whatsappPhone ?? null,
      ownerUserId: order.ownerUserId,
      lastProductIds: order.lines.map((l) => l.productId),
      lastBasketId: order.basketId,
      textVersion: order.reminderConsent.textVersion,
      consentedAt: order.reminderConsent.at,
      cancelledAt: null,
    });
  }

  if (giftedCount > 0 && !deps.store) {
    void import("@/lib/observability/telemetry").then(({ trackPrdMetric }) =>
      trackPrdMetric("gift_paid", order.ownerUserId, {
        payerType: order.payerType,
        anonymous: order.giver.anonymous,
        itemCount: giftedCount,
        deliveryIncluded: order.deliveryIncluded,
      }),
    );
  }

  // When the basket is full, open the package and notify (existing emails).
  if (giftedCount > 0) {
    const [pkgItems, wishlist] = await Promise.all([store.listItems(targetPackageId), store.findWishlist(order.ownerUserId)]);
    const totalGifted = pkgItems.filter((item) => item.status === "gifted").length;
    const listedCount = wishlist?.items.length ?? 0;
    const targetFullCount = listedCount > 0 ? Math.min(order.snapshot.itemsPerBasket, listedCount) : order.snapshot.itemsPerBasket;
    if (totalGifted >= targetFullCount) {
      if (deps.onPackageFull) {
        await deps.onPackageFull(targetPackageId);
      } else if (!deps.store) {
        try {
          const { openPackageAndNotify } = await import("@/lib/fulfilment/alerts");
          await openPackageAndNotify(targetPackageId);
        } catch {
          // Never fail payment settlement if SMTP alert delivery errors transiently.
        }
      }
    }
  }
}

/** Shortfall and rider top-ups: credit the delivery amount, then spend it where it was owed. */
async function settleDeliveryOnlyOrder(order: OrderDocument, deps: GiftingDeps): Promise<void> {
  const orderId = orderIdOf(order);
  if (ledgerEnabled(deps) && order.storeShareKobo > 0) {
    await recordPaymentCredit(
      {
        recipientId: order.ownerUserId,
        storeId: order.storeId,
        cycleId: order.packageId,
        kind: "delivery",
        amountKobo: order.storeShareKobo,
        orderId,
        basketId: order.basketId,
        note: order.kind === "rider_topup" ? "Rider fare top-up payment" : "Delivery shortfall payment",
      },
      deps.creditsDeps,
    );
  }
  if (!order.personalShopperOrderId || (deps.store && !deps.personalShopperDeps)) return;
  if (order.kind === "delivery_shortfall") {
    await completeDeliveryShortfallAndDispatch(order.personalShopperOrderId, order.reference, psDeps(deps));
  } else if (order.kind === "rider_topup") {
    await settleRiderTopUp(order.personalShopperOrderId, order.reference, psDeps(deps));
  }
}

async function settlePaidOrder(order: OrderDocument, deps: GiftingDeps): Promise<void> {
  if (order.kind === "gift") await settleGiftOrder(order, deps);
  else await settleDeliveryOnlyOrder(order, deps);
  // Revenue excludes the VAT Gumdrup collected: that is owed to FIRS.
  await storeOf(deps).setOrderRevenue(
    order.reference,
    order.lineBreakdown.gumdrupShareKobo - (order.lineBreakdown.vatKobo ?? 0),
  );
}

export interface WebhookOutcome {
  status: 200 | 400 | 401;
  body: Record<string, unknown>;
}

/**
 * Payment webhook. Verified first (signature/hash and, for Flutterwave, a re-read of the
 * transaction). Credit is only ever written after a verified success event.
 */
export async function handlePaymentWebhook(
  rawBody: string,
  headers: { get(name: string): string | null },
  deps: GiftingDeps = {},
): Promise<WebhookOutcome> {
  const provider = deps.provider ?? getPaymentProvider();
  let verified;
  try {
    verified = await provider.verifyWebhook(rawBody, headers);
  } catch {
    // Could not reach the provider to re-verify: let it retry.
    return { status: 400, body: { error: "Could not verify webhook." } };
  }
  if (!verified.ok) return { status: 401, body: { error: "Invalid webhook signature." } };
  if (verified.ignored) return { status: 200, body: { ok: true, ignored: verified.reason } };

  const event = verified.event;
  const store = storeOf(deps);
  const now = clock(deps);
  const firstDelivery = await store.recordPaymentEvent({ eventId: event.eventId, reference: event.reference, type: event.type, receivedAt: now });

  const order = await store.findOrderByReference(event.reference);
  if (!order) return { status: 200, body: { ok: true, ignored: "unknown_reference" } };

  if (event.type === "payment.failed") {
    const failed = await store.markOrderFailed(event.reference);
    if (failed && order.kind === "gift") await store.releaseAllHolds(order.packageId, order.holdToken);
    return { status: 200, body: { ok: true, duplicate: !firstDelivery } };
  }

  if (event.amountKobo !== order.totalKobo) {
    // Never trust a payment whose amount differs from what we asked for. Root reviews it.
    await store.markOrderNeedsReview(order.reference);
    await recordRefundDue(deps, order, { productId: "", productName: "Payment amount mismatch", kind: "amount_mismatch", amountKobo: event.amountKobo });
    return { status: 200, body: { ok: true, flagged: "amount_mismatch" } };
  }

  // Rule 2: credit is only written if the provider confirms the store's subaccount got its
  // share. A succeeded payment with no confirmed split goes to Root, never to her ledger.
  if (!isSplitConfirmed(event.split, order.splitSnapshot)) {
    await store.markOrderNeedsReview(order.reference);
    await recordRefundDue(deps, order, {
      productId: "",
      productName: "Store split not confirmed",
      kind: "split_not_applied",
      amountKobo: event.amountKobo,
    });
    logGuard(deps, "split_not_confirmed", { reference: order.reference, split: event.split ?? null });
    await alertRoot(deps, "Paid, but the store split was not confirmed", [
      `Payment ${order.reference} (${formatKobo(event.amountKobo)}) succeeded at the provider,`,
      `but ${order.storeName}'s subaccount was not confirmed to have received ${formatKobo(order.storeShareKobo)}.`,
      `Provider split report: ${event.split?.status ?? "missing"}. No credit was written; the order is in needs_review.`,
      `Provider reference: ${event.providerPaymentId ?? "unknown"}`,
    ]);
    return { status: 200, body: { ok: true, flagged: "split_not_applied" } };
  }

  // pending -> paid is atomic, and settling is idempotent, so a replayed or concurrent
  // webhook never writes a second credit entry.
  const paid =
    (await store.markOrderPaid(order.reference, now, {
      paidAmountKobo: event.amountKobo,
      processorChargeKobo: event.processorChargeKobo ?? 0,
      // The provider's reported fee includes its 7.5% VAT; record that VAT (input VAT).
      providerVatKobo: vatInsideKobo(event.processorChargeKobo ?? 0, order.snapshot.vatPercent ?? 0),
      providerReference: event.providerPaymentId,
    })) ?? order;
  if (paid.status !== "paid") return { status: 200, body: { ok: true, ignored: `order_${paid.status}` } };

  await settlePaidOrder(paid, deps);
  return { status: 200, body: { ok: true, duplicate: !firstDelivery } };
}

export interface OrderView {
  reference: string;
  kind: OrderKind;
  payerType: OrderPayerType;
  status: OrderDocument["status"];
  ownerDisplayName: string;
  ownerUsername: string | null;
  storeName: string;
  basketName: string;
  lines: Array<{ productId: string; name: string; priceKobo: number; status: OrderLine["status"] }>;
  itemsSubtotalKobo: number;
  serviceFeeKobo: number;
  personalShopperIncluded: boolean;
  personalShopperConciergeFeeKobo: number;
  personalShopperDeliveryFeeKobo: number;
  totalKobo: number;
  /** What the split sent straight to the store. */
  storeShareKobo: number;
  /** True when one or more items went to another giver first; the money is still credit at the store. */
  creditedInsteadOfItems: boolean;
}

export async function getOrderView(reference: string, deps: GiftingDeps = {}): Promise<OrderView | null> {
  const store = storeOf(deps);
  const order = await store.findOrderByReference(reference);
  if (!order) return null;
  const profile = await store.findProfileByUserId(order.ownerUserId);
  return {
    reference: order.reference,
    kind: order.kind,
    payerType: order.payerType,
    status: order.status,
    ownerDisplayName: profile?.name ?? "her",
    ownerUsername: profile?.username ?? null,
    storeName: order.storeName,
    basketName: order.basketName,
    lines: order.lines.map((l) => ({ productId: l.productId, name: l.name, priceKobo: l.priceKobo, status: l.status })),
    itemsSubtotalKobo: order.itemSubtotalKobo,
    serviceFeeKobo: order.serviceChargeKobo,
    personalShopperIncluded: order.deliveryIncluded,
    personalShopperConciergeFeeKobo: order.lineBreakdown.conciergeFeeKobo,
    personalShopperDeliveryFeeKobo: order.lineBreakdown.deliveryCostKobo,
    totalKobo: order.totalKobo,
    storeShareKobo: order.storeShareKobo,
    creditedInsteadOfItems: order.lines.some((l) => l.status === "credited"),
  };
}
