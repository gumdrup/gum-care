import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CatalogueProductDocument,
} from "@/lib/db/collections";
import { slugifyCityName } from "@/lib/location/cities";

export interface SerializedCatalogueProduct {
  id: string;
  slug: string;
  name: string;
  description: string;
  photoUrl: string;
  active: boolean;
  cityPricesKobo: Record<string, number>;
}

export interface CityCatalogueItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  photoUrl: string;
  priceKobo: number;
}

export const catalogueProductInputSchema = z.object({
  id: z.string().trim().optional(),
  name: z
    .string()
    .trim()
    .min(2, "Product name must be at least 2 characters.")
    .max(80, "Product name is too long."),
  description: z
    .string()
    .trim()
    .max(240, "Description cannot exceed 240 characters.")
    .default(""),
  photoUrl: z
    .string()
    .trim()
    .refine(
      (val) =>
        val === "" ||
        val.startsWith("/") ||
        val.startsWith("https://") ||
        val.startsWith("http://"),
      "Photo URL must be a valid URL or relative path.",
    )
    .default(""),
  active: z.boolean().default(true),
  cityPricesKobo: z
    .record(
      z.string().min(1),
      z
        .number({ invalid_type_error: "Price must be a number." })
        .int("Price must be an integer kobo value.")
        .min(100, "City price must be at least ₦1 (100 kobo).")
        .max(100_000_000, "City price exceeds maximum."),
    )
    .refine(
      (record) => Object.keys(record).length > 0,
      "Set a price for at least one city.",
    ),
});

export type CatalogueProductInput = z.infer<typeof catalogueProductInputSchema>;

/** 4 starter items from PRD R4, seeded once when the catalogue is empty. */
export const STARTER_CATALOGUE_SEED: Array<
  Omit<CatalogueProductDocument, "_id" | "createdAt" | "updatedAt">
> = [
  {
    slug: "dark-chocolate",
    name: "Dark chocolate",
    description: "Rich, comforting 70% dark chocolate bar.",
    photoUrl: "/images/hero-morning-care.webp",
    active: true,
    cityPricesKobo: {
      abuja: 320_000, // ₦3,200
      lagos: 320_000,
      "port-harcourt": 320_000,
    },
  },
  {
    slug: "heat-patches",
    name: "Heat patches",
    description: "Soothing long-lasting warmth patches for cramp relief.",
    photoUrl: "/images/hero-morning-care.webp",
    active: true,
    cityPricesKobo: {
      abuja: 450_000, // ₦4,500
      lagos: 450_000,
      "port-harcourt": 450_000,
    },
  },
  {
    slug: "ginger-lemon-tea",
    name: "Ginger and lemon tea",
    description: "Calming herbal ginger and lemon infusion.",
    photoUrl: "/images/hero-morning-care.webp",
    active: true,
    cityPricesKobo: {
      abuja: 350_000, // ₦3,500
      lagos: 350_000,
      "port-harcourt": 350_000,
    },
  },
  {
    slug: "cotton-pads",
    name: "Cotton pads",
    description: "Soft, breathable everyday period care pads.",
    photoUrl: "/images/hero-morning-care.webp",
    active: true,
    cityPricesKobo: {
      abuja: 280_000, // ₦2,800
      lagos: 280_000,
      "port-harcourt": 280_000,
    },
  },
];

export function slugifyProductName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function serializeProduct(
  doc: CatalogueProductDocument,
): SerializedCatalogueProduct {
  return {
    id: doc._id ? doc._id.toHexString() : doc.slug,
    slug: doc.slug,
    name: doc.name,
    description: doc.description,
    photoUrl: doc.photoUrl,
    active: doc.active,
    cityPricesKobo: { ...doc.cityPricesKobo },
  };
}

export interface CatalogueStore {
  listAll(): Promise<CatalogueProductDocument[]>;
  listSuppliedProductIdsForCity?(citySlug: string): Promise<Set<string>>;
  seedIfEmpty(
    items: Array<Omit<CatalogueProductDocument, "_id" | "createdAt" | "updatedAt">>,
    now: Date,
  ): Promise<void>;
  upsert(input: {
    id?: string;
    slug: string;
    name: string;
    description: string;
    photoUrl: string;
    active: boolean;
    cityPricesKobo: Record<string, number>;
    now: Date;
  }): Promise<CatalogueProductDocument>;
}

