import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CatalogueProductDocument,
  type ProductBrandOption,
} from "@/lib/db/collections";
import { slugifyCityName } from "@/lib/location/cities";
import { makeBrandSupplyKey, slugifyBrandName } from "./brands";

export interface SerializedProductBrand {
  id: string;
  name: string;
  active: boolean;
  cityPricesKobo: Record<string, number>;
}

export interface SerializedCatalogueProduct {
  id: string;
  slug: string;
  name: string;
  description: string;
  photoUrl: string;
  active: boolean;
  cityPricesKobo: Record<string, number>;
  brands: SerializedProductBrand[];
}

export interface CityBrandOption {
  id: string;
  name: string;
  priceKobo: number;
}

export interface CityCatalogueItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  photoUrl: string;
  priceKobo: number;
  brands: CityBrandOption[];
}

const koboPriceSchema = z
  .number({ invalid_type_error: "Price must be a number." })
  .int("Price must be an integer kobo value.")
  .min(100, "City price must be at least ₦1 (100 kobo).")
  .max(100_000_000, "City price exceeds maximum.");

const productBrandInputSchema = z.object({
  id: z.string().trim().optional(),
  name: z
    .string()
    .trim()
    .min(2, "Brand name must be at least 2 characters.")
    .max(60, "Brand name is too long."),
  active: z.boolean().default(true),
  cityPricesKobo: z
    .record(z.string().min(1), koboPriceSchema)
    .refine(
      (record) => Object.keys(record).length > 0,
      "Set a price for at least one city on each brand.",
    ),
});

export const catalogueProductInputSchema = z
  .object({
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
    cityPricesKobo: z.record(z.string().min(1), koboPriceSchema).default({}),
    brands: z.array(productBrandInputSchema).max(20).default([]),
  })
  .superRefine((val, ctx) => {
    if (
      val.brands.length === 0 &&
      Object.keys(val.cityPricesKobo).length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cityPricesKobo"],
        message: "Set a price for at least one city.",
      });
    }
  });

export type CatalogueProductInput = z.infer<typeof catalogueProductInputSchema>;

/** 4 starter items from PRD R4, seeded once when the catalogue is empty. */
export const STARTER_CATALOGUE_SEED: Array<
  Omit<CatalogueProductDocument, "_id" | "createdAt" | "updatedAt">
> = [];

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
    brands: (doc.brands ?? []).map((b) => ({
      id: b.id,
      name: b.name,
      active: b.active,
      cityPricesKobo: { ...b.cityPricesKobo },
    })),
  };
}

export interface CatalogueStore {
  listAll(): Promise<CatalogueProductDocument[]>;
  listSuppliedProductIdsForCity?(citySlug: string): Promise<Set<string>>;
  seedIfEmpty(
    items: Array<
      Omit<CatalogueProductDocument, "_id" | "createdAt" | "updatedAt">
    >,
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
    brands?: ProductBrandOption[];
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
          if (
            typeof priceKobo === "number" &&
            Number.isInteger(priceKobo) &&
            priceKobo > 0
          ) {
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
              brands: input.brands ?? [],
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
            brands: input.brands ?? [],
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

    if (product.brands.length > 0) {
      const availableBrands: CityBrandOption[] = [];
      for (const brand of product.brands) {
        if (!brand.active) continue;
        const brandPrice = brand.cityPricesKobo[citySlug];
        if (
          typeof brandPrice !== "number" ||
          !Number.isInteger(brandPrice) ||
          brandPrice <= 0
        ) {
          continue;
        }
        const supplyKey = makeBrandSupplyKey(product.id, brand.id);
        if (
          suppliedIds !== null &&
          !suppliedIds.has(supplyKey) &&
          !suppliedIds.has(product.id)
        ) {
          continue;
        }
        availableBrands.push({
          id: brand.id,
          name: brand.name,
          priceKobo: brandPrice,
        });
      }

      if (availableBrands.length > 0) {
        items.push({
          id: product.id,
          slug: product.slug,
          name: product.name,
          description: product.description,
          photoUrl: product.photoUrl,
          priceKobo: Math.min(...availableBrands.map((b) => b.priceKobo)),
          brands: availableBrands,
        });
      }
      continue;
    }

    if (suppliedIds !== null && !suppliedIds.has(product.id)) continue;
    const priceKobo = product.cityPricesKobo[citySlug];
    if (
      typeof priceKobo === "number" &&
      Number.isInteger(priceKobo) &&
      priceKobo > 0
    ) {
      items.push({
        id: product.id,
        slug: product.slug,
        name: product.name,
        description: product.description,
        photoUrl: product.photoUrl,
        priceKobo,
        brands: [],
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

  const seenBrandIds = new Set<string>();
  const normalizedBrands: ProductBrandOption[] = [];
  for (const rawBrand of parsed.brands) {
    const brandId = slugifyBrandName(rawBrand.id || rawBrand.name);
    if (!brandId) {
      throw new Error("Brand name must contain letters or numbers.");
    }
    if (seenBrandIds.has(brandId)) {
      throw new Error(`Duplicate brand "${rawBrand.name}" on this product.`);
    }
    seenBrandIds.add(brandId);

    const brandCityPrices: Record<string, number> = {};
    for (const [cityKey, price] of Object.entries(rawBrand.cityPricesKobo)) {
      const citySlug = slugifyCityName(cityKey);
      if (citySlug) {
        brandCityPrices[citySlug] = price;
      }
    }
    normalizedBrands.push({
      id: brandId,
      name: rawBrand.name,
      active: rawBrand.active,
      cityPricesKobo: brandCityPrices,
    });
  }

  if (normalizedBrands.length > 0) {
    const minByCity: Record<string, number> = {};
    for (const brand of normalizedBrands) {
      if (!brand.active) continue;
      for (const [citySlug, kobo] of Object.entries(brand.cityPricesKobo)) {
        if (minByCity[citySlug] === undefined || kobo < minByCity[citySlug]) {
          minByCity[citySlug] = kobo;
        }
      }
    }
    for (const [citySlug, kobo] of Object.entries(minByCity)) {
      normalizedCityPrices[citySlug] = kobo;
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
    brands: normalizedBrands,
    now,
  });

  return serializeProduct(saved);
}
