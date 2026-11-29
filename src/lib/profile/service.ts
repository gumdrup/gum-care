import { z } from "zod";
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
} from "@/lib/db/collections";
import {
  calculateCycleSchedule,
  cycleInputSchema,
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
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import {
  findApprovedStoreProductsByIds,
  type StoreProductDto,
} from "@/lib/stores/products";
import {
  type CareCreditsDeps,
  type CareCreditSummary,
} from "@/lib/credits/ledger";
import {
  allocateRolloverAcrossBasket,
  ensureCycleRolloverForOwner,
} from "@/lib/credits/rollover";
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
    | "lastPeriodStartDate"
    | "cycleLengthDays"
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
      profile.lastPeriodStartDate &&
      typeof profile.cycleLengthDays === "number" &&
      profile.cycleLengthDays > 0,
  );
}

export function normalizeRestockInterval(raw?: number | null): RestockIntervalCycles {
  if (raw === 2 || raw === 3) return raw;
  return 1;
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
    | "lastPeriodStartDate"
    | "cycleLengthDays"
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
  productId: string;
  quantity?: number;
  brandId?: string | null;
  brandName?: string | null;
  storeId?: string | null;
  storeName?: string | null;
}

export type WishlistSelectionInput = string | {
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
  lastPeriodStartDate: string | null;
  cycleLengthDays: number | null;
  restockIntervalCycles: RestockIntervalCycles;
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
  /** Product IDs dynamically covered by rolled-over Care Credits (editable/unlocked). */
  rolloverCoveredProductIds: string[];
  /** Active cycle Care Credits balance summary, if a cycle package exists. */
  careCredits: CareCreditSummary | null;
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
        lastPeriodStartDate: null,
        cycleLengthDays: null,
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
          ? {
              productId: entry,
              quantity: 1,
              brandId: null,
              brandName: null,
              storeId: null,
              storeName: null,
              addedAt: now,
            }
          : {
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
  creditsDeps?: CareCreditsDeps;
  now?: () => Date;
}

async function findMongoLockedPaidProductIds(userId: string): Promise<string[]> {
  const db = await getDb();
  const { packages, giftItems } = getCollections(db);
  const openPkg = await packages.findOne(
    { userId, status: "open" },
    { sort: { cycleStartDate: -1 } },
  );
  if (!openPkg?._id) return [];
  const gifted = await giftItems
    .find({ packageId: openPkg._id.toHexString(), status: "gifted" })
    .toArray();
  return gifted.map((item) => item.productId);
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
  if (!profile.lastPeriodStartDate || !profile.cycleLengthDays) {
    return null;
  }

  const settings = await getSettings(deps.settingsDeps);
  const schedule = calculateCycleSchedule({
    lastPeriodStartDate: profile.lastPeriodStartDate,
    cycleLengthDays: profile.cycleLengthDays,
    restockIntervalCycles: normalizeRestockInterval(
      profile.restockIntervalCycles,
    ),
    giftingCutoffDaysBeforePeriod: settings.giftingCutoffDaysBeforePeriod,
    shipDateDaysBeforePeriod: settings.shipDateDaysBeforePeriod,
    giftingCutoffDaysBeforeShip: settings.giftingCutoffDaysBeforeShip,
  });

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
      cycleStartDate: schedule.predictedPeriodStart,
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
      lastPeriodStartDate: null,
      cycleLengthDays: null,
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
      rolloverCoveredProductIds: [],
      careCredits: null,
    };
  }

  const restockIntervalCycles = normalizeRestockInterval(
    profile.restockIntervalCycles,
  );
  const schedule =
    profile.lastPeriodStartDate && profile.cycleLengthDays
      ? calculateCycleSchedule({
          lastPeriodStartDate: profile.lastPeriodStartDate,
          cycleLengthDays: profile.cycleLengthDays,
          restockIntervalCycles,
          giftingCutoffDaysBeforePeriod: settings.giftingCutoffDaysBeforePeriod,
          shipDateDaysBeforePeriod: settings.shipDateDaysBeforePeriod,
          giftingCutoffDaysBeforeShip: settings.giftingCutoffDaysBeforeShip,
        })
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
  let careCredits: CareCreditSummary | null = null;
  let rolloverCoveredProductIds: string[] = [];

  if (!deps.store || deps.creditsDeps) {
    const openPkg = await store.findLatestOpenPackage(userId);
    if (openPkg?._id) {
      const outcome = await ensureCycleRolloverForOwner(
        {
          ownerUserId: userId,
          activePackageId: openPkg._id.toHexString(),
          activeCycleStartDate: openPkg.cycleStartDate,
        },
        deps.creditsDeps,
      );
      careCredits = outcome.activeCycleSummary;

      if (careCredits.rolledInKobo > 0 && selectedItems.length > 0 && profile.citySlug) {
        const [cityCatalogue, storeProductsById] = await Promise.all([
          listCatalogueForCity(profile.citySlug, deps.catalogueDeps),
          resolveStoreProductsByIds(selectedProductIds, deps),
        ]);
        const cityById = new Map(cityCatalogue.map((item) => [item.id, item]));
        const pricedItems = selectedItems.flatMap((entry) => {
          const quantity = normalizeItemQuantity(entry.quantity);
          const catItem = cityById.get(entry.productId);
          if (catItem) {
            const brand =
              entry.brandId && catItem.brands.length > 0
                ? catItem.brands.find((b) => b.id === entry.brandId)
                : null;
            const unitPriceKobo = brand ? brand.priceKobo : catItem.priceKobo;
            return [
              {
                productId: entry.productId,
                priceKobo: unitPriceKobo * quantity,
              },
            ];
          }
          const storeProd = storeProductsById.get(entry.productId);
          if (storeProd) {
            return [
              {
                productId: entry.productId,
                priceKobo: storeProd.priceKobo * quantity,
              },
            ];
          }
          return [];
        });

        const allocation = allocateRolloverAcrossBasket({
          items: pricedItems,
          rolledInKobo: careCredits.rolledInKobo,
          paidProductIds: new Set(lockedPaidProductIds),
        });
        rolloverCoveredProductIds = allocation.rolloverCoveredProductIds;
      }
    }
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
    lastPeriodStartDate: profile.lastPeriodStartDate,
    cycleLengthDays: profile.cycleLengthDays,
    restockIntervalCycles,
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
    rolloverCoveredProductIds,
    careCredits,
  };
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

