import { ObjectId } from "mongodb";
import { z } from "zod";
import { encryptBankDetails } from "@/lib/crypto/field-encryption";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type PartnerStoreDocument,
  type StoreRequestDocument,
  type StoreRequestStatus,
} from "@/lib/db/collections";
import {
  haversineDistanceKm,
  slugifyLocationCity,
} from "@/lib/location/places";
import {
  deliveryAllowanceTiersSchema,
  type DeliveryAllowanceTier,
} from "@/lib/settings/schema";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";

export class StoreServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "StoreServiceError";
    this.status = status;
    this.code = code;
  }
}

export interface PartnerStoreAdminDto {
  id: string;
  slug: string;
  placeId: string | null;
  name: string;
  branchName: string;
  displayName: string;
  city: string;
  citySlug: string;
  area: string;
  countryCode: string;
  formattedAddress: string;
  lat: number;
  lng: number;
  phone: string;
  whatsappPhone: string;
  managerEmail: string;
  staffEmails: string[];
  bankName: string;
  bankLast4: string;
  maxProductSlotsOverride: number | null;
  effectiveSlotLimit: number;
  offersDelivery: boolean;
  maxDeliveryRadiusKm: number | null;
  effectiveDeliveryRadiusKm: number;
  deliveryTiersOverride: DeliveryAllowanceTier[] | null;
  active: boolean;
}

export interface NearbyPartnerStoreDto {
  id: string;
  slug: string;
  name: string;
  branchName: string;
  displayName: string;
  city: string;
  citySlug: string;
  area: string;
  formattedAddress: string;
  lat: number;
  lng: number;
  distanceKm: number;
  offersDelivery?: boolean;
  effectiveDeliveryRadiusKm?: number;
}

export interface GroupedStoreRequestDto {
  placeId: string | null;
  storeName: string;
  storeNameNormalized: string;
  formattedAddress: string;
  area: string;
  areaNormalized: string;
  city: string;
  lat: number | null;
  lng: number | null;
  count: number;
  latestAt: string;
}

export const savePartnerStoreSchema = z.object({
  id: z.string().trim().optional(),
  placeId: z.string().trim().max(200).nullable().optional(),
  name: z
    .string()
    .trim()
    .min(2, "Store name must be at least 2 characters.")
    .max(80, "Store name is too long."),
  branchName: z
    .string()
    .trim()
    .max(80, "Branch name is too long.")
    .default(""),
  city: z.string().trim().min(2, "City is required.").max(60),
  area: z.string().trim().min(2, "Area / neighbourhood is required.").max(80),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,3}$/, "Invalid country code.")
    .default("NG"),
  formattedAddress: z
    .string()
    .trim()
    .min(4, "Select a location using autocomplete.")
    .max(240),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  phone: z.string().trim().min(7, "Enter a valid store phone number.").max(25),
  whatsappPhone: z
    .string()
    .trim()
    .min(7, "Enter a valid WhatsApp phone number for alerts.")
    .max(25),
  managerEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid manager email.")
    .max(254),
  staffEmails: z
    .array(z.string().trim().toLowerCase().email("Invalid staff email."))
    .max(50)
    .default([]),
  bankDetails: z
    .object({
      bankName: z.string().trim().min(2, "Bank name is required.").max(80),
      accountNumber: z
        .string()
        .trim()
        .regex(/^\d{6,20}$/, "Enter a valid bank account number (digits only)."),
      accountName: z
        .string()
        .trim()
        .min(2, "Account name is required.")
        .max(100),
    })
    .optional(),
  maxProductSlotsOverride: z
    .number()
    .int("Product slot override must be a whole number.")
    .min(1, "Slot override must be at least 1.")
    .max(200, "Slot override cannot exceed 200.")
    .nullable()
    .optional(),
  offersDelivery: z.boolean().default(true),
  maxDeliveryRadiusKm: z
    .number()
    .finite("Delivery radius must be a number.")
    .min(1, "Delivery radius must be at least 1 km.")
    .max(50, "Delivery radius cannot exceed 50 km.")
    .nullable()
    .optional(),
  deliveryTiersOverride: deliveryAllowanceTiersSchema.nullable().optional(),
  active: z.boolean().default(true),
});

