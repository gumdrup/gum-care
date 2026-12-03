import { ObjectId } from "mongodb";
import { z } from "zod";
import { formatStoreDisplayName, isStoreSelectable } from "@/lib/stores/service";
import { isBasketLocked, listBaskets } from "@/lib/lists/baskets";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type BasketFundingMode,
  type HeaderImageRecord,
  type PackageDocument,
  type PrivateAddress,
  type RecipientLocationRecord,
  type RecipientProfileDocument,
  type RestockIntervalCycles,
  type WishlistDocument,
  type BasketDocument,
  type StoreFulfilmentStatus,
} from "@/lib/db/collections";
import { getFulfilmentStatusesForProducts } from "@/lib/partner/purchases";
import {
  calculateRestockSchedule,
  restockInputSchema,
  type CycleSchedule,
} from "@/lib/cycle/calculator";
import {
  deriveZoneFromAddress,
  findOpenCity,
  joinCityWaitlist,
  type CityServiceDeps,
} from "@/lib/location/cities";
import { slugifyLocationCity } from "@/lib/location/places";
import {
  listCatalogueForCity,
  type CatalogueServiceDeps,
  type CityCatalogueItem,
} from "@/lib/catalogue/service";
import { formatProductWithBrand } from "@/lib/catalogue/brands";
import type { AppSettings } from "@/lib/settings/schema";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import {
  findApprovedStoreProductsByIds,
  type StoreProductDto,
} from "@/lib/stores/products";
import {
  listBalancesForRecipient,
  rollOverToCycle,
  type StoreCreditDeps,
} from "@/lib/credits/ledger";
import {
  checkUsernameChangeCooldown,
  normalizeUsername,
  validateUsername,
} from "@/lib/username/rules";
import {
  DEFAULT_PHONE_COUNTRY,
  parseAndValidatePhone,
} from "@/lib/phone/validate";
import {
  serializePublicList,
  type PublicWishlistPayload,
} from "./public-serializer";

export class ProfileDomainError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ProfileDomainError";
    this.status = status;
    this.code = code;
  }
}

export const accountDetailsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter your name (at least 2 characters).")
    .max(80, "Name is too long."),
  phone: z
    .string()
    .trim()
    .transform((raw, ctx) => {
      const checked = parseAndValidatePhone(raw, DEFAULT_PHONE_COUNTRY);
      if (!checked.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: checked.message,
        });
        return z.NEVER;
      }
      return checked.e164;
    }),
});

export const recipientLocationSchema = z.object({
  formattedAddress: z.string().trim().min(2, "Select your location.").max(240),
  area: z.string().trim().min(2, "Area is required.").max(80),
  city: z.string().trim().min(2, "City is required.").max(60),
  citySlug: z.string().trim().min(2).max(80).optional(),
  countryCode: z.string().trim().toUpperCase().min(2).max(3).default("NG"),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

export const addressStepSchema = z
  .object({
    city: z.string().trim().min(2, "Enter or choose your city.").max(60).optional(),
    street: z
      .string()
      .trim()
      .min(4, "Enter your street address.")
      .max(200, "Street address is too long.")
      .optional(),
    area: z
      .string()
      .trim()
      .min(2, "Enter your area or neighbourhood.")
      .max(80, "Area name is too long.")
      .optional(),
    landmark: z.string().trim().max(120).optional(),
    deliveryNote: z.string().trim().max(200).optional(),
    location: recipientLocationSchema.nullable().optional(),
  })
  .refine((val) => Boolean(val.location || val.city), {
    message: "Enter or choose your location.",
    path: ["city"],
  });

export const DEFAULT_BASKET_FUNDING_MODE: BasketFundingMode = "friends_family";
export const BASKET_SELF_BUY_CONSENT_VERSION = "2026-11-self-buy-v1";

export const basketFundingSchema = z.object({
  fundingMode: z.enum(["me", "friends_family", "both"]),
  selfBuyReminderOptedIn: z.boolean().optional(),
});

export function effectiveBasketFundingMode(
  profile: Pick<RecipientProfileDocument, "basketFundingMode">,
): BasketFundingMode {
  return profile.basketFundingMode ?? DEFAULT_BASKET_FUNDING_MODE;
}

export function isProfileReadyForDelivery(
  profile: Pick<
    RecipientProfileDocument,
    | "name"
    | "phone"
    | "city"
    | "citySlug"
    | "zone"
    | "address"
    | "waitlistedCity"
    | "restockDate"
  >,
): boolean {
  return Boolean(
    profile.name?.trim().length >= 2 &&
      profile.phone?.trim().length > 0 &&
      profile.city?.trim() &&
      profile.citySlug?.trim() &&
      profile.zone?.trim() &&
      profile.address?.street?.trim() &&
      profile.address?.area?.trim() &&
      !profile.waitlistedCity &&
      profile.restockDate,
  );
}

/**
 * The cycle her list is collecting for now: the first restock day whose gifting cutoff
 * is today or later (Africa/Lagos).
 */
export function upcomingRestockSchedule(
  restockDate: string,
  restockIntervalCycles: number | null | undefined,
  settings: Pick<AppSettings, "giftingCutoffDaysBeforePeriod">,
  now: Date,
): CycleSchedule {
  return calculateRestockSchedule({
    restockDate,
    restockIntervalCycles: normalizeRestockInterval(restockIntervalCycles),
    giftingCutoffDaysBeforeRestock: settings.giftingCutoffDaysBeforePeriod,
    cutoffOnOrAfter: new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10),
  });
}

/** 1 or 2 months; anything from 2 up (including a legacy 3) is 2. */
export function normalizeRestockInterval(raw?: number | null): RestockIntervalCycles {
  return typeof raw === "number" && raw >= 2 ? 2 : 1;
}

export function isWhatsAppConfirmed(
  profile: Pick<
    RecipientProfileDocument,
    "whatsappVerified" | "noWhatsappConfirmed"
  >,
): boolean {
  return Boolean(profile.whatsappVerified || profile.noWhatsappConfirmed);
}

/**
 * Returns the recipient's verified WhatsApp phone number if available and not
 * opted out, or null when she confirmed she does not have WhatsApp / has not verified.
 */
export function resolveRecipientWhatsAppPhone(
  profile: Pick<
    RecipientProfileDocument,
    "phone" | "whatsappPhone" | "whatsappVerified" | "noWhatsappConfirmed"
  >,
): string | null {
  if (profile.noWhatsappConfirmed) return null;
  if (profile.whatsappVerified && profile.whatsappPhone?.trim()) {
    return profile.whatsappPhone.trim();
  }
  return null;
}

export function isProfileReadyForPublicSharing(
  profile: Pick<
    RecipientProfileDocument,
    | "name"
    | "phone"
    | "username"
    | "city"
    | "citySlug"
    | "zone"
    | "address"
    | "waitlistedCity"
    | "restockDate"
    | "basketFundingMode"
    | "whatsappVerified"
    | "noWhatsappConfirmed"
  >,
): boolean {
  return (
    Boolean(profile.username?.trim()) &&
    effectiveBasketFundingMode(profile) !== "me" &&
    isWhatsAppConfirmed(profile) &&
    isProfileReadyForDelivery(profile)
  );
}

export const MAX_ITEM_QUANTITY = 10;

export function normalizeItemQuantity(raw?: number | null): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 1;
  return Math.max(1, Math.min(MAX_ITEM_QUANTITY, Math.round(raw)));
}

