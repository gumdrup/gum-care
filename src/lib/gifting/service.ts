import crypto from "node:crypto";
import { z } from "zod";
import { calculateCycleSchedule, type CycleSchedule } from "@/lib/cycle/calculator";
import {
  listCatalogueForCity,
  type CatalogueServiceDeps,
  type CityCatalogueItem,
} from "@/lib/catalogue/service";
import { formatProductWithBrand } from "@/lib/catalogue/brands";
import type {
  GiftItemDocument,
  OrderDocument,
  OrderFeeSnapshot,
  OrderLine,
  OrderPayerType,
  PackageDocument,
  RecipientProfileDocument,
  RefundDueDocument,
} from "@/lib/db/collections";
import {
  computeCareCheckoutTotals,
  type PersonalShopperPricingBreakdown,
  type PricedItem,
} from "@/lib/pricing/fees";
import type {
  ActivePackagingOptionDto,
  PackagingServiceDeps,
} from "@/lib/packaging/service";
import { getPaymentProvider, type PaymentProvider } from "@/lib/payments";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import type { AppSettings } from "@/lib/settings/schema";
import {
  isProfileReadyForDelivery,
  isProfileReadyForPublicSharing,
  normalizeItemQuantity,
} from "@/lib/profile/service";
import {
  recordContributionCredit,
  type CareCreditsDeps,
} from "@/lib/credits/ledger";
import {
  allocateRolloverAcrossBasket,
  ensureCycleRolloverForOwner,
} from "@/lib/credits/rollover";
import {
  findApprovedStoreProductsByIds,
  type StoreProductDto,
} from "@/lib/stores/products";
import {
  completeDeliveryTopUpAndDispatch,
  createMongoPersonalShopperRepository,
  createPersonalShopperOrderOnSettlement,
  evaluatePersonalShopperEligibility,
  quotePersonalShopperDropoff,
  resolvePersonalShopperPricing,
  type PersonalShopperDeps,
  type PersonalShopperSummaryDto,
} from "@/lib/personal-shopper/service";
import { analyzeBasketStores } from "@/lib/stores/basket";
import { normalizeUsername } from "@/lib/username/rules";
import {
  createMongoGiftStore,
  packageIdOf,
  type GiftStore,
} from "./store";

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
  catalogueDeps?: CatalogueServiceDeps;
  packagingDeps?: PackagingServiceDeps;
  creditsDeps?: CareCreditsDeps;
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
      giftingCutoffDaysBeforePeriod:
        params.settings.giftingCutoffDaysBeforePeriod,
      shipDateDaysBeforePeriod: params.settings.shipDateDaysBeforePeriod,
      giftingCutoffDaysBeforeShip: params.settings.giftingCutoffDaysBeforeShip,
    });
    const afterOk = params.afterCycleStart
      ? schedule.predictedPeriodStart > params.afterCycleStart
      : true;
    if (today <= schedule.giftingCutoffDate && afterOk) {
      return { schedule, rolledForward: i > 0 };
    }
    last = schedule.predictedPeriodStart;
  }

  throw new GiftingError(503, "NO_PACKAGE", "Gifting is not available for this list right now.");
}

interface ResolvedWishlistCatalogueEntry extends CityCatalogueItem {
  quantity: number;
  unitPriceKobo: number;
  selectedBrandId: string | null;
  selectedBrandName: string | null;
}

interface GiftContext {
  profile: ReadyProfile;
  settings: AppSettings;
  pkg: PackageDocument;
  packageId: string;
  schedule: CycleSchedule;
  rolledForward: boolean;
  rolloverReason: "cycle_filled" | "cutoff_passed" | null;
  /** Items on her list that can be bought in her city, keyed by product id. */
  catalogue: Map<string, ResolvedWishlistCatalogueEntry>;
  listedProductIds: string[];
  wishlistItems: Array<{ productId: string; storeId?: string | null; storeName?: string | null }>;
}