export const submitStoreRequestSchema = z.object({
  placeId: z
    .string()
    .trim()
    .min(2, "Select a store from the search suggestions.")
    .max(200),
  storeName: z
    .string()
    .trim()
    .min(2, "Enter the store or pharmacy name.")
    .max(120),
  formattedAddress: z.string().trim().max(240).default(""),
  area: z
    .string()
    .trim()
    .min(2, "Enter the neighbourhood or area.")
    .max(100),
  city: z.string().trim().max(80).default(""),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lng: z.number().finite().min(-180).max(180).nullable().optional(),
});

export interface ResolveStoreRequestTarget {
  placeId?: string | null;
  storeNameNormalized?: string;
  areaNormalized?: string;
}

export interface PartnerStoreRepository {
  listAll(): Promise<PartnerStoreDocument[]>;
  findById(id: string): Promise<PartnerStoreDocument | null>;
  findByStaffEmail(emailNormalized: string): Promise<PartnerStoreDocument[]>;
  insert(doc: PartnerStoreDocument): Promise<PartnerStoreDocument>;
  update(
    id: string,
    patch: Partial<PartnerStoreDocument>,
  ): Promise<PartnerStoreDocument | null>;
  insertStoreRequest(doc: StoreRequestDocument): Promise<void>;
  listStoreRequests(status?: StoreRequestStatus): Promise<StoreRequestDocument[]>;
  resolveStoreRequestGroup(
    target: ResolveStoreRequestTarget,
    status: Exclude<StoreRequestStatus, "open">,
    now: Date,
  ): Promise<number>;
}

export interface PartnerStoreServiceDeps {
  store?: PartnerStoreRepository;
  settingsDeps?: SettingsServiceDeps;
  encryptionKey?: string;
  now?: () => Date;
}

export function formatStoreDisplayName(
  name: string,
  branchName?: string | null,
): string {
  const cleanName = name.trim();
  const cleanBranch = branchName?.trim() ?? "";
  if (!cleanBranch) return cleanName;
  if (cleanName.toLowerCase().includes(cleanBranch.toLowerCase())) {
    return cleanName;
  }
  return `${cleanName} (${cleanBranch})`;
}

function slugifyStore(name: string, branchName: string): string {
  const base = `${name} ${branchName}`
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "partner-store";
}

function serializeStoreAdmin(
  doc: PartnerStoreDocument,
  defaultSlots: number,
  defaultDeliveryRadiusKm: number,
): PartnerStoreAdminDto {
  const [lng, lat] = doc.location.coordinates;
  const offersDelivery = doc.offersDelivery !== false;
  const maxDeliveryRadiusKm =
    typeof doc.maxDeliveryRadiusKm === "number" &&
    Number.isFinite(doc.maxDeliveryRadiusKm) &&
    doc.maxDeliveryRadiusKm > 0
      ? doc.maxDeliveryRadiusKm
      : null;
  const deliveryTiersOverride =
    Array.isArray(doc.deliveryTiersOverride) &&
    doc.deliveryTiersOverride.length > 0
      ? doc.deliveryTiersOverride
      : null;
  return {
    id: doc._id ? doc._id.toHexString() : doc.slug,
    slug: doc.slug,
    placeId: doc.placeId ?? null,
    name: doc.name,
    branchName: doc.branchName,
    displayName: formatStoreDisplayName(doc.name, doc.branchName),
    city: doc.city,
    citySlug: doc.citySlug,
    area: doc.area,
    countryCode: doc.countryCode,
    formattedAddress: doc.formattedAddress,
    lat,
    lng,
    phone: doc.phone,
    whatsappPhone: doc.whatsappPhone,
    managerEmail: doc.managerEmail,
    staffEmails: doc.staffEmails,
    bankName: doc.bankName,
    bankLast4: doc.bankLast4,
    maxProductSlotsOverride: doc.maxProductSlotsOverride ?? null,
    effectiveSlotLimit: doc.maxProductSlotsOverride ?? defaultSlots,
    offersDelivery,
    maxDeliveryRadiusKm,
    effectiveDeliveryRadiusKm: maxDeliveryRadiusKm ?? defaultDeliveryRadiusKm,
    deliveryTiersOverride,
    active: doc.active,
  };
}