export interface SelectedWishlistItem {
  basketId: string;
  productId: string;
  quantity?: number;
  brandId?: string | null;
  brandName?: string | null;
  storeId?: string | null;
  storeName?: string | null;
}

export type WishlistSelectionInput = string | {
  basketId?: string;
  productId: string;
  quantity?: number;
  brandId?: string | null;
  storeId?: string | null;
  storeName?: string | null;
};

export interface ProfileSummaryForOwner {
  name: string;
  phone: string;
  whatsappPhone: string | null;
  whatsappVerified: boolean;
  noWhatsappConfirmed: boolean;
  whatsappConfirmed: boolean;
  username: string | null;
  usernameChangedAt: string | null;
  /** Her restock day anchor (repeats monthly, or every two months). */
  restockDate: string | null;
  restockIntervalCycles: RestockIntervalCycles;
  /** Optional monthly goal (integer kobo). */
  monthlyGoalKobo: number | null;
  schedule: CycleSchedule | null;
  city: string | null;
  citySlug: string | null;
  zone: string | null;
  address: PrivateAddress | null;
  location: RecipientLocationRecord | null;
  waitlistedCity: string | null;
  headerImage: {
    url: string;
    moderationStatus: "approved" | "pending" | "rejected";
  } | null;
  basketFundingMode: BasketFundingMode;
  selfBuyReminderOptedIn: boolean;
  readyForSelfBuy: boolean;
  sharePath: string | null;
  selectedProductIds: string[];
  selectedItems: SelectedWishlistItem[];
  /** Product IDs paid by actual cash in the current cycle (locked until next cycle). */
  lockedPaidProductIds: string[];
  /**
   * What each store says about her paid items (productId -> status), only when set.
   * `cannot_source` items may be swapped even though they are paid.
   */
  itemStoreStatuses: Record<string, StoreFulfilmentStatus>;
  /** Her baskets in priority order, each pinned to one store. */
  baskets: OwnerBasketSummary[];
  /** Her credit at each store ("Credit at <store>"), goods and delivery kept separate. */
  storeCredits: StoreCreditSummary[];
}

export interface OwnerBasketSummary {
  id: string;
  name: string;
  slug: string;
  priority: number;
  storeId: string | null;
  storeName: string | null;
  /** False when the pinned store is disabled or no longer active/verified on Gumdrup. */
  storeAvailable: boolean;
  status: BasketDocument["status"];
  /** Store is locked for the cycle gifts currently go to. */
  storeLocked: boolean;
  /** Link is fixed (a gift has been paid). */
  slugLocked: boolean;
  hasPaidGifts: boolean;
  itemCount: number;
  /** Her "Allow a personal shopper" switch (default on). */
  allowShopper: boolean;
}

export interface StoreCreditSummary {
  storeId: string;
  storeName: string;
  goodsKobo: number;
  deliveryKobo: number;
}

export interface ProfileStore {
  findByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  findByUsername(usernameNormalized: string): Promise<RecipientProfileDocument | null>;
  findRedirect(oldUsernameNormalized: string): Promise<string | null>;
  upsertProfile(
    userId: string,
    update: Partial<RecipientProfileDocument>,
    now: Date,
  ): Promise<RecipientProfileDocument>;
  saveUsernameRedirect(params: {
    oldUsernameNormalized: string;
    userId: string;
    targetUsernameNormalized: string;
    now: Date;
  }): Promise<void>;
  deleteRedirectForUsername(usernameNormalized: string): Promise<void>;
  findWishlist(userId: string): Promise<WishlistDocument | null>;
  saveWishlist(
    userId: string,
    items: Array<string | SelectedWishlistItem>,
    now: Date,
  ): Promise<WishlistDocument>;
  upsertOpenPackage(params: {
    userId: string;
    cycleStartDate: string;
    shipDate: string;
    giftingCutoffDate: string;
    city: string;
    citySlug: string;
    zone: string;
    totalValueKobo: number;
    now: Date;
  }): Promise<PackageDocument>;
  findLatestOpenPackage(userId: string): Promise<PackageDocument | null>;
}