type ContextResult =
  | { kind: "ok"; ctx: GiftContext }
  | { kind: "redirect"; targetUsername: string }
  | { kind: "not_found" };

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
      return redirected
        ? { kind: "redirect", targetUsername: redirected }
        : { kind: "not_found" };
    }
  }

  const ready = options.allowPrivateOwner
    ? isReadyForOwner(profile)
    : isReadyPublic(profile);
  if (!ready) return { kind: "not_found" };
  const readyProfile = profile as ReadyProfile;

  const now = clock(deps);
  const settings = await getSettings(deps.settingsDeps);
  const { schedule, rolledForward } = resolveTargetSchedule({
    profile: readyProfile,
    settings,
    now,
  });

  const pkg = await store.upsertPackage({
    userId: readyProfile.userId,
    cycleStartDate: schedule.predictedPeriodStart,
    shipDate: schedule.shipDate,
    giftingCutoffDate: schedule.giftingCutoffDate,
    city: readyProfile.city,
    citySlug: readyProfile.citySlug,
    zone: readyProfile.zone,
    now,
  });

  const [wishlist, cityCatalogue] = await Promise.all([
    store.findWishlist(readyProfile.userId),
    listCatalogueForCity(readyProfile.citySlug, deps.catalogueDeps),
  ]);
  const byId = new Map(cityCatalogue.map((item) => [item.id, item]));
  const missingStoreIds = (wishlist?.items ?? [])
    .map((entry) => entry.productId)
    .filter((id) => !byId.has(id));
  const storeProductsList =
    missingStoreIds.length > 0
      ? deps.findApprovedStoreProductsByIds
        ? await deps.findApprovedStoreProductsByIds(missingStoreIds)
        : !deps.store
          ? await findApprovedStoreProductsByIds(missingStoreIds)
          : []
      : [];
  const storeProductById = new Map(storeProductsList.map((p) => [p.id, p]));

  const listedProductIds: string[] = [];
  const catalogue = new Map<string, ResolvedWishlistCatalogueEntry>();

  for (const entry of wishlist?.items ?? []) {
    const qty = normalizeItemQuantity(entry.quantity);
    const item = byId.get(entry.productId);
    if (item) {
      if (item.brands.length > 0) {
        const brand = entry.brandId
          ? item.brands.find((b) => b.id === entry.brandId)
          : null;
        if (!brand) continue;
        listedProductIds.push(item.id);
        catalogue.set(item.id, {
          ...item,
          name: formatProductWithBrand(item.name, brand.name),
          quantity: qty,
          unitPriceKobo: brand.priceKobo,
          priceKobo: brand.priceKobo * qty,
          selectedBrandId: brand.id,
          selectedBrandName: brand.name,
        });
      } else {
        listedProductIds.push(item.id);
        catalogue.set(item.id, {
          ...item,
          quantity: qty,
          unitPriceKobo: item.priceKobo,
          priceKobo: item.priceKobo * qty,
          selectedBrandId: null,
          selectedBrandName: null,
        });
      }
      continue;
    }

    const storeProd = storeProductById.get(entry.productId);
    if (storeProd) {
      listedProductIds.push(storeProd.id);
      catalogue.set(storeProd.id, {
        id: storeProd.id,
        slug: storeProd.id,
        name: storeProd.brandName
          ? formatProductWithBrand(storeProd.name, storeProd.brandName)
          : storeProd.name,
        description: storeProd.description,
        photoUrl: storeProd.photoUrl,
        quantity: qty,
        unitPriceKobo: storeProd.priceKobo,
        priceKobo: storeProd.priceKobo * qty,
        brands: [],
        selectedBrandId: null,
        selectedBrandName: storeProd.brandName,
      });
    }
  }

  let activeSchedule = schedule;
  let activePkg = pkg;
  let activeRolledForward = rolledForward;
  let rolloverReason: "cycle_filled" | "cutoff_passed" | null = rolledForward
    ? "cutoff_passed"
    : null;

  await store.ensureItems(packageIdOf(activePkg), listedProductIds, now);

  if (
    !options.allowPrivateOwner &&
    !activeRolledForward &&
    listedProductIds.length > 0
  ) {
    const currentSlots = await store.listItems(packageIdOf(activePkg));
    const slotById = new Map(currentSlots.map((slot) => [slot.productId, slot]));
    const allCurrentItemsGifted = listedProductIds.every(
      (id) => slotById.get(id)?.status === "gifted",
    );

    if (allCurrentItemsGifted) {
      const nextTarget = resolveTargetSchedule({
        profile: readyProfile,
        settings,
        now,
        afterCycleStart: activeSchedule.predictedPeriodStart,
      });
      activeSchedule = nextTarget.schedule;
      activePkg = await store.upsertPackage({
        userId: readyProfile.userId,
        cycleStartDate: activeSchedule.predictedPeriodStart,
        shipDate: activeSchedule.shipDate,
        giftingCutoffDate: activeSchedule.giftingCutoffDate,
        city: readyProfile.city,
        citySlug: readyProfile.citySlug,
        zone: readyProfile.zone,
        now,
      });
      await store.ensureItems(packageIdOf(activePkg), listedProductIds, now);
      activeRolledForward = true;
      rolloverReason = "cycle_filled";
    }
  }

  return {
    kind: "ok",
    ctx: {
      profile: readyProfile,
      settings,
      pkg: activePkg,
      packageId: packageIdOf(activePkg),
      schedule: activeSchedule,
      rolledForward: activeRolledForward,
      rolloverReason,
      catalogue,
      listedProductIds,
      wishlistItems: (wishlist?.items ?? []).map((entry) => {
        const sp = storeProductById.get(entry.productId);
        return {
          productId: entry.productId,
          storeId: entry.storeId ?? sp?.storeId ?? null,
          storeName: entry.storeName ?? sp?.storeName ?? null,
        };
      }),
    },
  };
}

function activeHoldsFor(
  items: GiftItemDocument[],
  token: string | null,
  now: Date,
): GiftItemDocument[] {
  if (!token) return [];
  return items.filter(
    (item) =>
      item.status === "held" &&
      item.holdToken === token &&
      item.holdExpiresAt !== null &&
      item.holdExpiresAt.getTime() > now.getTime(),
  );
}

export type GiftItemState =
  | "available"
  | "in_your_cart"
  | "being_gifted"
  | "gifted"
  | "covered_by_rollover";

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

export interface SelectedPackagingSummary {
  id: string | null;
  name: string;
  priceKobo: number;
  imageUrl: string | null;
}

export interface CartSummary {
  productIds: string[];
  lines: Array<{ productId: string; name: string; priceKobo: number; serviceFeeKobo: number }>;
  itemsSubtotalKobo: number;
  serviceFeeKobo: number;
  deliveryFeeKobo: number;
  deliveryIncluded: boolean;
  packagingFeeKobo: number;
  packagingIncluded: boolean;
  defaultPackagingOptionId: string | null;
  totalKobo: number;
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
  /** True when gifts now roll over to her next cycle (either current cycle is filled or cutoff passed). */
  nextPackageNotice: boolean;
  /** Why gifts are rolling over to her next cycle, if applicable. */
  rolloverReason?: "cycle_filled" | "cutoff_passed" | null;
  deliveryCovered: boolean;
  packagingCovered: boolean;
  selectedPackaging: SelectedPackagingSummary | null;
  packagingOptions: ActivePackagingOptionDto[];
  personalShopper: PersonalShopperSummaryDto;
  holdMinutes: number;
  items: GiftPageItem[];
  cart: CartSummary;
}

function buildCart(params: {
  ctx: GiftContext;
  items: GiftItemDocument[];
  token: string | null;
  now: Date;
}): { cart: CartSummary } {
  const { ctx, items, token, now } = params;
  const held = activeHoldsFor(items, token, now).filter((h) =>
    ctx.catalogue.has(h.productId),
  );

  const priced: PricedItem[] = held.flatMap((h) => {
    const entry = ctx.catalogue.get(h.productId);
    return entry
      ? [
          {
            productId: entry.id,
            name: entry.quantity > 1 ? `${entry.quantity}× ${entry.name}` : entry.name,
            priceKobo: entry.priceKobo,
          },
        ]
      : [];
  });

  const totals = computeCareCheckoutTotals({
    items: priced,
    serviceFeePercent: ctx.settings.serviceFeePercent,
    serviceFeeMinKobo: ctx.settings.serviceFeeMinKobo,
  });

  return {
    cart: {
      productIds: totals.lines.map((l) => l.productId),
      lines: totals.lines.map((l) => ({
        productId: l.productId,
        name: l.name,
        priceKobo: l.priceKobo,
        serviceFeeKobo: 0,
      })),
      itemsSubtotalKobo: totals.itemsSubtotalKobo,
      serviceFeeKobo: totals.serviceFeeKobo,
      deliveryFeeKobo: 0,
      deliveryIncluded: false,
      packagingFeeKobo: 0,
      packagingIncluded: false,
      defaultPackagingOptionId: null,
      totalKobo: totals.totalKobo,
      maxItems: ctx.settings.itemsPerBasket,
    },
  };
}