export function createMongoPartnerStoreRepository(): PartnerStoreRepository {
  return {
    async listAll() {
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores.find({}).sort({ name: 1, branchName: 1 }).toArray();
    },

    async findById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores.findOne({ _id: new ObjectId(id) });
    },

    async findByStaffEmail(emailNormalized) {
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores
        .find({
          active: true,
          $or: [
            { staffEmails: emailNormalized },
            { managerEmail: emailNormalized },
          ],
        })
        .toArray();
    },

    async insert(doc) {
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      let candidateSlug = doc.slug;
      let suffix = 2;
      while (await partnerStores.findOne({ slug: candidateSlug })) {
        candidateSlug = `${doc.slug}-${suffix}`;
        suffix += 1;
      }
      const toInsert = { ...doc, slug: candidateSlug };
      const { insertedId } = await partnerStores.insertOne(toInsert);
      return { ...toInsert, _id: insertedId };
    },

    async update(id, patch) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      return partnerStores.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: patch },
        { returnDocument: "after" },
      );
    },

    async insertStoreRequest(doc) {
      const db = await getDb();
      const { storeRequests } = getCollections(db);
      await storeRequests.insertOne(doc);
    },

    async listStoreRequests(status) {
      const db = await getDb();
      const { storeRequests } = getCollections(db);
      return storeRequests
        .find(status ? { status } : {})
        .sort({ createdAt: -1 })
        .limit(500)
        .toArray();
    },

    async resolveStoreRequestGroup(target, status, now) {
      const db = await getDb();
      const { storeRequests } = getCollections(db);
      const filter = target.placeId
        ? { placeId: target.placeId, status: "open" as const }
        : {
            storeNameNormalized: target.storeNameNormalized ?? "",
            areaNormalized: target.areaNormalized ?? "",
            status: "open" as const,
          };
      const result = await storeRequests.updateMany(filter, {
        $set: { status, resolvedAt: now },
      });
      return result.modifiedCount;
    },
  };
}