function createMongoProfileStore(): ProfileStore {
  return {
    async findByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },

    async findByUsername(usernameNormalized) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ usernameNormalized });
    },

    async findRedirect(oldUsernameNormalized) {
      const db = await getDb();
      const { usernameRedirects } = getCollections(db);
      const doc = await usernameRedirects.findOne({ oldUsernameNormalized });
      return doc?.targetUsernameNormalized ?? null;
    },

    async upsertProfile(userId, update, now) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);

      const defaultsOnInsert: Partial<RecipientProfileDocument> = {
        userId,
        name: "",
        phone: "",
        username: null,
        usernameNormalized: null,
        usernameChangedAt: null,
        restockDate: null,
        city: null,
        citySlug: null,
        zone: null,
        address: null,
        waitlistedCity: null,
        headerImage: null,
        createdAt: now,
      };

      for (const key of Object.keys(update) as Array<keyof RecipientProfileDocument>) {
        delete defaultsOnInsert[key];
      }

      const result = await recipientProfiles.findOneAndUpdate(
        { userId },
        {
          $set: {
            ...update,
            updatedAt: now,
          },
          $setOnInsert: defaultsOnInsert,
        },
        { upsert: true, returnDocument: "after" },
      );

      if (!result) {
        throw new Error("Failed to save recipient profile.");
      }

      return result;
    },

    async saveUsernameRedirect({
      oldUsernameNormalized,
      userId,
      targetUsernameNormalized,
      now,
    }) {
      const db = await getDb();
      const { usernameRedirects } = getCollections(db);

      await usernameRedirects.updateMany(
        { userId },
        { $set: { targetUsernameNormalized } },
      );

      await usernameRedirects.updateOne(
        { oldUsernameNormalized },
        {
          $set: {
            userId,
            targetUsernameNormalized,
            createdAt: now,
          },
        },
        { upsert: true },
      );
    },

    async deleteRedirectForUsername(usernameNormalized) {
      const db = await getDb();
      const { usernameRedirects } = getCollections(db);
      await usernameRedirects.deleteOne({
        oldUsernameNormalized: usernameNormalized,
      });
    },

    async findWishlist(userId) {
      const db = await getDb();
      const { wishlists } = getCollections(db);
      return wishlists.findOne({ userId });
    },

    async saveWishlist(userId, rawItems, now) {
      const db = await getDb();
      const { wishlists } = getCollections(db);
      const records = rawItems.map((entry) =>
        typeof entry === "string"
          ? (() => {
              throw new Error("Wishlist items must belong to a basket.");
            })()
          : {
              basketId: entry.basketId,
              productId: entry.productId,
              quantity: normalizeItemQuantity(entry.quantity),
              brandId: entry.brandId ?? null,
              brandName: entry.brandName ?? null,
              storeId: entry.storeId ?? null,
              storeName: entry.storeName ?? null,
              addedAt: now,
            },
      );
      const result = await wishlists.findOneAndUpdate(
        { userId },
        {
          $set: {
            items: records,
            updatedAt: now,
          },
          $setOnInsert: {
            userId,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (!result) {
        throw new Error("Failed to save wishlist.");
      }
      return result;
    },

    async upsertOpenPackage(params) {
      const db = await getDb();
      const { packages } = getCollections(db);
      const result = await packages.findOneAndUpdate(
        {
          userId: params.userId,
          cycleStartDate: params.cycleStartDate,
        },
        {
          $set: {
            shipDate: params.shipDate,
            giftingCutoffDate: params.giftingCutoffDate,
            city: params.city,
            citySlug: params.citySlug,
            zone: params.zone,
            totalValueKobo: params.totalValueKobo,
            updatedAt: params.now,
          },
          $setOnInsert: {
            userId: params.userId,
            cycleStartDate: params.cycleStartDate,
            status: "open",
            createdAt: params.now,
          },
        },
        { upsert: true, returnDocument: "after" },
      );

      if (!result) {
        throw new Error("Failed to persist package record.");
      }
      return result;
    },

    async findLatestOpenPackage(userId) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOne(
        { userId, status: "open" },
        { sort: { cycleStartDate: -1 } },
      );
    },
  };
}

export interface ProfileServiceDeps {
  store?: ProfileStore;
  settingsDeps?: SettingsServiceDeps;
  cityDeps?: CityServiceDeps;
  catalogueDeps?: CatalogueServiceDeps;
  findApprovedStoreProductsByIds?: (ids: string[]) => Promise<StoreProductDto[]>;
  findLockedPaidProductIds?: (userId: string) => Promise<string[]>;
  /** Store statuses for her paid products (defaults to MongoDB). */
  findItemStoreStatuses?: (productIds: string[]) => Promise<Record<string, StoreFulfilmentStatus>>;
  creditsDeps?: StoreCreditDeps;
  /** Her baskets (defaults to MongoDB). */
  findBaskets?: (userId: string) => Promise<BasketDocument[]>;
  /** The cycle gifts currently go to (defaults to MongoDB). */
  findCurrentCycleId?: (userId: string, now: Date) => Promise<string | null>;
  /** Resolves display names for store ids (defaults to MongoDB). */
  findStoreNames?: (storeIds: string[]) => Promise<Map<string, string>>;
  now?: () => Date;
}

/**
 * Items a giver has paid for in any cycle that is still open and hasn't started yet
 * (her current cycle, and any later one a gift rolled into). Not just the latest cycle:
 * once a future cycle exists, the latest one is usually still empty, which used to
 * unlock everything she'd been gifted.
 */
async function findMongoLockedPaidProductIds(userId: string): Promise<string[]> {
  const db = await getDb();
  const { packages, giftItems } = getCollections(db);
  const today = new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10); // Lagos date
  const openPkgs = await packages
    .find({ userId, status: "open", cycleStartDate: { $gte: today } }, { projection: { _id: 1 } })
    .toArray();
  if (openPkgs.length === 0) return [];
  const gifted = await giftItems
    .find({ packageId: { $in: openPkgs.map((p) => p._id.toHexString()) }, status: "gifted" })
    .toArray();
  return [...new Set(gifted.map((item) => item.productId))];
}

async function resolveLockedPaidProductIds(
  userId: string,
  deps: ProfileServiceDeps,
): Promise<string[]> {
  if (deps.findLockedPaidProductIds) {
    return deps.findLockedPaidProductIds(userId);
  }
  if (deps.store) {
    return [];
  }
  return findMongoLockedPaidProductIds(userId);
}

async function resolveItemStoreStatuses(
  productIds: string[],
  deps: ProfileServiceDeps,
): Promise<Record<string, StoreFulfilmentStatus>> {
  if (productIds.length === 0) return {};
  if (deps.findItemStoreStatuses) return deps.findItemStoreStatuses(productIds);
  if (deps.store) return {};
  return getFulfilmentStatusesForProducts(productIds).catch(() => ({}));
}

