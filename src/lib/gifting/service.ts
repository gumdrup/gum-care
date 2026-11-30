import crypto from "node:crypto";
import { z } from "zod";
import { calculateCycleSchedule, type CycleSchedule } from "@/lib/cycle/calculator";
import { formatProductWithBrand } from "@/lib/catalogue/brands";
import { recordPaymentCredit, type StoreCreditDeps } from "@/lib/credits/ledger";
import type {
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
import { computePaymentBreakdown, serviceRuleFromSettings } from "@/lib/pricing/fees";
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
import { formatStoreDisplayName, isStoreSelectable } from "@/lib/stores/service";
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
  lastPeriodStartDate: string;
  cycleLengthDays: number;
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
  let last = params.profile.lastPeriodStartDate;

  for (let i = 0; i < 60; i += 1) {
    const schedule = calculateCycleSchedule({
      lastPeriodStartDate: last,
      cycleLengthDays: params.profile.cycleLengthDays,
      restockIntervalCycles: params.profile.restockIntervalCycles ?? 1,
      giftingCutoffDaysBeforePeriod: params.settings.giftingCutoffDaysBeforePeriod,
      shipDateDaysBeforePeriod: params.settings.shipDateDaysBeforePeriod,
      giftingCutoffDaysBeforeShip: params.settings.giftingCutoffDaysBeforeShip,
    });
    const afterOk = params.afterCycleStart ? schedule.predictedPeriodStart > params.afterCycleStart : true;
    if (today <= schedule.giftingCutoffDate && afterOk) {
      return { schedule, rolledForward: i > 0 };
    }
    last = schedule.predictedPeriodStart;
  }

  throw new GiftingError(503, "NO_PACKAGE", "Gifting is not available for this list right now.");
}

interface ListEntry {
  id: string;
  name: string;
  description: string;
  photoUrl: string;
  quantity: number;
  unitPriceKobo: number;
  /** unitPriceKobo × quantity at the store's CURRENT price. */
  priceKobo: number;
  brandName: string | null;
}

