import { ObjectId } from "mongodb";
import { formatProductWithBrand } from "@/lib/catalogue/brands";
import { listCatalogueForCity, type CatalogueServiceDeps } from "@/lib/catalogue/service";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type BasketFundingMode,
  type GiftItemDocument,
  type OrderDocument,
  type PackageDocument,
  type RecipientProfileDocument,
  type WishlistDocument,
} from "@/lib/db/collections";
import { resolveTargetSchedule } from "@/lib/gifting/service";
import {
  effectiveBasketFundingMode,
  isProfileReadyForDelivery,
  normalizeItemQuantity,
} from "@/lib/profile/service";
import { computeCareCheckoutTotals } from "@/lib/pricing/fees";
import {
  computeCycleCreditSummary,
  createMongoCareCreditsStore,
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
import type {
  ActivePackagingOptionDto,
  PackagingServiceDeps,
} from "@/lib/packaging/service";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import {
  computeGiverStreak,
  computeTopCarer,
  type CycleGiftEvent,
  type GiverStreakResult,
  type TopCarerResult,
} from "./top-carer";

export const SELF_BUY_CONSENT_VERSION = "2026-11-self-buy-v1";

/**
 * History item shown to her: strictly NO prices or naira amounts.
 */
export interface OwnerHistoryGiftItem {
  productId: string;
  name: string;
  photoUrl: string;
  giverLabel: string;
  note: string | null;
  paidAt: string;
}

export interface OwnerHistoryPackage {
  packageId: string;
  cycleStartDate: string;
  shipDate: string;
  status: string;
  /** Human-readable Care Credits & rollover status without exposing amounts. */
  creditStatusLabel?: string;
  hasRolledInCredits?: boolean;
  items: OwnerHistoryGiftItem[];
}

export interface OwnerHistoryView {
  username: string | null;
  displayName: string;
  showTopCarerPublicly: boolean;
  selfBuyOptedIn: boolean;
  selfBuyWhatsappOptedIn?: boolean;
  topCarer: {
    displayName: string;
    cyclesCount: number;
  } | null;
  packages: OwnerHistoryPackage[];
}

export interface SelfBuyItemView {
  productId: string;
  name: string;
  description: string;
  photoUrl: string;
  quantity: number;
  unitPriceKobo: number;
  priceKobo: number;
}

export interface SelfBuyCheckoutView {
  username: string;
  displayName: string;
  ownerEmail: string;
  city: string;
  zone: string;
  shipDate: string;
  giftingCutoffDate: string;
  nextPackageNotice: boolean;
  deliveryCovered: boolean;
  deliveryFeeKobo: number;
  packagingCovered: boolean;
  selectedPackaging: {
    id: string | null;
    name: string;
    priceKobo: number;
    imageUrl: string | null;
  } | null;
  packagingOptions: ActivePackagingOptionDto[];
  serviceFeePercent: number;
  serviceFeeMinKobo: number;
  serviceFeeTiers: {
    firstTierLimitKobo: number;
    firstTierRatePercent: number;
    aboveTierRatePercent: number;
    roundingStepKobo: number;
  };
  unpaidItems: SelfBuyItemView[];
  /** Default totals when all unpaid items are ticked. */
  defaultTotals: {
    itemsSubtotalKobo: number;
    serviceFeeKobo: number;
    deliveryFeeKobo: number;
    deliveryIncluded: boolean;
    packagingFeeKobo: number;
    packagingIncluded: boolean;
    totalKobo: number;
  };
}

export interface RecordsStore {
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  listPackagesForOwner(userId: string): Promise<PackageDocument[]>;
  listPaidOrdersForOwner(userId: string): Promise<OrderDocument[]>;
  findWishlist(userId: string): Promise<WishlistDocument | null>;
  upsertPackage(input: {
    userId: string;
    cycleStartDate: string;
    shipDate: string;
    giftingCutoffDate: string;
    city: string;
    citySlug: string;
    zone: string;
    now: Date;
  }): Promise<PackageDocument>;
  listGiftItems(packageId: string): Promise<GiftItemDocument[]>;
  updateProfilePreferences(
    userId: string,
    patch: {
      showTopCarerPublicly?: boolean;
      basketFundingMode?: BasketFundingMode;
      selfBuyReminderConsent?: RecipientProfileDocument["selfBuyReminderConsent"];
      updatedAt: Date;
    },
  ): Promise<void>;
  /** Deletes all personal data for her while retaining anonymised accounting orders/packages. */
  deleteOwnerPersonalData(userId: string, now: Date): Promise<void>;
}

export function createMongoRecordsStore(): RecordsStore {
  return {
    async findProfileByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },

    async listPackagesForOwner(userId) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages
        .find({ userId })
        .sort({ shipDate: -1, cycleStartDate: -1 })
        .toArray();
    },

    async listPaidOrdersForOwner(userId) {
      const db = await getDb();
      const { orders } = getCollections(db);
      return orders
        .find({ ownerUserId: userId, status: "paid" })
        .sort({ paidAt: -1, createdAt: -1 })
        .toArray();
    },

    async findWishlist(userId) {
      const db = await getDb();
      const { wishlists } = getCollections(db);
      return wishlists.findOne({ userId });
    },

    async upsertPackage(input) {
      const db = await getDb();
      const { packages } = getCollections(db);
      const doc = await packages.findOneAndUpdate(
        { userId: input.userId, cycleStartDate: input.cycleStartDate },
        {
          $set: {
            shipDate: input.shipDate,
            giftingCutoffDate: input.giftingCutoffDate,
            city: input.city,
            citySlug: input.citySlug,
            zone: input.zone,
            updatedAt: input.now,
          },
          $setOnInsert: {
            userId: input.userId,
            cycleStartDate: input.cycleStartDate,
            status: "open",
            fulfilmentStatus: "collecting",
            totalValueKobo: 0,
            deliveryCoveredByOrderId: null,
            createdAt: input.now,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (!doc) throw new Error("Failed to resolve package.");
      return doc;
    },

    async listGiftItems(packageId) {
      const db = await getDb();
      const { giftItems } = getCollections(db);
      return giftItems.find({ packageId }).toArray();
    },

    async updateProfilePreferences(userId, patch) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      const $set: Record<string, unknown> = { updatedAt: patch.updatedAt };
      if (typeof patch.showTopCarerPublicly === "boolean") {
        $set.showTopCarerPublicly = patch.showTopCarerPublicly;
      }
      if (patch.basketFundingMode !== undefined) {
        $set.basketFundingMode = patch.basketFundingMode;
      }
      if (patch.selfBuyReminderConsent !== undefined) {
        $set.selfBuyReminderConsent = patch.selfBuyReminderConsent;
      }
      await recipientProfiles.updateOne({ userId }, { $set });
    },

    async deleteOwnerPersonalData(userId, now) {
      const db = await getDb();
      const {
        users,
        recipientProfiles,
        wishlists,
        usernameRedirects,
        cityWaitlist,
        reminderConsents,
      } = getCollections(db);

      const userObjectId = ObjectId.isValid(userId) ? new ObjectId(userId) : null;
      const existingUser = userObjectId
        ? await users.findOne({ _id: userObjectId })
        : null;

      await Promise.all([
        recipientProfiles.deleteMany({ userId }),
        wishlists.deleteMany({ userId }),
        usernameRedirects.deleteMany({ userId }),
        reminderConsents.deleteMany({ ownerUserId: userId }),
        cityWaitlist.deleteMany(
          existingUser
            ? {
                $or: [
                  { userId },
                  { emailNormalized: existingUser.emailNormalized },
                ],
              }
            : { userId },
        ),
      ]);

      // Scrub personal identity on her user account while keeping orders/packages for accounting.
      if (userObjectId) {
        const scrubbedEmail = `deleted-${userId}@deleted.gumdrup.invalid`;
        await users.updateOne(
          { _id: userObjectId },
          {
            $set: {
              email: scrubbedEmail,
              emailNormalized: scrubbedEmail,
              name: null,
              updatedAt: now,
            },
          },
        );
      }
    },
  };
}

export interface RecordsServiceDeps {
  store?: RecordsStore;
  settingsDeps?: SettingsServiceDeps;
  catalogueDeps?: CatalogueServiceDeps;
  packagingDeps?: PackagingServiceDeps;
  creditsDeps?: CareCreditsDeps;
  findApprovedStoreProductsByIds?: (ids: string[]) => Promise<StoreProductDto[]>;
  now?: () => Date;
}

function toCycleEvents(
  packages: PackageDocument[],
  orders: OrderDocument[],
): CycleGiftEvent[] {
  const cycleByPkgId = new Map<string, string>();
  for (const pkg of packages) {
    if (pkg._id) cycleByPkgId.set(pkg._id.toHexString(), pkg.cycleStartDate);
  }

  const events: CycleGiftEvent[] = [];
  for (const order of orders) {
    if (order.status !== "paid") continue;
    const cycleStartDate = cycleByPkgId.get(order.packageId);
    if (!cycleStartDate) continue;
    events.push({
      cycleStartDate,
      payerType: order.payerType ?? "giver",
      giverEmail: order.giver.email,
      giverDisplayName: order.giver.displayName,
      anonymous: order.giver.anonymous,
      topCarerOptIn: order.giver.topCarerOptIn ?? false,
      paidAt: order.paidAt ?? order.createdAt,
      amountKobo: order.totalKobo,
    });
  }
  return events;
}

/**
 * Her history view: newest-first packages showing ship date, items, and giver label
 * ("From you" for self-purchases, "Someone kind" for anonymous, or giver's name).
 * NEVER includes any item prices or order amounts.
 */
export async function getOwnerHistory(
  ownerUserId: string,
  deps: RecordsServiceDeps = {},
): Promise<OwnerHistoryView> {
  const store = deps.store ?? createMongoRecordsStore();
  const [profile, packages, orders] = await Promise.all([
    store.findProfileByUserId(ownerUserId),
    store.listPackagesForOwner(ownerUserId),
    store.listPaidOrdersForOwner(ownerUserId),
  ]);

  const allProductIds = Array.from(
    new Set(
      orders.flatMap((order) =>
        order.status === "paid"
          ? order.lines
              .filter((line) => line.status === "gifted" || line.status === "rolled")
              .map((line) => line.productId)
          : [],
      ),
    ),
  );

  const photoByProductId = new Map<string, string>();
  if (allProductIds.length > 0) {
    if (profile?.citySlug && (deps.catalogueDeps || !deps.store)) {
      const cityItems = await listCatalogueForCity(
        profile.citySlug,
        deps.catalogueDeps,
      );
      for (const item of cityItems) {
        if (item.photoUrl) photoByProductId.set(item.id, item.photoUrl);
      }
    }
    const missingForPhoto = allProductIds.filter((id) => !photoByProductId.has(id));
    if (missingForPhoto.length > 0 && (deps.findApprovedStoreProductsByIds || !deps.store)) {
      const storeProds = deps.findApprovedStoreProductsByIds
        ? await deps.findApprovedStoreProductsByIds(missingForPhoto)
        : await findApprovedStoreProductsByIds(missingForPhoto);
      for (const p of storeProds) {
        if (p.photoUrl) photoByProductId.set(p.id, p.photoUrl);
      }
    }
  }

  const itemsByPkg = new Map<string, OwnerHistoryGiftItem[]>();
  for (const order of orders) {
    if (order.status !== "paid") continue;
    const giverLabel =
      (order.payerType ?? "giver") === "owner"
        ? "From you"
        : order.giver.anonymous
          ? "Someone kind"
          : order.giver.displayName?.trim() || "Someone kind";

    const paidAt = (order.paidAt ?? order.createdAt).toISOString();
    for (const line of order.lines) {
      if (line.status !== "gifted" && line.status !== "rolled") continue;
      const list = itemsByPkg.get(line.packageId) ?? [];
      list.push({
        productId: line.productId,
        name: line.name,
        photoUrl: photoByProductId.get(line.productId) ?? "",
        giverLabel,
        note: order.giver.note,
        paidAt,
      });
      itemsByPkg.set(line.packageId, list);
    }
  }

  const creditEntriesByPkg = new Map<
    string,
    Array<{ type: "contribution" | "rollover_in" | "rollover_out" | "redemption" | "refund_reversal"; amountKobo: number }>
  >();
  if (!deps.store || deps.creditsDeps) {
    const creditStore = deps.creditsDeps?.store ?? createMongoCareCreditsStore();
    const allEntries = await creditStore.listEntriesForOwner(ownerUserId);
    for (const entry of allEntries) {
      const list = creditEntriesByPkg.get(entry.packageId) ?? [];
      list.push({ type: entry.type, amountKobo: entry.amountKobo });
      creditEntriesByPkg.set(entry.packageId, list);
    }
  }

  const historyPackages: OwnerHistoryPackage[] = packages
    .map((pkg) => {
      const id = pkg._id ? pkg._id.toHexString() : "";
      const items = itemsByPkg.get(id) ?? [];
      const entries = creditEntriesByPkg.get(id);
      let creditStatusLabel: string | undefined;
      let hasRolledInCredits: boolean | undefined;
      if (entries && entries.length > 0) {
        const summary = computeCycleCreditSummary(entries);
        hasRolledInCredits = summary.rolledInKobo > 0;
        if (summary.rolledOutKobo > 0 && summary.availableKobo === 0) {
          creditStatusLabel = "Unused credit rolled into next cycle";
        } else if (summary.redeemedKobo > 0 && summary.availableKobo === 0) {
          creditStatusLabel = "Fully redeemed in-store";
        } else if (summary.redeemedKobo > 0 && summary.availableKobo > 0) {
          creditStatusLabel = "Partially redeemed · balance ready";
        } else if (summary.availableKobo > 0) {
          creditStatusLabel = "Care Credits ready to use";
        }
      }
      return {
        packageId: id,
        cycleStartDate: pkg.cycleStartDate,
        shipDate: pkg.shipDate,
        status: pkg.fulfilmentStatus ?? pkg.status,
        ...(creditStatusLabel ? { creditStatusLabel } : {}),
        ...(hasRolledInCredits !== undefined ? { hasRolledInCredits } : {}),
        items,
      };
    })
    .filter((pkg) => pkg.items.length > 0 || Boolean(pkg.hasRolledInCredits));

  const topCarer = computeTopCarer(toCycleEvents(packages, orders));

  const selfBuyOptedIn = Boolean(
    profile?.selfBuyReminderConsent?.optedIn &&
      !profile.selfBuyReminderConsent.cancelledAt,
  );

  return {
    username: profile?.username ?? null,
    displayName: profile?.name ?? "",
    showTopCarerPublicly: Boolean(profile?.showTopCarerPublicly),
    selfBuyOptedIn,
    selfBuyWhatsappOptedIn:
      selfBuyOptedIn &&
      profile?.selfBuyReminderConsent?.whatsappOptedIn !== false,
    topCarer: topCarer
      ? { displayName: topCarer.displayName, cyclesCount: topCarer.cyclesCount }
      : null,
    packages: historyPackages,
  };
}

export async function updateOwnerPreferences(
  ownerUserId: string,
  input: {
    showTopCarerPublicly?: boolean;
    selfBuyOptedIn?: boolean;
    selfBuyWhatsappOptedIn?: boolean;
  },
  deps: RecordsServiceDeps = {},
): Promise<OwnerHistoryView> {
  const store = deps.store ?? createMongoRecordsStore();
  const now = (deps.now ?? (() => new Date()))();

  const patch: Parameters<RecordsStore["updateProfilePreferences"]>[1] = {
    updatedAt: now,
  };

  if (typeof input.showTopCarerPublicly === "boolean") {
    patch.showTopCarerPublicly = input.showTopCarerPublicly;
  }

  if (
    typeof input.selfBuyOptedIn === "boolean" ||
    typeof input.selfBuyWhatsappOptedIn === "boolean"
  ) {
    const existing = await store.findProfileByUserId(ownerUserId);
    const prevConsent = existing?.selfBuyReminderConsent ?? null;
    const nextOptedIn =
      typeof input.selfBuyOptedIn === "boolean"
        ? input.selfBuyOptedIn
        : Boolean(prevConsent?.optedIn && !prevConsent.cancelledAt);
    const nextWhatsapp =
      typeof input.selfBuyWhatsappOptedIn === "boolean"
        ? input.selfBuyWhatsappOptedIn
        : prevConsent?.whatsappOptedIn !== false;

    if (nextOptedIn && existing && effectiveBasketFundingMode(existing) === "friends_family") {
      patch.basketFundingMode = "both";
    }
    patch.selfBuyReminderConsent = nextOptedIn
      ? {
          optedIn: true,
          whatsappOptedIn: nextWhatsapp,
          textVersion: SELF_BUY_CONSENT_VERSION,
          consentedAt: prevConsent?.consentedAt ?? now,
          cancelledAt: null,
        }
      : {
          optedIn: false,
          whatsappOptedIn: false,
          textVersion: SELF_BUY_CONSENT_VERSION,
          consentedAt: prevConsent?.consentedAt ?? now,
          cancelledAt: now,
        };
  }

  await store.updateProfilePreferences(ownerUserId, patch);
  return getOwnerHistory(ownerUserId, deps);
}

/**
 * Loads the "Buy it for myself" checkout view containing ONLY unpaid items
 * currently on her list. Prices are shown because she is acting as a buyer.
 */
export async function getSelfBuyCheckoutView(
  params: { ownerUserId: string; ownerEmail: string },
  deps: RecordsServiceDeps = {},
): Promise<SelfBuyCheckoutView | null> {
  const store = deps.store ?? createMongoRecordsStore();
  const profile = await store.findProfileByUserId(params.ownerUserId);
  if (!profile || !isProfileReadyForDelivery(profile)) {
    return null;
  }

  const readyProfile = profile as RecipientProfileDocument & {
    city: string;
    citySlug: string;
    zone: string;
    lastPeriodStartDate: string;
    cycleLengthDays: number;
  };

  const now = (deps.now ?? (() => new Date()))();
  const settings = await getSettings(deps.settingsDeps);
  const { schedule, rolledForward } = resolveTargetSchedule({
    profile: readyProfile,
    settings,
    now,
  });

  const pkg = await store.upsertPackage({
    userId: profile.userId,
    cycleStartDate: schedule.predictedPeriodStart,
    shipDate: schedule.shipDate,
    giftingCutoffDate: schedule.giftingCutoffDate,
    city: readyProfile.city,
    citySlug: readyProfile.citySlug,
    zone: readyProfile.zone,
    now,
  });
  const packageId = pkg._id ? pkg._id.toHexString() : "";

  const [wishlist, cityCatalogue, giftItems] = await Promise.all([
    store.findWishlist(profile.userId),
    listCatalogueForCity(readyProfile.citySlug, deps.catalogueDeps),
    store.listGiftItems(packageId),
  ]);

  const byId = new Map(cityCatalogue.map((item) => [item.id, item]));
  const missingStoreIds = (wishlist?.items ?? [])
    .map((entry) => entry.productId)
    .filter((id) => !byId.has(id));
  const storeProducts =
    missingStoreIds.length > 0
      ? deps.findApprovedStoreProductsByIds
        ? await deps.findApprovedStoreProductsByIds(missingStoreIds)
        : !deps.store
          ? await findApprovedStoreProductsByIds(missingStoreIds)
          : []
      : [];
  const storeProdById = new Map(storeProducts.map((p) => [p.id, p]));
  const slotByProduct = new Map(giftItems.map((slot) => [slot.productId, slot]));

  const resolvedBasketItems: SelfBuyItemView[] = [];

  for (const entry of wishlist?.items ?? []) {
    const quantity = normalizeItemQuantity(entry.quantity);
    const product = byId.get(entry.productId);
    if (product) {
      let displayName = product.name;
      let effectivePriceKobo = product.priceKobo;
      if (product.brands.length > 0) {
        const brand = entry.brandId
          ? product.brands.find((b) => b.id === entry.brandId)
          : null;
        if (!brand) continue;
        displayName = formatProductWithBrand(product.name, brand.name);
        effectivePriceKobo = brand.priceKobo;
      }
      resolvedBasketItems.push({
        productId: product.id,
        name: displayName,
        description: product.description,
        photoUrl: product.photoUrl,
        quantity,
        unitPriceKobo: effectivePriceKobo,
        priceKobo: effectivePriceKobo * quantity,
      });
      continue;
    }

    const storeProd = storeProdById.get(entry.productId);
    if (storeProd) {
      resolvedBasketItems.push({
        productId: storeProd.id,
        name: storeProd.brandName
          ? formatProductWithBrand(storeProd.name, storeProd.brandName)
          : storeProd.name,
        description: storeProd.description,
        photoUrl: storeProd.photoUrl,
        quantity,
        unitPriceKobo: storeProd.priceKobo,
        priceKobo: storeProd.priceKobo * quantity,
      });
    }
  }

  let rolloverCoveredSet = new Set<string>();
  if ((!deps.store || deps.creditsDeps) && packageId) {
    const rolloverOutcome = await ensureCycleRolloverForOwner(
      {
        ownerUserId: profile.userId,
        activePackageId: packageId,
        activeCycleStartDate: pkg.cycleStartDate,
      },
      deps.creditsDeps,
    );
    if (rolloverOutcome.activeCycleSummary.rolledInKobo > 0) {
      const paidIds = new Set(
        giftItems
          .filter((slot) => slot.status === "gifted")
          .map((slot) => slot.productId),
      );
      const allocation = allocateRolloverAcrossBasket({
        items: resolvedBasketItems.map((i) => ({
          productId: i.productId,
          priceKobo: i.priceKobo,
        })),
        rolledInKobo: rolloverOutcome.activeCycleSummary.rolledInKobo,
        paidProductIds: paidIds,
      });
      rolloverCoveredSet = new Set(allocation.rolloverCoveredProductIds);
    }
  }

  const unpaidItems: SelfBuyItemView[] = [];
  for (const item of resolvedBasketItems) {
    const slot = slotByProduct.get(item.productId);
    if (slot?.status === "gifted") continue;
    if (rolloverCoveredSet.has(item.productId)) continue;
    if (
      slot?.status === "held" &&
      slot.holdExpiresAt &&
      slot.holdExpiresAt.getTime() > now.getTime()
    ) {
      continue;
    }

    unpaidItems.push(item);
  }

  const totals = computeCareCheckoutTotals({
    items: unpaidItems.map((i) => ({
      productId: i.productId,
      name: i.name,
      priceKobo: i.priceKobo,
    })),
    serviceFeePercent: settings.serviceFeePercent,
    serviceFeeMinKobo: settings.serviceFeeMinKobo,
  });

  return {
    username: readyProfile.username ?? "",
    displayName: readyProfile.name,
    ownerEmail: params.ownerEmail,
    city: readyProfile.city,
    zone: readyProfile.zone,
    shipDate: schedule.shipDate,
    giftingCutoffDate: schedule.giftingCutoffDate,
    nextPackageNotice: rolledForward,
    deliveryCovered: true,
    deliveryFeeKobo: 0,
    packagingCovered: true,
    selectedPackaging: null,
    packagingOptions: [],
    serviceFeePercent: settings.serviceFeePercent,
    serviceFeeMinKobo: settings.serviceFeeMinKobo,
    serviceFeeTiers: { ...settings.serviceFeeTiers },
    unpaidItems,
    defaultTotals: {
      itemsSubtotalKobo: totals.itemsSubtotalKobo,
      serviceFeeKobo: totals.serviceFeeKobo,
      deliveryFeeKobo: 0,
      deliveryIncluded: false,
      packagingFeeKobo: 0,
      packagingIncluded: false,
      totalKobo: totals.totalKobo,
    },
  };
}

/**
 * Returns public Top Carer badge (ONLY if she switched it on) and/or a giver's
 * personal streak when arriving from a verified reminder link.
 */
export async function getPublicBadgeAndGiverStreak(
  params: {
    ownerUserId: string;
    recipientDisplayName: string;
    showTopCarerPublicly: boolean;
    giverEmail?: string | null;
  },
  deps: RecordsServiceDeps = {},
): Promise<{
  topCarerBadge: Pick<TopCarerResult, "displayName" | "cyclesCount"> | null;
  giverStreak: GiverStreakResult | null;
}> {
  if (!params.showTopCarerPublicly && !params.giverEmail) {
    return { topCarerBadge: null, giverStreak: null };
  }

  const store = deps.store ?? createMongoRecordsStore();
  const [packages, orders] = await Promise.all([
    store.listPackagesForOwner(params.ownerUserId),
    store.listPaidOrdersForOwner(params.ownerUserId),
  ]);
  const events = toCycleEvents(packages, orders);

  let topCarerBadge: Pick<TopCarerResult, "displayName" | "cyclesCount"> | null =
    null;
  if (params.showTopCarerPublicly) {
    const winner = computeTopCarer(events);
    if (winner) {
      topCarerBadge = {
        displayName: winner.displayName,
        cyclesCount: winner.cyclesCount,
      };
    }
  }

  let giverStreak: GiverStreakResult | null = null;
  if (params.giverEmail) {
    giverStreak = computeGiverStreak({
      allCycleStartDates: packages.map((p) => p.cycleStartDate),
      events,
      giverEmail: params.giverEmail,
      recipientDisplayName: params.recipientDisplayName,
    });
  }

  return { topCarerBadge, giverStreak };
}

export async function deleteOwnerAccountAndData(
  ownerUserId: string,
  deps: RecordsServiceDeps = {},
): Promise<{ ok: true }> {
  const store = deps.store ?? createMongoRecordsStore();
  const now = (deps.now ?? (() => new Date()))();
  await store.deleteOwnerPersonalData(ownerUserId, now);
  return { ok: true };
}

/**
 * Convenience loader for /[username] server page: looks up her profile by username
 * and returns optional public Top Carer badge + verified giver streak without exposing userId.
 */
export async function getGiftPageSocialExtras(
  username: string,
  giverEmail: string | null,
  deps: RecordsServiceDeps = {},
): Promise<{
  topCarerBadge: { displayName: string; cyclesCount: number } | null;
  giverStreakMessage: string | null;
}> {
  const db = await getDb();
  const { recipientProfiles } = getCollections(db);
  const profile = await recipientProfiles.findOne({
    usernameNormalized: username.trim().toLowerCase(),
  });
  if (!profile) {
    return { topCarerBadge: null, giverStreakMessage: null };
  }

  const { topCarerBadge, giverStreak } = await getPublicBadgeAndGiverStreak(
    {
      ownerUserId: profile.userId,
      recipientDisplayName: profile.name,
      showTopCarerPublicly: Boolean(profile.showTopCarerPublicly),
      giverEmail,
    },
    deps,
  );

  return {
    topCarerBadge,
    giverStreakMessage: giverStreak?.message ?? null,
  };
}
