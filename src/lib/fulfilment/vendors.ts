import { ObjectId, type Filter } from "mongodb";
import { z } from "zod";
import type { AuthenticatedActor } from "@/lib/auth/guard";
import {
  encryptBankDetails,
  vendorBankDetailsSchema,
} from "@/lib/crypto/field-encryption";
import { getDb } from "@/lib/db/client";
import { getCollections, type VendorDocument } from "@/lib/db/collections";
import { listOpenCities, slugifyCityName, type CityServiceDeps } from "@/lib/location/cities";
import { buildAdminVendorFilter, canActorAccessCity } from "./authz";

export class FulfilmentError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "FulfilmentError";
    this.status = status;
    this.code = code;
  }
}

export const saveVendorInputSchema = z.object({
  id: z.string().trim().optional(),
  city: z.string().trim().min(2, "Select a city.").max(60),
  name: z.string().trim().min(2, "Enter the vendor name.").max(100),
  address: z.string().trim().min(4, "Enter the vendor address.").max(240),
  phone: z.string().trim().min(7, "Enter a valid phone number.").max(30),
  bankDetails: vendorBankDetailsSchema.optional(),
  itemPricesKobo: z
    .record(
      z.string().min(1),
      z
        .number({ invalid_type_error: "Price must be a number." })
        .int("Vendor item price must be integer kobo.")
        .min(100, "Price must be at least ₦1 (100 kobo).")
        .max(100_000_000),
    )
    .default({}),
  active: z.boolean().default(true),
});

export type SaveVendorInput = z.infer<typeof saveVendorInputSchema>;

/**
 * Non-root safe vendor DTO.
 * Bank details are write-only for admins: only bankName and bankLast4 are ever returned.
 */
export interface VendorSummaryDto {
  id: string;
  ownerAdminEmail: string;
  city: string;
  citySlug: string;
  name: string;
  address: string;
  phone: string;
  bankName: string;
  bankLast4: string;
  itemPricesKobo: Record<string, number>;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export function serializeVendorSummary(doc: VendorDocument): VendorSummaryDto {
  return {
    id: doc._id ? doc._id.toHexString() : "",
    ownerAdminEmail: doc.ownerAdminEmail,
    city: doc.city,
    citySlug: doc.citySlug,
    name: doc.name,
    address: doc.address,
    phone: doc.phone,
    bankName: doc.bankName,
    bankLast4: doc.bankLast4,
    itemPricesKobo: { ...doc.itemPricesKobo },
    active: doc.active,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export interface VendorStore {
  list(filter: Filter<VendorDocument>): Promise<VendorDocument[]>;
  findById(id: string): Promise<VendorDocument | null>;
  insert(doc: VendorDocument): Promise<VendorDocument>;
  update(
    id: string,
    patch: Partial<
      Pick<
        VendorDocument,
        | "city"
        | "citySlug"
        | "name"
        | "address"
        | "phone"
        | "bankDetailsEncrypted"
        | "bankName"
        | "bankLast4"
        | "itemPricesKobo"
        | "active"
        | "updatedAt"
      >
    >,
  ): Promise<VendorDocument | null>;
}

export function createMongoVendorStore(): VendorStore {
  return {
    async list(filter) {
      const db = await getDb();
      const { vendors } = getCollections(db);
      return vendors.find(filter).sort({ name: 1 }).toArray();
    },

    async findById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { vendors } = getCollections(db);
      return vendors.findOne({ _id: new ObjectId(id) });
    },

    async insert(doc) {
      const db = await getDb();
      const { vendors } = getCollections(db);
      const { insertedId } = await vendors.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async update(id, patch) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { vendors } = getCollections(db);
      return vendors.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: patch },
        { returnDocument: "after" },
      );
    },
  };
}

export interface VendorServiceDeps {
  store?: VendorStore;
  cityDeps?: CityServiceDeps;
  encryptionKey?: string;
  now?: () => Date;
}

export async function listVendorsForActor(
  actor: AuthenticatedActor,
  deps: VendorServiceDeps = {},
): Promise<VendorSummaryDto[]> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }
  const store = deps.store ?? createMongoVendorStore();
  const docs = await store.list(buildAdminVendorFilter(actor));
  return docs.map(serializeVendorSummary);
}

export async function saveVendorForActor(
  actor: AuthenticatedActor,
  rawInput: unknown,
  deps: VendorServiceDeps = {},
): Promise<VendorSummaryDto> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }

  const parsed = saveVendorInputSchema.parse(rawInput);
  const citySlug = slugifyCityName(parsed.city);
  if (!citySlug) {
    throw new FulfilmentError(400, "INVALID_CITY", "Select a valid city.");
  }

  if (!canActorAccessCity(actor, citySlug)) {
    throw new FulfilmentError(
      403,
      "LOCATION_FORBIDDEN",
      "You can only add vendors in your assigned cities.",
    );
  }

  const openCities = await listOpenCities(deps.cityDeps);
  const matchedCity = openCities.find((c) => c.slug === citySlug);
  const canonicalCityName = matchedCity?.name ?? parsed.city;

  const store = deps.store ?? createMongoVendorStore();
  const now = (deps.now ?? (() => new Date()))();
  const ownerEmail = actor.email.trim().toLowerCase();

  if (parsed.id) {
    const existing = await store.findById(parsed.id);
    if (!existing) {
      throw new FulfilmentError(404, "VENDOR_NOT_FOUND", "Vendor not found.");
    }
    if (
      actor.role === "location_admin" &&
      existing.ownerAdminEmail.toLowerCase() !== ownerEmail
    ) {
      throw new FulfilmentError(
        403,
        "FORBIDDEN",
        "You can only edit your own vendors.",
      );
    }

    const patch: Parameters<VendorStore["update"]>[1] = {
      city: canonicalCityName,
      citySlug,
      name: parsed.name,
      address: parsed.address,
      phone: parsed.phone,
      itemPricesKobo: parsed.itemPricesKobo,
      active: parsed.active,
      updatedAt: now,
    };

    if (parsed.bankDetails) {
      const encrypted = encryptBankDetails(parsed.bankDetails, deps.encryptionKey);
      patch.bankDetailsEncrypted = encrypted.ciphertext;
      patch.bankName = encrypted.bankName;
      patch.bankLast4 = encrypted.last4;
    }

    const updated = await store.update(parsed.id, patch);
    if (!updated) {
      throw new FulfilmentError(404, "VENDOR_NOT_FOUND", "Vendor not found.");
    }
    return serializeVendorSummary(updated);
  }

  if (!parsed.bankDetails) {
    throw new FulfilmentError(
      400,
      "BANK_DETAILS_REQUIRED",
      "Enter the vendor's bank details when adding a new vendor.",
    );
  }

  const encrypted = encryptBankDetails(parsed.bankDetails, deps.encryptionKey);
  const inserted = await store.insert({
    ownerAdminEmail: ownerEmail,
    city: canonicalCityName,
    citySlug,
    name: parsed.name,
    address: parsed.address,
    phone: parsed.phone,
    bankDetailsEncrypted: encrypted.ciphertext,
    bankName: encrypted.bankName,
    bankLast4: encrypted.last4,
    itemPricesKobo: parsed.itemPricesKobo,
    active: parsed.active,
    createdAt: now,
    updatedAt: now,
  });

  return serializeVendorSummary(inserted);
}