export async function saveCycleDetails(
  userId: string,
  rawInput: unknown,
  deps: ProfileServiceDeps = {},
): Promise<{ schedule: CycleSchedule }> {
  const parsed = cycleInputSchema.parse(rawInput);
  const store = deps.store ?? createMongoProfileStore();
  const now = (deps.now ?? (() => new Date()))();

  const [updatedProfile, wishlist] = await Promise.all([
    store.upsertProfile(
      userId,
      {
        lastPeriodStartDate: parsed.lastPeriodStartDate,
        cycleLengthDays: parsed.cycleLengthDays,
        restockIntervalCycles: normalizeRestockInterval(
          parsed.restockIntervalCycles,
        ),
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
    throw new Error("Could not calculate cycle schedule.");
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
  const openCity = await findOpenCity(cityName, deps.cityDeps);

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

export async function saveWishlistSelection(
  userId: string,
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
      `You can pick at most ${settings.itemsPerList} items on your list.`,
    );
  }

  // Enforce strict paid-item locking for the current cycle.
  // Items covered by rollover are NOT in gift_items as "gifted" and stay editable/unlocked.
  const [lockedPaidIds, existingWishlist] = await Promise.all([
    resolveLockedPaidProductIds(userId, deps),
    store.findWishlist(userId),
  ]);
  const existingQtyById = new Map(
    (existingWishlist?.items ?? []).map((item) => [
      item.productId,
      normalizeItemQuantity(item.quantity),
    ]),
  );
  const missingOrMutatedLockedId = lockedPaidIds.find((lockedId) => {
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

  const cityCatalogue = await listCatalogueForCity(
    profile.citySlug,
    deps.catalogueDeps,
  );
  const allowedById = new Map(cityCatalogue.map((item) => [item.id, item]));
  const storeCandidateIds = normalizedSelections
    .map((sel) => sel.productId)
    .filter((id) => !allowedById.has(id));
  const approvedStoreProducts = await resolveStoreProductsByIds(
    storeCandidateIds,
    deps,
  );

  const selectedItems: CityCatalogueItem[] = [];
  const toPersist: SelectedWishlistItem[] = [];

  for (const sel of normalizedSelections) {
    const item = allowedById.get(sel.productId);
    if (item) {
      if (item.brands.length > 0) {
        if (!sel.brandId) {
          throw new ProfileDomainError(
            400,
            "BRAND_REQUIRED",
            `Choose a brand for "${item.name}" or remove it from your basket.`,
          );
        }
        const matchedBrand = item.brands.find((b) => b.id === sel.brandId);
        if (!matchedBrand) {
          throw new ProfileDomainError(
            400,
            "BRAND_UNAVAILABLE_IN_CITY",
            `That brand for "${item.name}" is not available in your city.`,
          );
        }
        selectedItems.push({
          ...item,
          name: formatProductWithBrand(item.name, matchedBrand.name),
          priceKobo: matchedBrand.priceKobo * sel.quantity,
        });
        toPersist.push({
          productId: item.id,
          quantity: sel.quantity,
          brandId: matchedBrand.id,
          brandName: matchedBrand.name,
          storeId: null,
          storeName: null,
        });
      } else {
        selectedItems.push({
          ...item,
          priceKobo: item.priceKobo * sel.quantity,
        });
        toPersist.push({
          productId: item.id,
          quantity: sel.quantity,
          brandId: null,
          brandName: null,
          storeId: null,
          storeName: null,
        });
      }
      continue;
    }

    const storeProduct = approvedStoreProducts.get(sel.productId);
    if (storeProduct) {
      const catItem = storeProductToCityCatalogueItem(storeProduct);
      selectedItems.push({
        ...catItem,
        priceKobo: catItem.priceKobo * sel.quantity,
      });
      toPersist.push({
        productId: storeProduct.id,
        quantity: sel.quantity,
        brandId: null,
        brandName: storeProduct.brandName,
        storeId: storeProduct.storeId,
        storeName: storeProduct.storeName,
      });
      continue;
    }

    throw new ProfileDomainError(
      400,
      "ITEM_UNAVAILABLE_IN_CITY",
      "One or more selected items are not available in your area.",
    );
  }

  const now = (deps.now ?? (() => new Date()))();
  await store.saveWishlist(userId, toPersist, now);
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