async function computeRolloverCoveredSet(
  ctx: GiftContext,
  items: GiftItemDocument[],
  deps: GiftingDeps,
): Promise<Set<string>> {
  if (!deps.creditsDeps && deps.store) {
    return new Set();
  }
  const outcome = await ensureCycleRolloverForOwner(
    {
      ownerUserId: ctx.profile.userId,
      activePackageId: ctx.packageId,
      activeCycleStartDate: ctx.pkg.cycleStartDate,
    },
    deps.creditsDeps,
  );
  if (outcome.activeCycleSummary.rolledInKobo <= 0) {
    return new Set();
  }
  const paidProductIds = new Set(
    items.filter((slot) => slot.status === "gifted").map((slot) => slot.productId),
  );
  const allocation = allocateRolloverAcrossBasket({
    items: ctx.listedProductIds.flatMap((id) => {
      const entry = ctx.catalogue.get(id);
      return entry ? [{ productId: entry.id, priceKobo: entry.priceKobo }] : [];
    }),
    rolledInKobo: outcome.activeCycleSummary.rolledInKobo,
    paidProductIds,
  });
  return new Set(allocation.rolloverCoveredProductIds);
}

async function computePersonalShopperSummaryForContext(
  ctx: GiftContext,
  store: GiftStore,
): Promise<{
  summary: PersonalShopperSummaryDto;
  breakdown: PersonalShopperPricingBreakdown | null;
}> {
  const coveredBy = ctx.pkg.personalShopperCoveredByOrderId ?? null;
  const analysis = analyzeBasketStores(ctx.wishlistItems);

  if (!coveredBy && analysis.personalShopperEligible && analysis.singleStoreId) {
    let fullBasketTotalKobo = 0;
    for (const entry of ctx.catalogue.values()) {
      fullBasketTotalKobo += entry.priceKobo;
    }
    const storeInfo = store.findPartnerStoreLocation
      ? await store.findPartnerStoreLocation(analysis.singleStoreId)
      : null;

    const priced = resolvePersonalShopperPricing({
      settings: ctx.settings,
      basketTotalKobo: fullBasketTotalKobo,
      recipientLocation: ctx.profile.location ?? null,
      storeLocation: storeInfo,
      storeDeliveryTiers: storeInfo?.deliveryTiersOverride ?? null,
    });

    const maxDeliveryRadiusKm =
      storeInfo &&
      typeof storeInfo.maxDeliveryRadiusKm === "number" &&
      storeInfo.maxDeliveryRadiusKm > 0
        ? storeInfo.maxDeliveryRadiusKm
        : ctx.settings.storeDiscoveryRadiusKm;

    const summary = evaluatePersonalShopperEligibility({
      wishlistItems: ctx.wishlistItems,
      personalShopperCoveredByOrderId: null,
      storeOffersDelivery: storeInfo ? storeInfo.offersDelivery !== false : true,
      distanceKm: ctx.profile.location && storeInfo ? priced.distanceKm : null,
      maxDeliveryRadiusKm,
      conciergeFeeKobo: priced.breakdown.conciergeFeeKobo,
      deliveryFeeKobo: priced.breakdown.deliveryFeeKobo,
      feeKobo: priced.breakdown.totalFeeKobo,
    });
    return {
      summary,
      breakdown: summary.eligible ? priced.breakdown : null,
    };
  }

  return {
    summary: evaluatePersonalShopperEligibility({
      wishlistItems: ctx.wishlistItems,
      personalShopperCoveredByOrderId: coveredBy,
      conciergeFeeKobo: 0,
      deliveryFeeKobo: 0,
      feeKobo: 0,
    }),
    breakdown: null,
  };
}

async function buildPageData(
  ctx: GiftContext,
  token: string | null,
  deps: GiftingDeps,
): Promise<GiftPageData> {
  const store = storeOf(deps);
  const now = clock(deps);
  const items = await store.listItems(ctx.packageId);
  const rolloverCoveredSet = await computeRolloverCoveredSet(ctx, items, deps);
  const byProduct = new Map(items.map((i) => [i.productId, i]));

  const pageItems: GiftPageItem[] = ctx.listedProductIds.flatMap((id) => {
    const entry = ctx.catalogue.get(id);
    if (!entry) return [];
    const slot = byProduct.get(id);

    let state: GiftItemState = "available";
    if (slot?.status === "gifted") {
      state = "gifted";
    } else if (rolloverCoveredSet.has(id)) {
      state = "covered_by_rollover";
    } else if (
      slot?.status === "held" &&
      slot.holdExpiresAt &&
      slot.holdExpiresAt.getTime() > now.getTime()
    ) {
      // Expiry is checked on read: an expired hold counts as free.
      state = slot.holdToken !== null && slot.holdToken === token ? "in_your_cart" : "being_gifted";
    }

    return [
      {
        id: entry.id,
        name: entry.name,
        description: entry.description,
        photoUrl: entry.photoUrl,
        quantity: entry.quantity,
        unitPriceKobo: entry.unitPriceKobo,
        priceKobo: entry.priceKobo,
        state,
      },
    ];
  });

  const approvedHeader =
    ctx.profile.headerImage && ctx.profile.headerImage.moderationStatus === "approved"
      ? ctx.profile.headerImage.url
      : null;

  const { summary: personalShopper } =
    await computePersonalShopperSummaryForContext(ctx, store);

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
    deliveryCovered: true,
    packagingCovered: true,
    selectedPackaging: null,
    packagingOptions: [],
    personalShopper,
    holdMinutes: ctx.settings.holdDurations.initialMinutes,
    items: pageItems,
    cart: buildCart({ ctx, items, token, now }).cart,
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
): Promise<GiftPageResult> {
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
    headerImageUrl:
      profile.headerImage?.moderationStatus === "approved" ? profile.headerImage.url : null,
  };
}

async function requireContext(
  username: string,
  deps: GiftingDeps,
  options: { allowPrivateOwner?: boolean; ownerUserId?: string } = {},
): Promise<GiftContext> {
  const result = await loadContext(username, deps, options);
  if (result.kind !== "ok") {
    throw new GiftingError(404, "LIST_NOT_FOUND", "That list could not be found.");
  }
  return result.ctx;
}