interface GiftContext {
  profile: ReadyProfile;
  settings: AppSettings;
  pkg: PackageDocument;
  packageId: string;
  schedule: CycleSchedule;
  rolledForward: boolean;
  rolloverReason: "cycle_filled" | "cutoff_passed" | null;
  /** The store this cycle is pinned to (null when she has not picked one yet). */
  store: PartnerStoreDocument | null;
  /** Items on her list stocked by that store, keyed by product id, at current store prices. */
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

async function upsertTargetPackage(
  store: GiftStore,
  profile: ReadyProfile,
  schedule: CycleSchedule,
  listStoreId: string | null,
  now: Date,
): Promise<PackageDocument> {
  const pkg = await store.upsertPackage({
    userId: profile.userId,
    cycleStartDate: schedule.predictedPeriodStart,
    shipDate: schedule.shipDate,
    giftingCutoffDate: schedule.giftingCutoffDate,
    city: profile.city,
    citySlug: profile.citySlug,
    zone: profile.zone,
    now,
  });
  // An unlocked cycle follows her list's store; a locked one keeps its store.
  if (listStoreId && !pkg.storeLockedAt && pkg.storeId !== listStoreId) {
    return (await store.pinPackageStore(packageIdOf(pkg), listStoreId, now)) ?? pkg;
  }
  return pkg;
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
  const wishlist = await store.findWishlist(readyProfile.userId);
  const listStoreId = wishlist?.storeId ?? null;

  const target = resolveTargetSchedule({ profile: readyProfile, settings, now });
  let schedule = target.schedule;
  let rolledForward = target.rolledForward;
  let rolloverReason: GiftContext["rolloverReason"] = rolledForward ? "cutoff_passed" : null;
  let pkg = await upsertTargetPackage(store, readyProfile, schedule, listStoreId, now);

  const products = await loadStoreProducts((wishlist?.items ?? []).map((i) => i.productId), deps);
  const productById = new Map(products.map((p) => [p.id, p]));

  function buildCatalogue(cycleStoreId: string | null) {
    const catalogue = new Map<string, ListEntry>();
    const listedProductIds: string[] = [];
    for (const entry of wishlist?.items ?? []) {
      const p = productById.get(entry.productId);
      // Catalogue and prices come from the cycle's store only.
      if (!p || !cycleStoreId || p.storeId !== cycleStoreId) continue;
      const qty = normalizeItemQuantity(entry.quantity);
      listedProductIds.push(p.id);
      catalogue.set(p.id, {
        id: p.id,
        name: p.brandName ? formatProductWithBrand(p.name, p.brandName) : p.name,
        description: p.description,
        photoUrl: p.photoUrl,
        quantity: qty,
        unitPriceKobo: p.priceKobo,
        priceKobo: p.priceKobo * qty,
        brandName: p.brandName,
      });
    }
    return { catalogue, listedProductIds };
  }

  let built = buildCatalogue(pkg.storeId ?? listStoreId);
  await store.ensureItems(packageIdOf(pkg), built.listedProductIds, now);

  if (!options.allowPrivateOwner && !rolledForward && built.listedProductIds.length > 0) {
    const slots = await store.listItems(packageIdOf(pkg));
    const slotById = new Map(slots.map((slot) => [slot.productId, slot]));
    if (built.listedProductIds.every((id) => slotById.get(id)?.status === "gifted")) {
      const next = resolveTargetSchedule({ profile: readyProfile, settings, now, afterCycleStart: schedule.predictedPeriodStart });
      schedule = next.schedule;
      pkg = await upsertTargetPackage(store, readyProfile, schedule, listStoreId, now);
      built = buildCatalogue(pkg.storeId ?? listStoreId);
      await store.ensureItems(packageIdOf(pkg), built.listedProductIds, now);
      rolledForward = true;
      rolloverReason = "cycle_filled";
    }
  }

  const cycleStoreId = pkg.storeId ?? listStoreId;
  const cycleStore = cycleStoreId ? await store.findPartnerStore(cycleStoreId) : null;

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
      store: cycleStore,
      catalogue: built.catalogue,
      listedProductIds: built.listedProductIds,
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

/** Everything here is safe for a stranger to see. No address, phone, email, or cycle dates. */
export interface GiftPageData {
  username: string;
  displayName: string;
  city: string;
  zone: string;
  headerImageUrl: string | null;
  shipDate: string;
  giftingCutoffDate: string;
  nextPackageNotice: boolean;
  rolloverReason?: "cycle_filled" | "cutoff_passed" | null;
  /** The store gifts go to this cycle. */
  store: { name: string; acceptingGifts: boolean } | null;
  personalShopper: PersonalShopperSummaryDto;
  holdMinutes: number;
  items: GiftPageItem[];
  cart: CartSummary;
}

function listTotalOf(ctx: GiftContext): number {
  let total = 0;
  for (const entry of ctx.catalogue.values()) total += entry.priceKobo;
  return total;
}

async function personalShopperFor(ctx: GiftContext, deps: GiftingDeps) {
  const coveredBy = ctx.pkg.personalShopperCoveredByOrderId ?? null;
  const existingOrder =
    coveredBy && (!deps.store || deps.personalShopperDeps)
      ? await (deps.personalShopperDeps?.repo ?? createMongoPersonalShopperRepository()).findByPackageId(ctx.packageId)
      : null;
  return buildPersonalShopperSummary({
    settings: ctx.settings,
    store: ctx.store,
    recipientLocation: ctx.profile.location ?? null,
    listTotalKobo: listTotalOf(ctx),
    existingOrder,
    personalShopperCoveredByOrderId: coveredBy,
  });
}

function buildCart(params: {
  ctx: GiftContext;
  items: GiftItemDocument[];
  token: string | null;
  now: Date;
  delivery: PersonalShopperSummaryDto;
  deliveryStoreShareKobo: number;
}): CartSummary {
  const { ctx, items, token, now } = params;
  const held = activeHoldsFor(items, token, now).filter((h) => ctx.catalogue.has(h.productId));
  const lines = held.flatMap((h) => {
    const entry = ctx.catalogue.get(h.productId);
    return entry
      ? [{ productId: entry.id, name: entry.quantity > 1 ? `${entry.quantity}× ${entry.name}` : entry.name, priceKobo: entry.priceKobo }]
      : [];
  });
  const goodsKobo = lines.reduce((sum, l) => sum + l.priceKobo, 0);
  const rule = serviceRuleFromSettings(ctx.settings);
  const goodsOnly = computePaymentBreakdown({ goodsKobo, rule });
  const withDelivery = params.delivery.eligible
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
    productIds: lines.map((l) => l.productId),
    lines,
    itemsSubtotalKobo: goodsKobo,
    serviceFeeKobo: goodsOnly.serviceChargeKobo,
    totalKobo: goodsOnly.totalKobo,
    withDelivery: withDelivery ? { serviceFeeKobo: withDelivery.serviceChargeKobo, totalKobo: withDelivery.totalKobo } : null,
    maxItems: ctx.settings.itemsPerBasket,
  };
}

async function buildPageData(ctx: GiftContext, token: string | null, deps: GiftingDeps): Promise<GiftPageData> {
  const store = storeOf(deps);
  const now = clock(deps);
  const items = await store.listItems(ctx.packageId);
  const byProduct = new Map(items.map((i) => [i.productId, i]));

  const pageItems: GiftPageItem[] = ctx.listedProductIds.flatMap((id) => {
    const entry = ctx.catalogue.get(id);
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

  const approvedHeader =
    ctx.profile.headerImage && ctx.profile.headerImage.moderationStatus === "approved" ? ctx.profile.headerImage.url : null;
  const { summary: personalShopper, quote } = await personalShopperFor(ctx, deps);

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
    store: ctx.store
      ? { name: formatStoreDisplayName(ctx.store.name, ctx.store.branchName), acceptingGifts: isStoreSelectable(ctx.store) }
      : null,
    personalShopper,
    holdMinutes: ctx.settings.holdDurations.initialMinutes,
    items: pageItems,
    cart: buildCart({ ctx, items, token, now, delivery: personalShopper, deliveryStoreShareKobo: quote.conciergeStoreShareKobo }),
  };
}

export type GiftPageResult =
  | { kind: "found"; data: GiftPageData }
  | { kind: "redirect"; targetUsername: string }
  | { kind: "not_found" };

export async function getGiftPage(username: string, token: string | null, deps: GiftingDeps = {}): Promise<GiftPageResult> {
  const result = await loadContext(username, deps);
  if (result.kind !== "ok") return result;
  return { kind: "found", data: await buildPageData(result.ctx, token, deps) };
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

function requireSelectableStore(ctx: GiftContext): PartnerStoreDocument & { subaccountCode: string } {
  if (!ctx.store || !isStoreSelectable(ctx.store) || !ctx.store.subaccountCode) {
    throw new GiftingError(409, "STORE_UNAVAILABLE", "Her store is not taking gifts right now. Please try again later.");
  }
  return ctx.store as PartnerStoreDocument & { subaccountCode: string };
}

/** Adds an item to the cart. The hold is ONE atomic conditional update: exactly one giver can win. */
export async function holdItem(username: string, token: string, productId: string, deps: GiftingDeps = {}): Promise<GiftPageData> {
  const ctx = await requireContext(username, deps);
  const store = storeOf(deps);
  const now = clock(deps);

  if (!ctx.catalogue.has(productId)) {
    throw new GiftingError(404, "ITEM_NOT_ON_LIST", "That item is not on her list.");
  }
  requireSelectableStore(ctx);

  const items = await store.listItems(ctx.packageId);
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

export const checkoutInputSchema = z
  .object({
    anonymous: z.boolean(),
    topCarerOptIn: z.boolean().default(false),
    giverName: z.string().trim().max(60, "Name is too long.").optional(),
    note: z.string().trim().max(240, "Note must be 240 characters or fewer.").optional(),
    /** Add the concierge fee + delivery cost lines to this same payment. */
    includePersonalShopper: z.boolean().default(false),
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254, "Email address is too long."),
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
    conciergePercent: settings.personalShopperConciergePercent,
    conciergeStoreSharePercent: settings.personalShopperStoreSharePercent,
    conciergeMinKobo: settings.personalShopperConciergeMinKobo,
    conciergeMaxKobo: settings.personalShopperConciergeMaxKobo,
    deliveryBaseKobo: settings.deliveryBaseKobo,
    deliveryPerStepKobo: settings.deliveryPerStepKobo,
    deliveryStepKm: settings.deliveryStepKm,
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
  const store = requireSelectableStore(ctx);

  const uniqueProductIds = Array.from(new Set(request.productIds.filter(Boolean)));
  const includeDelivery = Boolean(request.includePersonalShopper);
  if (uniqueProductIds.length === 0 && !includeDelivery) {
    throw new GiftingError(400, "EMPTY_CART", "Your cart is empty or your hold has expired. Add an item again.");
  }
  for (const productId of uniqueProductIds) {
    if (!ctx.catalogue.has(productId)) throw new GiftingError(404, "ITEM_NOT_ON_LIST", "That item is not on her list.");
  }

  let delivery: { conciergeFeeKobo: number; conciergeStoreShareKobo: number; deliveryCostKobo: number } | null = null;
  if (includeDelivery) {
    const { summary, quote } = await personalShopperFor(ctx, deps);
    if (summary.alreadyCovered) {
      throw new GiftingError(409, "PERSONAL_SHOPPER_ALREADY_COVERED", "Personal Shopper & Delivery has already been covered for this cycle.");
    }
    if (!quote.eligible) {
      throw new GiftingError(400, "PERSONAL_SHOPPER_UNAVAILABLE", "Personal Shopper & Delivery is not available for this list yet.");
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
    description: `Gumdrup gift for ${ctx.profile.name}`,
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

  // A payment that lands after the cutoff goes into her next package automatically.
  let targetPackageId = order.packageId;
  let targetCycleStartDate = "";
  const original = await store.findPackageById(order.packageId);
  if (original) targetCycleStartDate = original.cycleStartDate;
  if (original && lagosDate(now) > original.giftingCutoffDate) {
    const profile = await store.findProfileByUserId(order.ownerUserId);
    if (profile && isReadyForOwner(profile)) {
      const settings = await getSettings(deps.settingsDeps);
      const { schedule } = resolveTargetSchedule({ profile, settings, now });
      const next = await store.upsertPackage({
        userId: profile.userId,
        cycleStartDate: schedule.predictedPeriodStart,
        shipDate: schedule.shipDate,
        giftingCutoffDate: schedule.giftingCutoffDate,
        city: profile.city,
        citySlug: profile.citySlug,
        zone: profile.zone,
        now,
      });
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

  // First paid gift locks this cycle's store.
  await store.lockPackageStore(targetPackageId, order.storeId, now);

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
          note: order.giver.note,
        },
        deps.creditsDeps,
      );
    }
    const deliveryCreditKobo = order.lineBreakdown.conciergeFeeKobo + order.lineBreakdown.deliveryCostKobo;
    if (deliveryCreditKobo > 0) {
      await recordPaymentCredit(
        {
          recipientId: order.ownerUserId,
          storeId: order.storeId,
          cycleId: targetPackageId,
          kind: "delivery",
          amountKobo: deliveryCreditKobo,
          orderId,
          note: "Concierge fee + delivery cost",
        },
        deps.creditsDeps,
      );
    }
  }

  // Once per cycle. If another giver already covered delivery, this delivery credit
  // simply stays on her balance (and rolls over at the same store).
  if (order.deliveryIncluded) {
    const claimed = await store.claimPersonalShopper(targetPackageId, orderId, now);
    if (claimed && (!deps.store || deps.personalShopperDeps)) {
      await createPersonalShopperOrderOnSettlement(
        {
          packageId: targetPackageId,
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
  await storeOf(deps).setOrderRevenue(order.reference, order.lineBreakdown.gumdrupShareKobo);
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

  // pending -> paid is atomic, and settling is idempotent, so a replayed or concurrent
  // webhook never writes a second credit entry.
  const paid =
    (await store.markOrderPaid(order.reference, now, {
      paidAmountKobo: event.amountKobo,
      processorChargeKobo: event.processorChargeKobo ?? 0,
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