async function resolveStoreProductsByIds(
  ids: string[],
  deps: ProfileServiceDeps,
): Promise<Map<string, StoreProductDto>> {
  if (ids.length === 0) return new Map();
  if (deps.findApprovedStoreProductsByIds) {
    const list = await deps.findApprovedStoreProductsByIds(ids);
    return new Map(list.map((p) => [p.id, p]));
  }
  if (deps.store) {
    // Unit tests with mocked ProfileStore stay isolated from MongoDB.
    return new Map();
  }
  const list = await findApprovedStoreProductsByIds(ids);
  return new Map(list.map((p) => [p.id, p]));
}

function storeProductToCityCatalogueItem(p: StoreProductDto): CityCatalogueItem {
  return {
    id: p.id,
    slug: p.id,
    name: p.brandName ? formatProductWithBrand(p.name, p.brandName) : p.name,
    description: p.description,
    photoUrl: p.photoUrl,
    priceKobo: p.priceKobo,
    brands: [],
  };
}

async function syncPackageRecordIfReady(
  profile: RecipientProfileDocument,
  selectedItems: Array<string | SelectedWishlistItem>,
  deps: ProfileServiceDeps,
): Promise<CycleSchedule | null> {
  if (!profile.restockDate) {
    return null;
  }

  const settings = await getSettings(deps.settingsDeps);
  const schedule = upcomingRestockSchedule(profile.restockDate, profile.restockIntervalCycles, settings, (deps.now ?? (() => new Date()))());

  if (profile.city && profile.citySlug && profile.zone && !profile.waitlistedCity) {
    const cityCatalogue = await listCatalogueForCity(
      profile.citySlug,
      deps.catalogueDeps,
    );
    const byId = new Map(cityCatalogue.map((item) => [item.id, item]));
    const missingIds = selectedItems
      .map((entry) => (typeof entry === "string" ? entry : entry.productId))
      .filter((id) => !byId.has(id));
    const storeProductsById = await resolveStoreProductsByIds(missingIds, deps);

    let totalValueKobo = 0;
    for (const entry of selectedItems) {
      const productId = typeof entry === "string" ? entry : entry.productId;
      const brandId = typeof entry === "string" ? null : entry.brandId ?? null;
      const qty =
        typeof entry === "string" ? 1 : normalizeItemQuantity(entry.quantity);
      const product = byId.get(productId);
      if (product) {
        if (brandId && product.brands.length > 0) {
          const brand = product.brands.find((b) => b.id === brandId);
          totalValueKobo += (brand ? brand.priceKobo : product.priceKobo) * qty;
        } else {
          totalValueKobo += product.priceKobo * qty;
        }
        continue;
      }
      const storeProduct = storeProductsById.get(productId);
      if (storeProduct) {
        totalValueKobo += storeProduct.priceKobo * qty;
      }
    }

    const store = deps.store ?? createMongoProfileStore();
    const now = (deps.now ?? (() => new Date()))();
    await store.upsertOpenPackage({
      userId: profile.userId,
      cycleStartDate: schedule.restockDate,
      shipDate: schedule.shipDate,
      giftingCutoffDate: schedule.giftingCutoffDate,
      city: profile.city,
      citySlug: profile.citySlug,
      zone: profile.zone,
      totalValueKobo,
      now,
    });
  }

  return schedule;
}

export async function getOwnerProfileSummary(
  userId: string,
  deps: ProfileServiceDeps = {},
): Promise<ProfileSummaryForOwner> {
  const store = deps.store ?? createMongoProfileStore();
  const [profile, wishlist, settings] = await Promise.all([
    store.findByUserId(userId),
    store.findWishlist(userId),
    getSettings(deps.settingsDeps),
  ]);

  const selectedItems: SelectedWishlistItem[] = (wishlist?.items ?? []).map(
    (i) => ({
      basketId: i.basketId,
      productId: i.productId,
      quantity: normalizeItemQuantity(i.quantity),
      brandId: i.brandId ?? null,
      brandName: i.brandName ?? null,
      storeId: i.storeId ?? null,
      storeName: i.storeName ?? null,
    }),
  );
  const selectedProductIds = selectedItems.map((i) => i.productId);

  if (!profile) {
    return {
      name: "",
      phone: "",
      whatsappPhone: null,
      whatsappVerified: false,
      noWhatsappConfirmed: false,
      whatsappConfirmed: false,
      username: null,
      usernameChangedAt: null,
      restockDate: null,
      monthlyGoalKobo: null,
      restockIntervalCycles: 1,
      schedule: null,
      city: null,
      citySlug: null,
      zone: null,
      address: null,
      location: null,
      waitlistedCity: null,
      headerImage: null,
      basketFundingMode: DEFAULT_BASKET_FUNDING_MODE,
      selfBuyReminderOptedIn: false,
      readyForSelfBuy: false,
      sharePath: null,
      selectedProductIds,
      selectedItems,
      lockedPaidProductIds: [],
      itemStoreStatuses: {},
      baskets: [],
      storeCredits: [],
    };
  }

  const restockIntervalCycles = normalizeRestockInterval(
    profile.restockIntervalCycles,
  );
  const schedule = profile.restockDate
    ? upcomingRestockSchedule(profile.restockDate, restockIntervalCycles, settings, (deps.now ?? (() => new Date()))())
    : null;

  const basketFundingMode = effectiveBasketFundingMode(profile);
  const selfBuyReminderOptedIn = Boolean(
    profile.selfBuyReminderConsent?.optedIn &&
      !profile.selfBuyReminderConsent.cancelledAt,
  );
  const readyForSelfBuy = Boolean(schedule && isProfileReadyForDelivery(profile));
  const canShare = Boolean(
    schedule && isProfileReadyForPublicSharing(profile),
  );

  const lockedPaidProductIds = await resolveLockedPaidProductIds(userId, deps);
  const itemStoreStatuses = await resolveItemStoreStatuses(lockedPaidProductIds, deps);
  let storeCredits: StoreCreditSummary[] = [];

  if (!deps.store || deps.creditsDeps) {
    const openPkg = await store.findLatestOpenPackage(userId);
    if (openPkg?._id) {
      // Unspent credit moves into the current cycle, always at the same store.
      await rollOverToCycle(
        { recipientId: userId, activeCycleId: openPkg._id.toHexString() },
        deps.creditsDeps,
      );
    }
    const balances = await listBalancesForRecipient(userId, deps.creditsDeps);
    const storeIds = Array.from(new Set(balances.map((b) => b.storeId)));
    const names = storeIds.length > 0 ? await resolveStoreNames(storeIds, deps) : new Map<string, string>();
    const byStore = new Map<string, StoreCreditSummary>();
    for (const b of balances) {
      const entry = byStore.get(b.storeId) ?? {
        storeId: b.storeId,
        storeName: names.get(b.storeId) ?? "Partner store",
        goodsKobo: 0,
        deliveryKobo: 0,
      };
      if (b.kind === "goods") entry.goodsKobo += b.balanceKobo;
      else entry.deliveryKobo += b.balanceKobo;
      byStore.set(b.storeId, entry);
    }
    storeCredits = Array.from(byStore.values()).filter((c) => c.goodsKobo > 0 || c.deliveryKobo > 0);
  }

  return {
    name: profile.name,
    phone: profile.phone,
    whatsappPhone: profile.whatsappPhone ?? null,
    whatsappVerified: Boolean(profile.whatsappVerified),
    noWhatsappConfirmed: Boolean(profile.noWhatsappConfirmed),
    whatsappConfirmed: isWhatsAppConfirmed(profile),
    username: profile.username,
    usernameChangedAt: profile.usernameChangedAt
      ? profile.usernameChangedAt.toISOString()
      : null,
    restockDate: profile.restockDate,
    restockIntervalCycles,
    monthlyGoalKobo: profile.monthlyGoalKobo ?? null,
    schedule,
    city: profile.city,
    citySlug: profile.citySlug,
    zone: profile.zone,
    address: profile.address,
    location: profile.location ?? null,
    waitlistedCity: profile.waitlistedCity,
    headerImage: profile.headerImage
      ? {
          url: profile.headerImage.url,
          moderationStatus: profile.headerImage.moderationStatus,
        }
      : null,
    basketFundingMode,
    selfBuyReminderOptedIn,
    readyForSelfBuy,
    sharePath: canShare && profile.username ? `/${profile.username}` : null,
    selectedProductIds,
    selectedItems,
    lockedPaidProductIds,
    itemStoreStatuses,
    baskets: await summarizeBaskets(userId, wishlist, deps),
    storeCredits,
  };
}