/** Adds an item to the cart. The hold is ONE atomic conditional update: exactly one giver can win. */
export async function holdItem(
  username: string,
  token: string,
  productId: string,
  deps: GiftingDeps = {},
): Promise<GiftPageData> {
  const ctx = await requireContext(username, deps);
  const store = storeOf(deps);
  const now = clock(deps);

  if (!ctx.catalogue.has(productId)) {
    throw new GiftingError(404, "ITEM_NOT_ON_LIST", "That item is not on her list.");
  }

  const items = await store.listItems(ctx.packageId);
  const rolloverCoveredSet = await computeRolloverCoveredSet(ctx, items, deps);
  if (rolloverCoveredSet.has(productId)) {
    throw new GiftingError(
      409,
      "ITEM_ALREADY_COVERED",
      "That item is already covered by rolled-over Care Credits from her last cycle.",
    );
  }
  const mine = activeHoldsFor(items, token, now);
  const alreadyMine = mine.some((m) => m.productId === productId);
  if (!alreadyMine && mine.length >= ctx.settings.itemsPerBasket) {
    throw new GiftingError(
      409,
      "CART_FULL",
      `You can gift up to ${ctx.settings.itemsPerBasket} items at once.`,
    );
  }

  const won = await store.claimHold({
    packageId: ctx.packageId,
    productId,
    token,
    now,
    expiresAt: addMinutes(now, ctx.settings.holdDurations.initialMinutes),
  });
  if (!won) {
    throw new GiftingError(409, "ITEM_UNAVAILABLE", "Someone else is gifting that item right now.");
  }

  return buildPageData(ctx, token, deps);
}

export async function releaseItem(
  username: string,
  token: string,
  productId: string,
  deps: GiftingDeps = {},
): Promise<GiftPageData> {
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
    packagingOptionId: z.string().trim().max(100).optional(),
    includePersonalShopper: z.boolean().default(false),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Enter a valid email address.")
      .max(254, "Email address is too long."),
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
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["giverName"],
        message: "Enter your name, or choose to give anonymously.",
      });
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
  /** Optional digital note read by the recipient inside her paid basket & Care History. */
  note?: string | null;
  /** Packaging option selected by the first contributor; ignored once basket packaging is covered. */
  packagingOptionId?: string | null;
  /** Optional Personal Shopper & Delivery upgrade (single-store baskets only; can be bought alone or with items). */
  includePersonalShopper?: boolean;
  remindNextCycle?: boolean;
  /** Optional WhatsApp phone captured when giver opts into next-cycle WhatsApp reminders. */
  reminderWhatsappPhone?: string | null;
  /** Hold token used to claim or extend item holds during payment. */
  holdToken?: string;
  /** When true (giver cart flow), every item must already be actively held by holdToken. */
  requireExistingHold?: boolean;
  returnOrigin: string;
}

const checkoutEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email address.")
  .max(254, "Email address is too long.");