export async function listPartnerStores(
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto[]> {
  const repo = deps.store ?? createMongoPartnerStoreRepository();
  const [docs, settings] = await Promise.all([
    repo.listAll(),
    getSettings(deps.settingsDeps),
  ]);
  return docs.map((doc) =>
    serializeStoreAdmin(
      doc,
      settings.defaultStoreProductSlots,
      settings.storeDiscoveryRadiusKm,
    ),
  );
}

export async function findPartnerStoreById(
  id: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreDocument | null> {
  const repo = deps.store ?? createMongoPartnerStoreRepository();
  return repo.findById(id);
}

export async function savePartnerStore(
  rawInput: unknown,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = savePartnerStoreSchema.parse(rawInput);
  const repo = deps.store ?? createMongoPartnerStoreRepository();
  const settings = await getSettings(deps.settingsDeps);
  const now = (deps.now ?? (() => new Date()))();

  const staffSet = new Set<string>(
    [parsed.managerEmail, ...parsed.staffEmails].map((e) =>
      e.trim().toLowerCase(),
    ),
  );
  const staffEmails = Array.from(staffSet);
  const citySlug = slugifyLocationCity(parsed.city);

  if (parsed.id) {
    const existing = await repo.findById(parsed.id);
    if (!existing) {
      throw new StoreServiceError(
        404,
        "STORE_NOT_FOUND",
        "Partner store was not found.",
      );
    }

    let bankPatch: Partial<PartnerStoreDocument> = {};
    if (parsed.bankDetails) {
      const encrypted = encryptBankDetails(
        parsed.bankDetails,
        deps.encryptionKey,
      );
      bankPatch = {
        bankDetailsEncrypted: encrypted.ciphertext,
        bankName: encrypted.bankName,
        bankLast4: encrypted.last4,
      };
    }

    const updated = await repo.update(parsed.id, {
      ...(parsed.placeId !== undefined ? { placeId: parsed.placeId } : {}),
      name: parsed.name,
      branchName: parsed.branchName,
      city: parsed.city,
      citySlug,
      area: parsed.area,
      countryCode: parsed.countryCode,
      formattedAddress: parsed.formattedAddress,
      location: { type: "Point", coordinates: [parsed.lng, parsed.lat] },
      phone: parsed.phone,
      whatsappPhone: parsed.whatsappPhone,
      managerEmail: parsed.managerEmail,
      staffEmails,
      maxProductSlotsOverride: parsed.maxProductSlotsOverride ?? null,
      offersDelivery: parsed.offersDelivery,
      maxDeliveryRadiusKm: parsed.maxDeliveryRadiusKm ?? null,
      deliveryTiersOverride:
        parsed.deliveryTiersOverride && parsed.deliveryTiersOverride.length > 0
          ? parsed.deliveryTiersOverride
          : null,
      active: parsed.active,
      ...bankPatch,
      updatedAt: now,
    });

    if (!updated) {
      throw new StoreServiceError(
        404,
        "STORE_NOT_FOUND",
        "Partner store was not found.",
      );
    }
    return serializeStoreAdmin(
      updated,
      settings.defaultStoreProductSlots,
      settings.storeDiscoveryRadiusKm,
    );
  }

  if (!parsed.bankDetails) {
    throw new StoreServiceError(
      400,
      "BANK_DETAILS_REQUIRED",
      "Bank account details are required when adding a new partner store.",
    );
  }

  const encrypted = encryptBankDetails(parsed.bankDetails, deps.encryptionKey);
  const created = await repo.insert({
    slug: slugifyStore(parsed.name, parsed.branchName),
    placeId: parsed.placeId ?? null,
    name: parsed.name,
    branchName: parsed.branchName,
    city: parsed.city,
    citySlug,
    area: parsed.area,
    countryCode: parsed.countryCode,
    formattedAddress: parsed.formattedAddress,
    location: { type: "Point", coordinates: [parsed.lng, parsed.lat] },
    phone: parsed.phone,
    whatsappPhone: parsed.whatsappPhone,
    managerEmail: parsed.managerEmail,
    staffEmails,
    bankDetailsEncrypted: encrypted.ciphertext,
    bankName: encrypted.bankName,
    bankLast4: encrypted.last4,
    maxProductSlotsOverride: parsed.maxProductSlotsOverride ?? null,
    offersDelivery: parsed.offersDelivery,
    maxDeliveryRadiusKm: parsed.maxDeliveryRadiusKm ?? null,
    deliveryTiersOverride:
      parsed.deliveryTiersOverride && parsed.deliveryTiersOverride.length > 0
        ? parsed.deliveryTiersOverride
        : null,
    active: parsed.active,
    createdAt: now,
    updatedAt: now,
  });

  if (parsed.placeId) {
    await repo.resolveStoreRequestGroup(
      { placeId: parsed.placeId },
      "onboarded",
      now,
    );
  }

  return serializeStoreAdmin(
    created,
    settings.defaultStoreProductSlots,
    settings.storeDiscoveryRadiusKm,
  );
}

export async function togglePartnerStoreActive(
  id: string,
  active: boolean,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto | null> {
  const repo = deps.store ?? createMongoPartnerStoreRepository();
  const settings = await getSettings(deps.settingsDeps);
  const now = (deps.now ?? (() => new Date()))();
  const updated = await repo.update(id, { active, updatedAt: now });
  return updated
    ? serializeStoreAdmin(
        updated,
        settings.defaultStoreProductSlots,
        settings.storeDiscoveryRadiusKm,
      )
    : null;
}

/**
 * Finds all active partner stores within the configurable discovery radius
 * (`settings.storeDiscoveryRadiusKm`, default 5 km), sorted closest-first.
 */
export async function findNearbyPartnerStores(
  params: { lat: number; lng: number; maxKm?: number },
  deps: PartnerStoreServiceDeps = {},
): Promise<{ radiusKm: number; stores: NearbyPartnerStoreDto[] }> {
  if (
    !Number.isFinite(params.lat) ||
    !Number.isFinite(params.lng) ||
    params.lat < -90 ||
    params.lat > 90 ||
    params.lng < -180 ||
    params.lng > 180
  ) {
    throw new StoreServiceError(
      400,
      "INVALID_COORDINATES",
      "Valid latitude and longitude coordinates are required.",
    );
  }

  const repo = deps.store ?? createMongoPartnerStoreRepository();
  const [allStores, settings] = await Promise.all([
    repo.listAll(),
    getSettings(deps.settingsDeps),
  ]);

  const radiusKm =
    typeof params.maxKm === "number" &&
    Number.isFinite(params.maxKm) &&
    params.maxKm > 0
      ? params.maxKm
      : settings.storeDiscoveryRadiusKm;

  const nearby: NearbyPartnerStoreDto[] = [];
  for (const store of allStores) {
    if (!store.active) continue;
    const [storeLng, storeLat] = store.location.coordinates;
    const distanceKm = haversineDistanceKm(
      params.lat,
      params.lng,
      storeLat,
      storeLng,
    );
    if (distanceKm <= radiusKm) {
      nearby.push({
        id: store._id ? store._id.toHexString() : store.slug,
        slug: store.slug,
        name: store.name,
        branchName: store.branchName,
        displayName: formatStoreDisplayName(store.name, store.branchName),
        city: store.city,
        citySlug: store.citySlug,
        area: store.area,
        formattedAddress: store.formattedAddress,
        lat: storeLat,
        lng: storeLng,
        distanceKm,
        offersDelivery: store.offersDelivery !== false,
        effectiveDeliveryRadiusKm:
          typeof store.maxDeliveryRadiusKm === "number" &&
          store.maxDeliveryRadiusKm > 0
            ? store.maxDeliveryRadiusKm
            : settings.storeDiscoveryRadiusKm,
      });
    }
  }

  nearby.sort(
    (a, b) => a.distanceKm - b.distanceKm || a.displayName.localeCompare(b.displayName),
  );

  return { radiusKm, stores: nearby };
}

export async function submitStoreRequest(
  rawInput: unknown,
  userId: string | null = null,
  deps: PartnerStoreServiceDeps = {},
): Promise<{ ok: true }> {
  const parsed = submitStoreRequestSchema.parse(rawInput);
  const repo = deps.store ?? createMongoPartnerStoreRepository();
  const now = (deps.now ?? (() => new Date()))();

  await repo.insertStoreRequest({
    placeId: parsed.placeId,
    storeName: parsed.storeName,
    storeNameNormalized: parsed.storeName.replace(/\s+/g, " ").toLowerCase(),
    formattedAddress: parsed.formattedAddress || null,
    area: parsed.area,
    areaNormalized: parsed.area.replace(/\s+/g, " ").toLowerCase(),
    city: parsed.city,
    lat: parsed.lat ?? null,
    lng: parsed.lng ?? null,
    userId,
    status: "open",
    createdAt: now,
    resolvedAt: null,
  });

  return { ok: true };
}

export async function listGroupedStoreRequests(
  deps: PartnerStoreServiceDeps = {},
): Promise<GroupedStoreRequestDto[]> {
  const repo = deps.store ?? createMongoPartnerStoreRepository();
  const openDocs = await repo.listStoreRequests("open");

  const groups = new Map<string, GroupedStoreRequestDto>();
  for (const doc of openDocs) {
    const key = doc.placeId
      ? `place:${doc.placeId}`
      : `legacy:${doc.storeNameNormalized}::${doc.areaNormalized}`;
    const existing = groups.get(key);
    const iso = doc.createdAt.toISOString();
    if (existing) {
      existing.count += 1;
      if (iso > existing.latestAt) existing.latestAt = iso;
    } else {
      groups.set(key, {
        placeId: doc.placeId ?? null,
        storeName: doc.storeName,
        storeNameNormalized: doc.storeNameNormalized,
        formattedAddress: doc.formattedAddress ?? "",
        area: doc.area,
        areaNormalized: doc.areaNormalized,
        city: doc.city,
        lat: doc.lat ?? null,
        lng: doc.lng ?? null,
        count: 1,
        latestAt: iso,
      });
    }
  }

  return Array.from(groups.values()).sort(
    (a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt),
  );
}

export async function resolveStoreRequest(
  target: ResolveStoreRequestTarget,
  status: "onboarded" | "dismissed",
  deps: PartnerStoreServiceDeps = {},
): Promise<number> {
  const repo = deps.store ?? createMongoPartnerStoreRepository();
  const now = (deps.now ?? (() => new Date()))();
  return repo.resolveStoreRequestGroup(
    {
      placeId: target.placeId?.trim() || null,
      storeNameNormalized: target.storeNameNormalized?.trim().toLowerCase(),
      areaNormalized: target.areaNormalized?.trim().toLowerCase(),
    },
    status,
    now,
  );
}