async function resolveBaskets(userId: string, deps: ProfileServiceDeps): Promise<BasketDocument[]> {
  if (deps.findBaskets) return deps.findBaskets(userId);
  if (deps.store) return [];
  return listBaskets(userId);
}

async function resolveBasket(userId: string, basketId: string, deps: ProfileServiceDeps): Promise<BasketDocument | null> {
  return (await resolveBaskets(userId, deps)).find((b) => b._id?.toHexString() === basketId) ?? null;
}

async function summarizeBaskets(
  userId: string,
  wishlist: WishlistDocument | null,
  deps: ProfileServiceDeps,
): Promise<OwnerBasketSummary[]> {
  const baskets = await resolveBaskets(userId, deps);
  if (baskets.length === 0) return [];
  const currentCycleId = deps.store && !deps.findCurrentCycleId ? null : await (deps.findCurrentCycleId ?? findMongoCurrentCycleId)(userId, (deps.now ?? (() => new Date()))());
  const storeIds = Array.from(
    new Set(baskets.map((b) => b.storeId).filter((id): id is string => Boolean(id))),
  );
  const availableStoreIds = await resolveAvailableStoreIds(storeIds, deps);
  return baskets.map((b) => ({
    id: b._id!.toHexString(),
    name: b.name,
    slug: b.slug,
    priority: b.priority,
    storeId: b.storeId,
    storeName: b.storeName,
    storeAvailable: !b.storeId || availableStoreIds === null || availableStoreIds.has(b.storeId),
    status: b.status,
    storeLocked: isBasketLocked(b, currentCycleId),
    slugLocked: Boolean(b.slugLockedAt),
    hasPaidGifts: b.hasPaidGifts,
    itemCount: (wishlist?.items ?? []).filter((i) => i.basketId === b._id!.toHexString()).length,
    allowShopper: b.allowShopper !== false,
  }));
}

async function resolveAvailableStoreIds(
  storeIds: string[],
  deps: ProfileServiceDeps,
): Promise<Set<string> | null> {
  if (storeIds.length === 0 || deps.store) return null;
  const ids = storeIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  if (ids.length === 0) return new Set();
  const docs = await getCollections(await getDb()).partnerStores.find({ _id: { $in: ids } }).toArray();
  return new Set(docs.filter((d) => isStoreSelectable(d)).map((d) => d._id!.toHexString()));
}

async function findMongoCurrentCycleId(userId: string, now: Date): Promise<string | null> {
  const db = await getDb();
  const today = new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
  const pkg = await getCollections(db).packages.findOne(
    { userId, giftingCutoffDate: { $gte: today } },
    { sort: { cycleStartDate: 1 } },
  );
  return pkg?._id ? pkg._id.toHexString() : null;
}

async function resolveStoreNames(storeIds: string[], deps: ProfileServiceDeps): Promise<Map<string, string>> {
  if (deps.findStoreNames) return deps.findStoreNames(storeIds);
  const db = await getDb();
  const ids = storeIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  const docs = await getCollections(db).partnerStores.find({ _id: { $in: ids } }).toArray();
  return new Map(docs.map((d) => [d._id!.toHexString(), formatStoreDisplayName(d.name, d.branchName)]));
}

export async function saveBasketFundingPreferences(
  userId: string,
  rawInput: unknown,
  deps: ProfileServiceDeps = {},
): Promise<RecipientProfileDocument> {
  const parsed = basketFundingSchema.parse(rawInput);
  const store = deps.store ?? createMongoProfileStore();
  const now = (deps.now ?? (() => new Date()))();

  const update: Partial<RecipientProfileDocument> = {
    basketFundingMode: parsed.fundingMode,
  };

  if (parsed.fundingMode === "friends_family") {
    update.selfBuyReminderConsent = {
      optedIn: false,
      textVersion: BASKET_SELF_BUY_CONSENT_VERSION,
      consentedAt: now,
      cancelledAt: now,
    };
  } else if (typeof parsed.selfBuyReminderOptedIn === "boolean") {
    update.selfBuyReminderConsent = parsed.selfBuyReminderOptedIn
      ? {
          optedIn: true,
          textVersion: BASKET_SELF_BUY_CONSENT_VERSION,
          consentedAt: now,
          cancelledAt: null,
        }
      : {
          optedIn: false,
          textVersion: BASKET_SELF_BUY_CONSENT_VERSION,
          consentedAt: now,
          cancelledAt: now,
        };
  }

  return store.upsertProfile(userId, update, now);
}