/**
 * Shared checkout builder that accepts any set of unpaid items on a list.
 * Used both for public giver carts (payerType: "giver") and for Phase 5 owner
 * self-purchases (payerType: "owner") through the exact same pricing, hold,
 * order snapshot, payment provider, and webhook settlement flow.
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
  const store = storeOf(deps);
  const now = clock(deps);

  const uniqueProductIds = Array.from(new Set(request.productIds.filter(Boolean)));
  const includePersonalShopper = Boolean(request.includePersonalShopper);

  if (uniqueProductIds.length === 0 && !includePersonalShopper) {
    throw new GiftingError(
      400,
      "EMPTY_CART",
      "Your cart is empty or your hold has expired. Add an item again.",
    );
  }

  let personalShopperFeeKobo = 0;
  let personalShopperConciergeFeeKobo = 0;
  let personalShopperStoreConciergeKobo = 0;
  let personalShopperDeliveryFeeKobo = 0;
  let personalShopperStoreId: string | null = null;
  let personalShopperStoreName: string | null = null;

  if (includePersonalShopper) {
    const { summary: ps, breakdown } =
      await computePersonalShopperSummaryForContext(ctx, store);
    if (ps.alreadyCovered) {
      throw new GiftingError(
        409,
        "PERSONAL_SHOPPER_ALREADY_COVERED",
        "Personal Shopper & Delivery has already been covered for this cycle.",
      );
    }
    if (!ps.eligible || !ps.storeId || !breakdown) {
      throw new GiftingError(
        400,
        "PERSONAL_SHOPPER_UNAVAILABLE",
        ps.reason === "multi_store"
          ? "Personal Shopper & Delivery is only available when all basket items are from a single partner store."
          : "Personal Shopper & Delivery is not available for this basket yet.",
      );
    }
    personalShopperFeeKobo = breakdown.totalFeeKobo;
    personalShopperConciergeFeeKobo = breakdown.conciergeFeeKobo;
    personalShopperStoreConciergeKobo = breakdown.storeConciergeShareKobo;
    personalShopperDeliveryFeeKobo = breakdown.deliveryFeeKobo;
    personalShopperStoreId = ps.storeId;
    personalShopperStoreName = ps.storeName;
  }

  for (const productId of uniqueProductIds) {
    if (!ctx.catalogue.has(productId)) {
      throw new GiftingError(404, "ITEM_NOT_ON_LIST", "That item is not on her list.");
    }
  }

  const holdToken = request.holdToken ?? `checkout_${newId(deps)}`;
  const paymentExpiresAt = addMinutes(
    now,
    ctx.settings.holdDurations.paymentExtensionMinutes,
  );
  const items = await store.listItems(ctx.packageId);
  const rolloverCoveredSet = await computeRolloverCoveredSet(ctx, items, deps);
  if (uniqueProductIds.some((id) => rolloverCoveredSet.has(id))) {
    throw new GiftingError(
      409,
      "ITEM_ALREADY_COVERED",
      "One or more selected items are already covered by Care Credits from the last cycle.",
    );
  }

  if (uniqueProductIds.length > 0) {
    if (request.requireExistingHold) {
      const activeIds = new Set(activeHoldsFor(items, holdToken, now).map((i) => i.productId));
      const allHeld = uniqueProductIds.every((id) => activeIds.has(id));
      if (!allHeld) {
        throw new GiftingError(
          400,
          "EMPTY_CART",
          "Your cart is empty or your hold has expired. Add an item again.",
        );
      }
      await store.extendHolds({
        packageId: ctx.packageId,
        token: holdToken,
        now,
        expiresAt: paymentExpiresAt,
      });
    } else {
      const claimed: string[] = [];
      for (const productId of uniqueProductIds) {
        const won = await store.claimHold({
          packageId: ctx.packageId,
          productId,
          token: holdToken,
          now,
          expiresAt: paymentExpiresAt,
        });
        if (!won) {
          for (const heldId of claimed) {
            await store.releaseHold(ctx.packageId, heldId, holdToken);
          }
          throw new GiftingError(
            409,
            "ITEM_UNAVAILABLE",
            "One or more selected items are already taken or being gifted right now.",
          );
        }
        claimed.push(productId);
      }
    }
  }

  const priced: PricedItem[] = uniqueProductIds.flatMap((id) => {
    const entry = ctx.catalogue.get(id);
    return entry
      ? [{ productId: entry.id, name: entry.name, priceKobo: entry.priceKobo }]
      : [];
  });

  const totals = computeCareCheckoutTotals({
    items: priced,
    serviceFeePercent: ctx.settings.serviceFeePercent,
    serviceFeeMinKobo: ctx.settings.serviceFeeMinKobo,
    includePersonalShopper,
    personalShopperFeeKobo,
  });

  const snapshot: OrderFeeSnapshot = {
    serviceFeePercent: ctx.settings.serviceFeePercent,
    serviceFeeMinKobo: ctx.settings.serviceFeeMinKobo,
    serviceFeeTiers: { ...ctx.settings.serviceFeeTiers },
    deliveryFeeKobo: 0,
    packagingFeeKobo: 0,
    packagingOptionId: null,
    packagingOptionName: null,
    itemsPerBasket: ctx.settings.itemsPerBasket,
    holdMinutes: ctx.settings.holdDurations.initialMinutes,
    paymentHoldMinutes: ctx.settings.holdDurations.paymentExtensionMinutes,
  };

  const reference = newId(deps);
  const lines: OrderLine[] = totals.lines.map((l) => {
    const entry = ctx.catalogue.get(l.productId);
    const qty = entry?.quantity ?? 1;
    const proportionalServiceFee =
      totals.itemsSubtotalKobo > 0
        ? Math.round(
            (totals.serviceFeeKobo * l.priceKobo) / totals.itemsSubtotalKobo,
          )
        : 0;
    return {
      productId: l.productId,
      quantity: qty,
      brandId: entry?.selectedBrandId ?? null,
      brandName: entry?.selectedBrandName ?? null,
      name: qty > 1 ? `${qty}× ${l.name}` : l.name,
      priceKobo: l.priceKobo,
      serviceFeeKobo: proportionalServiceFee,
      status: "pending",
      packageId: ctx.packageId,
    };
  });

  const isOwner = request.payerType === "owner";
  const anonymous = isOwner ? false : Boolean(request.anonymous);
  const displayName = isOwner
    ? ctx.profile.name
    : anonymous
      ? null
      : (request.giverName?.trim() || null);
  const remindNextCycle = !isOwner && Boolean(request.remindNextCycle);
  const reminderWhatsappPhone =
    remindNextCycle && request.reminderWhatsappPhone?.trim()
      ? request.reminderWhatsappPhone.trim()
      : null;

  const provider = deps.provider ?? getPaymentProvider();
  const order: OrderDocument = {
    reference,
    packageId: ctx.packageId,
    ownerUserId: ctx.profile.userId,
    payerType: request.payerType,
    status: "pending",
    holdToken,
    giver: {
      displayName,
      anonymous,
      topCarerOptIn: !isOwner && anonymous ? Boolean(request.topCarerOptIn) : false,
      note: isOwner ? null : (request.note?.trim() || null),
      email,
    },
    lines,
    itemsSubtotalKobo: totals.itemsSubtotalKobo,
    serviceFeeKobo: totals.serviceFeeKobo,
    deliveryFeeKobo: 0,
    deliveryIncluded: false,
    packagingFeeKobo: 0,
    packagingIncluded: false,
    packagingOptionId: null,
    packagingOptionName: null,
    packagingImageUrl: null,
    personalShopperIncluded: includePersonalShopper,
    personalShopperFeeKobo: totals.personalShopperFeeKobo,
    personalShopperConciergeFeeKobo: includePersonalShopper
      ? personalShopperConciergeFeeKobo
      : 0,
    personalShopperStoreConciergeKobo: includePersonalShopper
      ? personalShopperStoreConciergeKobo
      : 0,
    personalShopperDeliveryFeeKobo: includePersonalShopper
      ? personalShopperDeliveryFeeKobo
      : 0,
    personalShopperStoreId,
    personalShopperStoreName,
    totalKobo: totals.totalKobo,
    actualProductCostKobo: totals.itemsSubtotalKobo,
    paidAmountKobo: null,
    processorChargeKobo: null,
    netSettledKobo: null,
    providerPaymentId: null,
    snapshot,
    reminderConsent: remindNextCycle
      ? {
          given: true,
          textVersion: REMINDER_CONSENT_TEXT_VERSION,
          at: now,
          ...(reminderWhatsappPhone ? { whatsappPhone: reminderWhatsappPhone } : {}),
        }
      : null,
    provider: provider.name,
    providerSessionId: null,
    createdAt: now,
    paidAt: null,
  };
  await store.insertOrder(order);

  try {
    const session = await provider.createCheckout({
      reference,
      amountKobo: order.totalKobo,
      currency: "NGN",
      email,
      description: `Gumdrup gift for ${ctx.profile.name}`,
      returnUrl: `${request.returnOrigin.replace(/\/+$/, "")}/order/${reference}`,
      metadata: {
        reference,
        packageId: ctx.packageId,
        payerType: request.payerType,
      },
    });
    await store.setOrderSession(reference, session.providerSessionId);
    return { reference, checkoutUrl: session.checkoutUrl };
  } catch (error) {
    // The provider could not start payment: end the hold and the order.
    if (process.env.NODE_ENV !== "test" && !deps.store) {
      void import("@/lib/observability/telemetry").then(({ reportMonitoredError }) =>
        reportMonitoredError("checkout_provider_failed", error, {
          provider: provider.name,
          reference,
        }),
      );
    }
    await store.markOrderFailed(reference);
    await store.releaseAllHolds(ctx.packageId, holdToken);
    throw new GiftingError(
      502,
      "PAYMENT_UNAVAILABLE",
      error instanceof Error && error.name === "ProviderNotConfirmedError"
        ? "Payments are not switched on yet. Please try again soon."
        : "We could not start the payment. Please try again.",
    );
  }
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
  const store = storeOf(deps);
  const now = clock(deps);

  const items = await store.listItems(ctx.packageId);
  const heldProductIds = activeHoldsFor(items, token, now)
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
      packagingOptionId: input.packagingOptionId ?? null,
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

/**
 * Starts a Bachs payment checkout for the delivery delta when a recipient
 * selects a pricier one-off drop-off address (e.g. work) before dispatching
 * her Personal Shopper order.
 */