function createMongoCatalogueStore(): CatalogueStore {
  return {
    async listAll() {
      const db = await getDb();
      const { catalogueProducts } = getCollections(db);
      return catalogueProducts.find({}).sort({ name: 1 }).toArray();
    },

    async listSuppliedProductIdsForCity(citySlug) {
      const db = await getDb();
      const { vendors } = getCollections(db);
      const cityVendors = await vendors
        .find({ citySlug, active: true })
        .project<{ itemPricesKobo?: Record<string, number> }>({
          itemPricesKobo: 1,
        })
        .toArray();
      const supplied = new Set<string>();
      for (const vendor of cityVendors) {
        for (const [productId, priceKobo] of Object.entries(
          vendor.itemPricesKobo ?? {},
        )) {
          if (typeof priceKobo === "number" && Number.isInteger(priceKobo) && priceKobo > 0) {
            supplied.add(productId);
          }
        }
      }
      return supplied;
    },

    async seedIfEmpty(items, now) {
      const db = await getDb();
      const { catalogueProducts } = getCollections(db);
      const count = await catalogueProducts.countDocuments();
      if (count > 0) return;

      for (const item of items) {
        await catalogueProducts.updateOne(
          { slug: item.slug },
          {
            $setOnInsert: {
              ...item,
              createdAt: now,
              updatedAt: now,
            },
          },
          { upsert: true },
        );
      }
    },

    async upsert(input) {
      const db = await getDb();
      const { catalogueProducts } = getCollections(db);

      if (input.id && ObjectId.isValid(input.id)) {
        const updated = await catalogueProducts.findOneAndUpdate(
          { _id: new ObjectId(input.id) },
          {
            $set: {
              name: input.name,
              description: input.description,
              photoUrl: input.photoUrl,
              active: input.active,
              cityPricesKobo: input.cityPricesKobo,
              updatedAt: input.now,
            },
          },
          { returnDocument: "after" },
        );
        if (updated) {
          return updated;
        }
      }

      const upserted = await catalogueProducts.findOneAndUpdate(
        { slug: input.slug },
        {
          $set: {
            name: input.name,
            description: input.description,
            photoUrl: input.photoUrl,
            active: input.active,
            cityPricesKobo: input.cityPricesKobo,
            updatedAt: input.now,
          },
          $setOnInsert: {
            slug: input.slug,
            createdAt: input.now,
          },
        },
        { upsert: true, returnDocument: "after" },
      );

      if (!upserted) {
        throw new Error("Failed to save catalogue product.");
      }

      return upserted;
    },
  };
}

export interface CatalogueServiceDeps {
  store?: CatalogueStore;
  now?: () => Date;
}

export async function listCatalogueProducts(
  deps: CatalogueServiceDeps = {},
): Promise<SerializedCatalogueProduct[]> {
  const store = deps.store ?? createMongoCatalogueStore();
  const now = (deps.now ?? (() => new Date()))();
  await store.seedIfEmpty(STARTER_CATALOGUE_SEED, now);
  const docs = await store.listAll();
  return docs.map(serializeProduct);
}

/**
 * Returns only active catalogue products enabled with a valid price for her city
 * AND supplied by at least one active vendor in that city (PRD Catalogue ownership).
 */
export async function listCatalogueForCity(
  cityNameOrSlug: string,
  deps: CatalogueServiceDeps = {},
): Promise<CityCatalogueItem[]> {
  const citySlug = slugifyCityName(cityNameOrSlug);
  if (!citySlug) return [];

  const store = deps.store ?? createMongoCatalogueStore();
  const [all, suppliedIds] = await Promise.all([
    listCatalogueProducts({ ...deps, store }),
    store.listSuppliedProductIdsForCity
      ? store.listSuppliedProductIdsForCity(citySlug)
      : Promise.resolve(null),
  ]);

  const items: CityCatalogueItem[] = [];

  for (const product of all) {
    if (!product.active) continue;
    if (suppliedIds !== null && !suppliedIds.has(product.id)) continue;
    const priceKobo = product.cityPricesKobo[citySlug];
    if (typeof priceKobo === "number" && Number.isInteger(priceKobo) && priceKobo > 0) {
      items.push({
        id: product.id,
        slug: product.slug,
        name: product.name,
        description: product.description,
        photoUrl: product.photoUrl,
        priceKobo,
      });
    }
  }

  return items;
}

export async function saveCatalogueProduct(
  rawInput: unknown,
  deps: CatalogueServiceDeps = {},
): Promise<SerializedCatalogueProduct> {
  const parsed = catalogueProductInputSchema.parse(rawInput);
  const normalizedCityPrices: Record<string, number> = {};
  for (const [cityKey, price] of Object.entries(parsed.cityPricesKobo)) {
    const slug = slugifyCityName(cityKey);
    if (slug) {
      normalizedCityPrices[slug] = price;
    }
  }

  const slug = slugifyProductName(parsed.name);
  if (!slug) {
    throw new Error("Product name must contain letters or numbers.");
  }

  const store = deps.store ?? createMongoCatalogueStore();
  const now = (deps.now ?? (() => new Date()))();

  const saved = await store.upsert({
    id: parsed.id,
    slug,
    name: parsed.name,
    description: parsed.description,
    photoUrl: parsed.photoUrl,
    active: parsed.active,
    cityPricesKobo: normalizedCityPrices,
    now,
  });

  return serializeProduct(saved);
}