export async function saveAccountDetails(
  userId: string,
  rawInput: unknown,
  deps: ProfileServiceDeps = {},
): Promise<RecipientProfileDocument> {
  const parsed = accountDetailsSchema.parse(rawInput);
  const store = deps.store ?? createMongoProfileStore();
  const now = (deps.now ?? (() => new Date()))();
  return store.upsertProfile(
    userId,
    { name: parsed.name, phone: parsed.phone },
    now,
  );
}

export async function claimOrChangeUsername(
  userId: string,
  rawUsername: string,
  deps: ProfileServiceDeps = {},
): Promise<{ username: string; previousUsername: string | null }> {
  const validation = validateUsername(rawUsername);
  if (!validation.ok) {
    throw new ProfileDomainError(400, validation.code, validation.message);
  }

  const store = deps.store ?? createMongoProfileStore();
  const now = (deps.now ?? (() => new Date()))();
  const [existingProfile, settings] = await Promise.all([
    store.findByUserId(userId),
    getSettings(deps.settingsDeps),
  ]);

  const currentNormalized = existingProfile?.usernameNormalized ?? null;
  if (currentNormalized === validation.usernameNormalized) {
    return { username: validation.username, previousUsername: null };
  }

  // Enforce 30-day change limit (read from settings) only when changing an existing username.
  if (currentNormalized && existingProfile?.usernameChangedAt) {
    const cooldown = checkUsernameChangeCooldown({
      lastChangedAt: existingProfile.usernameChangedAt,
      cooldownDays: settings.usernameChangeLimitDays,
      now,
    });
    if (!cooldown.allowed) {
      throw new ProfileDomainError(
        429,
        "USERNAME_COOLDOWN",
        `You can change your username again in ${cooldown.daysRemaining} day(s).`,
      );
    }
  }

  // Ensure case-insensitive uniqueness across active profiles.
  const taken = await store.findByUsername(validation.usernameNormalized);
  if (taken && taken.userId !== userId) {
    throw new ProfileDomainError(
      409,
      "USERNAME_TAKEN",
      "That username is already taken. Try another one.",
    );
  }

  try {
    await store.upsertProfile(
      userId,
      {
        username: validation.username,
        usernameNormalized: validation.usernameNormalized,
        usernameChangedAt: now,
      },
      now,
    );
  } catch (error) {
    // Handle race condition against unique MongoDB index (E11000).
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      throw new ProfileDomainError(
        409,
        "USERNAME_TAKEN",
        "That username is already taken. Try another one.",
      );
    }
    throw error;
  }

  // Remove any old redirect pointing away from the newly claimed username.
  await store.deleteRedirectForUsername(validation.usernameNormalized);

  if (currentNormalized) {
    await store.saveUsernameRedirect({
      oldUsernameNormalized: currentNormalized,
      userId,
      targetUsernameNormalized: validation.usernameNormalized,
      now,
    });
  }

  return {
    username: validation.username,
    previousUsername: currentNormalized,
  };
}

/** Her restock day, how often it repeats, and her optional monthly goal (integer kobo). */
export const restockDetailsSchema = restockInputSchema.extend({
  monthlyGoalKobo: z
    .number({ invalid_type_error: "Enter your monthly goal in naira." })
    .int("Monthly goal must be whole kobo.")
    .min(100, "Monthly goal must be at least ₦1.")
    .max(100_000_000, "Monthly goal cannot be more than ₦1,000,000.")
    .nullable()
    .optional(),
});

export async function saveCycleDetails(
  userId: string,
  rawInput: unknown,
  deps: ProfileServiceDeps = {},
): Promise<{ schedule: CycleSchedule }> {
  const parsed = restockDetailsSchema.parse(rawInput);
  const store = deps.store ?? createMongoProfileStore();
  const now = (deps.now ?? (() => new Date()))();

  const [updatedProfile, wishlist] = await Promise.all([
    store.upsertProfile(
      userId,
      {
        restockDate: parsed.restockDate,
        restockIntervalCycles: normalizeRestockInterval(
          parsed.restockIntervalCycles,
        ),
        // Undefined leaves her goal as it is; null clears it.
        ...(parsed.monthlyGoalKobo !== undefined ? { monthlyGoalKobo: parsed.monthlyGoalKobo } : {}),
      },
      now,
    ),
    store.findWishlist(userId),
  ]);

  const schedule = await syncPackageRecordIfReady(
    updatedProfile,
    wishlist?.items.map((i) => i.productId) ?? [],
    deps,
  );

  if (!schedule) {
    throw new Error("Could not calculate your restock schedule.");
  }

  return { schedule };
}

export type SaveCityAddressResult =
  | { status: "open"; city: string; citySlug: string; zone: string }
  | { status: "waitlisted"; city: string; email: string };