export async function createDeliveryAddressTopUpCheckout(
  params: {
    ownerUserId: string;
    ownerEmail: string;
    orderId: string;
    customLocation: {
      formattedAddress: string;
      area: string;
      city: string;
      lat: number;
      lng: number;
    };
    returnOrigin: string;
  },
  deps: GiftingDeps = {},
): Promise<{ reference: string; checkoutUrl: string; deltaKobo: number }> {
  const store = storeOf(deps);
  const provider = deps.provider ?? getPaymentProvider();
  const now = clock(deps);
  const psRepo =
    deps.personalShopperDeps?.repo ?? createMongoPersonalShopperRepository();

  const [settings, psOrder, quote] = await Promise.all([
    getSettings(deps.settingsDeps),
    psRepo.findById(params.orderId),
    quotePersonalShopperDropoff(
      params.ownerUserId,
      { orderId: params.orderId, location: params.customLocation },
      deps.personalShopperDeps,
    ),
  ]);

  if (!psOrder || psOrder.ownerUserId !== params.ownerUserId) {
    throw new GiftingError(404, "ORDER_NOT_FOUND", "Delivery order not found.");
  }
  if (!quote.inRange) {
    throw new GiftingError(
      400,
      "OUT_OF_RANGE",
      `That address is outside this store's ${quote.maxDeliveryRadiusKm} km delivery radius.`,
    );
  }
  if (quote.deltaKobo <= 0) {
    throw new GiftingError(
      400,
      "NO_TOPUP_NEEDED",
      "No extra payment is needed for this drop-off address.",
    );
  }

  const reference = `gd_topup_${crypto.randomBytes(8).toString("hex")}`;
  const order: OrderDocument = {
    reference,
    packageId: psOrder.packageId,
    ownerUserId: params.ownerUserId,
    payerType: "owner",
    status: "pending",
    holdToken: `topup:${reference}`,
    giver: {
      displayName: psOrder.recipientName,
      anonymous: false,
      note: null,
      email: params.ownerEmail.trim().toLowerCase(),
    },
    lines: [],
    itemsSubtotalKobo: 0,
    serviceFeeKobo: 0,
    deliveryFeeKobo: quote.deltaKobo,
    deliveryIncluded: true,
    personalShopperIncluded: false,
    personalShopperStoreId: psOrder.storeId,
    personalShopperStoreName: psOrder.storeName,
    personalShopperTopUpOrderId: params.orderId,
    personalShopperTopUpDeltaKobo: quote.deltaKobo,
    totalKobo: quote.deltaKobo,
    actualProductCostKobo: 0,
    snapshot: {
      serviceFeePercent: settings.serviceFeePercent,
      serviceFeeMinKobo: settings.serviceFeeMinKobo,
      serviceFeeTiers: { ...settings.serviceFeeTiers },
      deliveryFeeKobo: quote.deltaKobo,
      itemsPerBasket: settings.itemsPerBasket,
      holdMinutes: settings.holdDurations.initialMinutes,
      paymentHoldMinutes: settings.holdDurations.paymentExtensionMinutes,
    },
    provider: provider.name,
    providerSessionId: null,
    reminderConsent: null,
    createdAt: now,
    paidAt: null,
  };

  await store.insertOrder(order);
  if (psRepo.savePendingTopUp) {
    await psRepo.savePendingTopUp({
      id: params.orderId,
      ownerUserId: params.ownerUserId,
      pendingTopUp: {
        reference,
        deltaKobo: quote.deltaKobo,
        deliveryAddress: params.customLocation.formattedAddress,
        deliveryArea: params.customLocation.area,
        deliveryCity: params.customLocation.city,
        distanceKm: quote.distanceKm,
        newDeliveryAllowanceKobo: quote.newAllowanceKobo,
        createdAt: now,
      },
      now,
    });
  }

  try {
    const session = await provider.createCheckout({
      reference,
      amountKobo: quote.deltaKobo,
      currency: "NGN",
      email: params.ownerEmail.trim().toLowerCase(),
      description: `Gumdrup delivery address top-up (${params.customLocation.area})`,
      returnUrl: `${params.returnOrigin.replace(/\/+$/, "")}/my-list/actions?topup=paid`,
      metadata: {
        reference,
        packageId: psOrder.packageId,
        payerType: "owner",
        topUpOrderId: params.orderId,
      },
    });
    await store.setOrderSession(reference, session.providerSessionId);
    return {
      reference,
      checkoutUrl: session.checkoutUrl,
      deltaKobo: quote.deltaKobo,
    };
  } catch (error) {
    await store.markOrderFailed(reference);
    throw new GiftingError(
      502,
      "PAYMENT_UNAVAILABLE",
      error instanceof Error && error.name === "ProviderNotConfirmedError"
        ? "Payments are not switched on yet. Please try again soon."
        : "Could not start the delivery top-up payment. Please try again.",
    );
  }
}

async function recordRefundDue(
  deps: GiftingDeps,
  order: OrderDocument,
  due: Pick<RefundDueDocument, "productId" | "productName" | "kind" | "amountKobo">,
): Promise<void> {
  await storeOf(deps).insertRefundDue({
    orderId: order._id ? order._id.toHexString() : order.reference,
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

function orderIdOf(order: OrderDocument): string {
  return order._id ? order._id.toHexString() : order.reference;
}

/**
 * Turns a paid order into gifted items. Safe to run more than once for the same order:
 * lines already settled are skipped, markGifted/claimDelivery are idempotent per order,
 * and refund dues are unique per (order, kind, product).
 */
async function settlePaidOrder(order: OrderDocument, deps: GiftingDeps): Promise<OrderDocument> {
  const store = storeOf(deps);
  const now = clock(deps);

  // One-off delivery address delta top-up settlement
  if (order.personalShopperTopUpOrderId && (order.personalShopperTopUpDeltaKobo ?? 0) > 0) {
    if (!deps.store || deps.personalShopperDeps) {
      await completeDeliveryTopUpAndDispatch(
        order.personalShopperTopUpOrderId,
        order.reference,
        deps.personalShopperDeps,
      );
    }
    return order;
  }

  const pending = order.lines.filter((l) => l.status === "pending");
  const hasPersonalShopper = Boolean(order.personalShopperIncluded);
  if (pending.length === 0 && !hasPersonalShopper) return order;

  // A payment that lands after the cutoff goes into her next package automatically.
  let targetPackageId = order.packageId;
  let targetCycleStartDate = "";
  const original = await store.findPackageById(order.packageId);
  if (original) {
    targetCycleStartDate = original.cycleStartDate;
  }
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
  let newlyGiftedSubtotalKobo = 0;

  for (const line of order.lines) {
    if (line.status !== "pending") {
      updatedLines.push(line);
      continue;
    }

    await store.ensureItems(targetPackageId, [line.productId], now);
    const won = await store.markGifted({
      packageId: targetPackageId,
      productId: line.productId,
      token: order.holdToken,
      orderId,
      now,
    });

    if (targetPackageId !== order.packageId) {
      await store.releaseHold(order.packageId, line.productId, order.holdToken);
    }

    if (won) {
      giftedCount += 1;
      newlyGiftedSubtotalKobo += line.priceKobo;
      updatedLines.push({ ...line, status: "gifted", packageId: targetPackageId });
    } else {
      // Late payment: the hold expired and someone else took the item. Refund this line.
      await store.releaseHold(order.packageId, line.productId, order.holdToken);
      updatedLines.push({ ...line, status: "refund_due", packageId: targetPackageId });
      await recordRefundDue(deps, order, {
        productId: line.productId,
        productName: line.name,
        kind: "item_unavailable",
        amountKobo: line.priceKobo + line.serviceFeeKobo,
      });
    }
  }

  if (order.deliveryIncluded && order.deliveryFeeKobo > 0) {
    const covered =
      giftedCount > 0 && (await store.claimDelivery(targetPackageId, orderId, now));
    if (!covered) {
      // Delivery was already covered by another giver, or nothing from this order ships.
      await recordRefundDue(deps, order, {
        productId: "",
        productName: "Delivery fee",
        kind: "delivery_not_needed",
        amountKobo: order.deliveryFeeKobo,
      });
    }
  }

  const orderPackagingFeeKobo = order.packagingFeeKobo ?? 0;
  if (order.packagingIncluded) {
    const claimedPackaging =
      giftedCount > 0 &&
      (store.claimPackaging
        ? await store.claimPackaging({
            packageId: targetPackageId,
            orderId,
            packagingOptionId: order.packagingOptionId ?? "",
            packagingOptionName: order.packagingOptionName ?? "Care packaging",
            packagingPriceKobo: orderPackagingFeeKobo,
            packagingImageUrl: order.packagingImageUrl ?? "",
            now,
          })
        : true);
    if (!claimedPackaging && orderPackagingFeeKobo > 0) {
      // Packaging was already covered by another concurrent contributor, or nothing from this order ships.
      await recordRefundDue(deps, order, {
        productId: "",
        productName: order.packagingOptionName
          ? `Packaging (${order.packagingOptionName})`
          : "Packaging fee",
        kind: "packaging_not_needed",
        amountKobo: orderPackagingFeeKobo,
      });
    }
  }

  // Atomic Personal Shopper & Delivery claim (at most once per cycle).
  if (order.personalShopperIncluded && (order.personalShopperFeeKobo ?? 0) > 0) {
    const claimedShopper = store.claimPersonalShopper
      ? await store.claimPersonalShopper(targetPackageId, orderId, now)
      : true;
    if (!claimedShopper) {
      await recordRefundDue(deps, order, {
        productId: "",
        productName: "Personal Shopper & Delivery",
        kind: "personal_shopper_already_covered",
        amountKobo: order.personalShopperFeeKobo ?? 0,
      });
    } else if (
      order.personalShopperStoreId &&
      (!deps.store || deps.personalShopperDeps)
    ) {
      await createPersonalShopperOrderOnSettlement(
        {
          packageId: targetPackageId,
          cycleStartDate: targetCycleStartDate || lagosDate(now),
          ownerUserId: order.ownerUserId,
          storeId: order.personalShopperStoreId,
          paidOrderReference: order.reference,
          payerType: order.payerType ?? "giver",
          feePaidKobo: order.personalShopperFeeKobo ?? 0,
          storeConciergeFeeKobo: order.personalShopperStoreConciergeKobo,
          deliveryAllowanceKobo: order.personalShopperDeliveryFeeKobo,
        },
        deps.personalShopperDeps,
      );
    }
  }

  await store.updateOrderLines(order.reference, {
    lines: updatedLines,
    packageId: targetPackageId,
  });

  // Credit 100% of gifted item subtotal into her Care Credits ledger (idempotent per order+package).
  if (newlyGiftedSubtotalKobo > 0 && (!deps.store || deps.creditsDeps)) {
    await recordContributionCredit(
      {
        ownerUserId: order.ownerUserId,
        packageId: targetPackageId,
        cycleStartDate: targetCycleStartDate || lagosDate(now),
        amountKobo: newlyGiftedSubtotalKobo,
        orderReference: order.reference,
        payerType: order.payerType ?? "giver",
        note: order.giver.note,
      },
      deps.creditsDeps,
    );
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
        payerType: order.payerType ?? "giver",
        anonymous: order.giver.anonymous,
        itemCount: giftedCount,
        deliveryIncluded: order.deliveryIncluded,
      }),
    );
  }

  // When the basket is full (all selected items gifted, or global cap reached),
  // transition the package to Open and notify the recipient & admins.
  if (giftedCount > 0) {
    const [pkgItems, wishlist] = await Promise.all([
      store.listItems(targetPackageId),
      store.findWishlist(order.ownerUserId),
    ]);
    const totalGifted = pkgItems.filter((item) => item.status === "gifted").length;
    const listedCount = wishlist?.items.length ?? 0;
    const targetFullCount =
      listedCount > 0
        ? Math.min(order.snapshot.itemsPerBasket, listedCount)
        : order.snapshot.itemsPerBasket;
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

  return { ...order, lines: updatedLines, packageId: targetPackageId };
}

export interface WebhookOutcome {
  status: 200 | 400 | 401;
  body: Record<string, unknown>;
}

export async function handlePaymentWebhook(
  rawBody: string,
  headers: { get(name: string): string | null },
  deps: GiftingDeps = {},
): Promise<WebhookOutcome> {
  const provider = deps.provider ?? getPaymentProvider();
  const verified = provider.verifyWebhook(rawBody, headers);
  if (!verified.ok) {
    return { status: 401, body: { error: "Invalid webhook signature." } };
  }
  if (verified.ignored) {
    return { status: 200, body: { ok: true, ignored: verified.reason } };
  }

  const event = verified.event;
  const store = storeOf(deps);
  const now = clock(deps);

  const firstDelivery = await store.recordPaymentEvent({
    eventId: event.eventId,
    reference: event.reference,
    type: event.type,
    receivedAt: now,
  });

  const order = await store.findOrderByReference(event.reference);
  if (!order) {
    // Unknown reference: acknowledge so the provider stops retrying, but change nothing.
    return { status: 200, body: { ok: true, ignored: "unknown_reference" } };
  }

  if (event.type === "payment.failed") {
    const failed = await store.markOrderFailed(event.reference);
    if (failed) {
      await store.releaseAllHolds(order.packageId, order.holdToken);
    }
    return { status: 200, body: { ok: true, duplicate: !firstDelivery } };
  }

  if (event.amountKobo !== order.totalKobo) {
    // Never trust a payment whose amount differs from what we asked for.
    await store.markOrderNeedsReview(order.reference);
    await recordRefundDue(deps, order, {
      productId: "",
      productName: "Payment amount mismatch",
      kind: "amount_mismatch",
      amountKobo: event.amountKobo,
    });
    return { status: 200, body: { ok: true, flagged: "amount_mismatch" } };
  }

  // pending -> paid is atomic, but settling is also idempotent, so a repeated or
  // concurrent webhook can never double-mark an item or double-charge.
  const processorChargeKobo = event.processorChargeKobo ?? 0;
  const netSettledKobo =
    event.netSettledKobo ?? Math.max(0, event.amountKobo - processorChargeKobo);
  const paid =
    (await store.markOrderPaid(order.reference, now, {
      paidAmountKobo: event.amountKobo,
      processorChargeKobo,
      netSettledKobo,
      providerPaymentId: event.providerPaymentId ?? null,
    })) ?? order;
  if (paid.status === "pending" || paid.status === "failed" || paid.status === "needs_review") {
    return { status: 200, body: { ok: true, ignored: `order_${paid.status}` } };
  }

  await settlePaidOrder(paid, deps);
  return { status: 200, body: { ok: true, duplicate: !firstDelivery } };
}

export interface OrderView {
  reference: string;
  payerType: OrderPayerType;
  status: OrderDocument["status"];
  ownerDisplayName: string;
  ownerUsername: string | null;
  lines: Array<{
    productId: string;
    name: string;
    priceKobo: number;
    serviceFeeKobo: number;
    status: OrderLine["status"];
  }>;
  itemsSubtotalKobo: number;
  serviceFeeKobo: number;
  deliveryFeeKobo: number;
  packagingFeeKobo: number;
  packagingIncluded: boolean;
  packagingOptionName: string | null;
  personalShopperIncluded: boolean;
  personalShopperFeeKobo: number;
  personalShopperConciergeFeeKobo: number;
  personalShopperDeliveryFeeKobo: number;
  personalShopperStoreName: string | null;
  totalKobo: number;
  refundDues: Array<{
    id: string;
    productId: string;
    productName: string;
    kind: RefundDueDocument["kind"];
    amountKobo: number;
    status: RefundDueDocument["status"];
  }>;
}

export async function getOrderView(
  reference: string,
  deps: GiftingDeps = {},
): Promise<OrderView | null> {
  const store = storeOf(deps);
  const order = await store.findOrderByReference(reference);
  if (!order) return null;
  const [profile, dues] = await Promise.all([
    store.findProfileByUserId(order.ownerUserId),
    store.listRefundDuesForOrder(orderIdOf(order)),
  ]);

  return {
    reference: order.reference,
    payerType: order.payerType ?? "giver",
    status: order.status,
    ownerDisplayName: profile?.name ?? "her",
    ownerUsername: profile?.username ?? null,
    lines: order.lines.map((l) => ({
      productId: l.productId,
      name: l.name,
      priceKobo: l.priceKobo,
      serviceFeeKobo: l.serviceFeeKobo,
      status: l.status,
    })),
    itemsSubtotalKobo: order.itemsSubtotalKobo,
    serviceFeeKobo: order.serviceFeeKobo,
    deliveryFeeKobo: order.deliveryFeeKobo,
    packagingFeeKobo: order.packagingFeeKobo ?? 0,
    packagingIncluded: Boolean(order.packagingIncluded),
    packagingOptionName: order.packagingOptionName ?? null,
    personalShopperIncluded: Boolean(order.personalShopperIncluded),
    personalShopperFeeKobo: order.personalShopperFeeKobo ?? 0,
    personalShopperConciergeFeeKobo: order.personalShopperConciergeFeeKobo ?? 0,
    personalShopperDeliveryFeeKobo: order.personalShopperDeliveryFeeKobo ?? 0,
    personalShopperStoreName: order.personalShopperStoreName ?? null,
    totalKobo: order.totalKobo,
    refundDues: dues.map((d) => ({
      id: d._id ? d._id.toHexString() : "",
      productId: d.productId,
      productName: d.productName,
      kind: d.kind,
      amountKobo: d.amountKobo,
      status: d.status,
    })),
  };
}

/** The giver chooses to move an unavailable item into her NEXT package instead of being refunded. */
export async function rollRefundDueToNextPackage(
  reference: string,
  refundDueId: string,
  deps: GiftingDeps = {},
): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  const store = storeOf(deps);
  const now = clock(deps);

  const order = await store.findOrderByReference(reference);
  const due = await store.findRefundDue(refundDueId);
  if (!order || !due || due.reference !== order.reference) {
    return { ok: false, code: "NOT_FOUND", message: "That refund could not be found." };
  }
  if (due.status !== "due" || due.kind !== "item_unavailable" || !due.productId) {
    return { ok: false, code: "NOT_ROLLABLE", message: "This line cannot be moved to the next package." };
  }

  const profile = await store.findProfileByUserId(order.ownerUserId);
  const line = order.lines.find((l) => l.productId === due.productId);
  const conflicted = await store.findPackageById(line?.packageId ?? order.packageId);
  if (!profile || !isReadyForOwner(profile) || !line || !conflicted) {
    return { ok: false, code: "NOT_FOUND", message: "That list could not be found." };
  }

  const settings = await getSettings(deps.settingsDeps);
  const { schedule } = resolveTargetSchedule({
    profile,
    settings,
    now,
    afterCycleStart: conflicted.cycleStartDate,
  });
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
  const nextId = packageIdOf(next);

  await store.ensureItems(nextId, [due.productId], now);
  const won = await store.markGifted({
    packageId: nextId,
    productId: due.productId,
    token: null,
    orderId: orderIdOf(order),
    now,
  });
  if (!won) {
    return {
      ok: false,
      code: "UNAVAILABLE_NEXT",
      message: "That item is already taken in her next package too. It stays on the refund list.",
    };
  }

  const resolved = await store.resolveRefundDue(refundDueId, "rolled", now, "Rolled to next package");
  if (!resolved) {
    return { ok: false, code: "NOT_ROLLABLE", message: "This line was already handled." };
  }

  await store.updateOrderLines(order.reference, {
    lines: order.lines.map((l) =>
      l.productId === due.productId ? { ...l, status: "rolled", packageId: nextId } : l,
    ),
    packageId: order.packageId,
  });
  return { ok: true };
}