export async function saveCityAndAddress(
  userId: string,
  userEmail: string,
  rawInput: unknown,
  deps: ProfileServiceDeps = {},
): Promise<SaveCityAddressResult> {
  const parsed = addressStepSchema.parse(rawInput);
  const store = deps.store ?? createMongoProfileStore();
  const now = (deps.now ?? (() => new Date()))();

  // New Places Autocomplete flow: location carries formattedAddress, area, city, lat, lng.
  if (parsed.location) {
    const loc = parsed.location;
    const matchedOpenCity = await findOpenCity(loc.city, deps.cityDeps);
    const city = matchedOpenCity?.name ?? loc.city;
    const citySlug =
      matchedOpenCity?.slug ??
      (loc.citySlug ? slugifyLocationCity(loc.citySlug) : slugifyLocationCity(loc.city));
    const area = parsed.area ?? loc.area;
    const street = parsed.street ?? loc.formattedAddress;
    const zone = matchedOpenCity
      ? deriveZoneFromAddress({
          citySlug,
          area,
          street,
        })
      : area;

    const locationRecord: RecipientLocationRecord = {
      formattedAddress: loc.formattedAddress,
      area,
      city,
      citySlug,
      countryCode: loc.countryCode,
      lat: loc.lat,
      lng: loc.lng,
    };

    const [updatedProfile, wishlist] = await Promise.all([
      store.upsertProfile(
        userId,
        {
          city,
          citySlug,
          zone,
          location: locationRecord,
          address: {
            street,
            area,
            ...(parsed.landmark ? { landmark: parsed.landmark } : {}),
            ...(parsed.deliveryNote ? { deliveryNote: parsed.deliveryNote } : {}),
          },
          waitlistedCity: null,
        },
        now,
      ),
      store.findWishlist(userId),
    ]);

    await syncPackageRecordIfReady(
      updatedProfile,
      wishlist?.items.map((i) => ({
        basketId: i.basketId,
        productId: i.productId,
        quantity: normalizeItemQuantity(i.quantity),
        brandId: i.brandId ?? null,
        brandName: i.brandName ?? null,
        storeId: i.storeId ?? null,
        storeName: i.storeName ?? null,
      })) ?? [],
      deps,
    );

    return {
      status: "open",
      city,
      citySlug,
      zone,
    };
  }

  const cityName = parsed.city ?? "";
  let openCity: Awaited<ReturnType<typeof findOpenCity>> = await findOpenCity(cityName, deps.cityDeps);

  if (!openCity && !deps.cityDeps) {
    // If an active nationwide store is live, let her proceed without trapping her in a city waitlist.
    const { hasActiveNationwideStore } = await import("@/lib/stores/service");
    if (await hasActiveNationwideStore().catch(() => false)) {
      const slug = cityName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (slug) {
        openCity = {
          slug,
          name: cityName,
          countryCode: "NG",
          countryName: "Nigeria",
          isOpen: true,
          createdAt: now,
          updatedAt: now,
        };
      }
    }
  }

  if (!openCity) {
    await joinCityWaitlist(
      { email: userEmail, city: cityName, userId },
      deps.cityDeps,
    );

    // Waitlisted city -> clear open city/address so no share link is created.
    await store.upsertProfile(
      userId,
      {
        city: null,
        citySlug: null,
        zone: null,
        address: null,
        waitlistedCity: cityName,
      },
      now,
    );

    return {
      status: "waitlisted",
      city: cityName,
      email: userEmail,
    };
  }

  if (!parsed.street || !parsed.area) {
    throw new ProfileDomainError(
      400,
      "ADDRESS_REQUIRED",
      "Enter both your street address and area/neighbourhood.",
    );
  }

  const zone = deriveZoneFromAddress({
    citySlug: openCity.slug,
    area: parsed.area,
    street: parsed.street,
  });

  const [updatedProfile, wishlist] = await Promise.all([
    store.upsertProfile(
      userId,
      {
        city: openCity.name,
        citySlug: openCity.slug,
        zone,
        address: {
          street: parsed.street,
          area: parsed.area,
          ...(parsed.landmark ? { landmark: parsed.landmark } : {}),
          ...(parsed.deliveryNote ? { deliveryNote: parsed.deliveryNote } : {}),
        },
        waitlistedCity: null,
      },
      now,
    ),
    store.findWishlist(userId),
  ]);

  await syncPackageRecordIfReady(
    updatedProfile,
    wishlist?.items.map((i) => ({
      basketId: i.basketId,
      productId: i.productId,
      brandId: i.brandId ?? null,
      brandName: i.brandName ?? null,
      storeId: i.storeId ?? null,
      storeName: i.storeName ?? null,
    })) ?? [],
    deps,
  );

  return {
    status: "open",
    city: openCity.name,
    citySlug: openCity.slug,
    zone,
  };
}

/**
 * Saves the items of ONE basket. Items must come from that basket's store; other
 * baskets' items are left untouched. The items-per-list cap applies per basket.
 */
export async function saveWishlistSelection(
  userId: string,
  basketId: string,
  rawSelections: WishlistSelectionInput[],
  deps: ProfileServiceDeps = {},
): Promise<{ items: CityCatalogueItem[]; maxItems: number }> {
  const store = deps.store ?? createMongoProfileStore();
  const [profile, settings] = await Promise.all([
    store.findByUserId(userId),
    getSettings(deps.settingsDeps),
  ]);

  if (!profile?.citySlug || profile.waitlistedCity) {
    throw new ProfileDomainError(
      400,
      "OPEN_CITY_REQUIRED",
      "Set an open delivery city before building your list.",
    );
  }

  // Deduplicate by productId (keeping the latest brand & quantity selection for each product).
  const deduped = new Map<
    string,
    { productId: string; brandId: string | null; quantity: number }
  >();
  for (const raw of rawSelections) {
    const productId = (typeof raw === "string" ? raw : raw.productId).trim();
    if (!productId) continue;
    const brandId =
      typeof raw === "string" ? null : (raw.brandId?.trim() || null);
    const quantity =
      typeof raw === "string" ? 1 : normalizeItemQuantity(raw.quantity);
    deduped.set(productId, { productId, brandId, quantity });
  }
  const normalizedSelections = Array.from(deduped.values());

  if (normalizedSelections.length > settings.itemsPerList) {
    throw new ProfileDomainError(
      400,
      "LIST_CAP_EXCEEDED",
      `You can pick at most ${settings.itemsPerList} items in one basket.`,
    );
  }

  // Enforce strict paid-item locking for the current cycle.
  // Items covered by rollover are NOT in gift_items as "gifted" and stay editable/unlocked.
  const [allLockedPaidIds, existingWishlist] = await Promise.all([
    resolveLockedPaidProductIds(userId, deps),
    store.findWishlist(userId),
  ]);
  // A paid item the store says it cannot source may be swapped: her credit is naira, not the item.
  const storeStatuses = await resolveItemStoreStatuses(allLockedPaidIds, deps);
  const lockedPaidIds = allLockedPaidIds.filter((id) => storeStatuses[id] !== "cannot_source");
  const otherBasketItems = (existingWishlist?.items ?? []).filter((item) => item.basketId !== basketId);
  const thisBasketItems = (existingWishlist?.items ?? []).filter((item) => item.basketId === basketId);
  const thisBasketIds = new Set(thisBasketItems.map((item) => item.productId));
  const existingQtyById = new Map(
    thisBasketItems.map((item) => [
      item.productId,
      normalizeItemQuantity(item.quantity),
    ]),
  );
  const missingOrMutatedLockedId = lockedPaidIds.filter((id) => thisBasketIds.has(id)).find((lockedId) => {
    const nextSel = deduped.get(lockedId);
    if (!nextSel) return true;
    const prevQty = existingQtyById.get(lockedId);
    return prevQty !== undefined && nextSel.quantity !== prevQty;
  });
  if (missingOrMutatedLockedId) {
    throw new ProfileDomainError(
      409,
      "PAID_ITEM_LOCKED",
      "Items already paid for in your current cycle cannot be removed or changed until your next cycle. You can still swap unpaid items or add new ones up to your basket limit.",
    );
  }

  // Each basket is pinned to one store: catalogue and prices come from that store only.
  const basket = await resolveBasket(userId, basketId, deps);
  if (!basket || basket.status === "closed") {
    throw new ProfileDomainError(404, "BASKET_NOT_FOUND", "That basket was not found.");
  }
  const pinnedStoreId = basket.storeId;
  if (!pinnedStoreId && normalizedSelections.length > 0) {
    throw new ProfileDomainError(
      400,
      "STORE_REQUIRED",
      "Pick this basket's store first, then add items from it.",
    );
  }
  const approvedStoreProducts = await resolveStoreProductsByIds(
    normalizedSelections.map((sel) => sel.productId),
    deps,
  );

  const selectedItems: CityCatalogueItem[] = [];
  const toPersist: SelectedWishlistItem[] = [];

  for (const sel of normalizedSelections) {
    const storeProduct = approvedStoreProducts.get(sel.productId);
    if (!storeProduct || storeProduct.storeId !== pinnedStoreId) {
      throw new ProfileDomainError(
        400,
        "ITEM_NOT_AT_STORE",
        "One or more items are not available at this basket's store.",
      );
    }
    const catItem = storeProductToCityCatalogueItem(storeProduct);
    selectedItems.push({
      ...catItem,
      priceKobo: catItem.priceKobo * sel.quantity,
    });
    toPersist.push({
      basketId,
      productId: storeProduct.id,
      quantity: sel.quantity,
      brandId: null,
      brandName: storeProduct.brandName,
      storeId: storeProduct.storeId,
      storeName: storeProduct.storeName,
    });
  }

  const now = (deps.now ?? (() => new Date()))();
  await store.saveWishlist(
    userId,
    [
      ...otherBasketItems.map((item) => ({
        basketId: item.basketId,
        productId: item.productId,
        quantity: item.quantity,
        brandId: item.brandId ?? null,
        brandName: item.brandName ?? null,
        storeId: item.storeId ?? null,
        storeName: item.storeName ?? null,
      })),
      ...toPersist,
    ],
    now,
  );
  await syncPackageRecordIfReady(profile, toPersist, deps);

  return { items: selectedItems, maxItems: settings.itemsPerList };
}

export async function setProfileHeaderImage(
  userId: string,
  headerImage: HeaderImageRecord | null,
  deps: ProfileServiceDeps = {},
): Promise<{ previousKey: string | null }> {
  const store = deps.store ?? createMongoProfileStore();
  const existing = await store.findByUserId(userId);
  const previousKey = existing?.headerImage?.key ?? null;
  const now = (deps.now ?? (() => new Date()))();

  await store.upsertProfile(userId, { headerImage }, now);
  return { previousKey };
}

export type PublicListLookupResult =
  | { kind: "found"; data: PublicWishlistPayload }
  | { kind: "redirect"; targetUsername: string }
  | { kind: "not_found" };

/**
 * Safe public lookup by username. Handles old-username redirects and
 * serializes ONLY public fields (never address, cycle dates, phone, or
 * unapproved header images).
 */
export async function lookupPublicListByUsername(
  rawUsername: string,
  deps: ProfileServiceDeps = {},
): Promise<PublicListLookupResult> {
  const normalized = normalizeUsername(rawUsername);
  if (!normalized) {
    return { kind: "not_found" };
  }

  const store = deps.store ?? createMongoProfileStore();
  const profile = await store.findByUsername(normalized);

  if (!profile) {
    const redirected = await store.findRedirect(normalized);
    if (redirected) {
      return { kind: "redirect", targetUsername: redirected };
    }
    return { kind: "not_found" };
  }

  if (!isProfileReadyForPublicSharing(profile) || !profile.citySlug) {
    return { kind: "not_found" };
  }

  const [activePackage, wishlist, cityCatalogue] = await Promise.all([
    store.findLatestOpenPackage(profile.userId),
    store.findWishlist(profile.userId),
    listCatalogueForCity(profile.citySlug, deps.catalogueDeps),
  ]);

  if (!activePackage) {
    return { kind: "not_found" };
  }

  const catalogueById = new Map(cityCatalogue.map((item) => [item.id, item]));
  const missingStoreProductIds = (wishlist?.items ?? [])
    .map((entry) => entry.productId)
    .filter((id) => !catalogueById.has(id));
  const storeProductsById = await resolveStoreProductsByIds(
    missingStoreProductIds,
    deps,
  );
  const items: CityCatalogueItem[] = [];
  for (const entry of wishlist?.items ?? []) {
    const item = catalogueById.get(entry.productId);
    if (item) {
      if (item.brands.length > 0 && entry.brandId) {
        const brand = item.brands.find((b) => b.id === entry.brandId);
        if (!brand) continue;
        items.push({
          ...item,
          name: formatProductWithBrand(item.name, brand.name),
          priceKobo: brand.priceKobo,
        });
      } else if (item.brands.length === 0) {
        items.push(item);
      }
      continue;
    }
    const storeProduct = storeProductsById.get(entry.productId);
    if (storeProduct) {
      items.push(storeProductToCityCatalogueItem(storeProduct));
    }
  }

  return {
    kind: "found",
    data: serializePublicList({ profile, activePackage, items }),
  };
}
