import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type PackagingOptionDocument,
} from "@/lib/db/collections";

export const DEFAULT_PACKAGING_FEE_KOBO = 200_000; // ₦2,000

export interface PackagingOptionDto {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceKobo: number;
  imageUrl: string;
  active: boolean;
  sortOrder: number;
}

export type ActivePackagingOptionDto = Omit<PackagingOptionDto, "active">;

export const STARTER_PACKAGING_SEED: ReadonlyArray<
  Omit<PackagingOptionDocument, "_id" | "createdAt" | "updatedAt">
> = [
  {
    slug: "classic-care-box",
    name: "Classic Care Box",
    description:
      "A clean, beautifully presented matte blush gift box lined with soft tissue paper.",
    priceKobo: 200_000, // ₦2,000
    imageUrl: "/images/packaging/classic-care-box.webp",
    active: true,
    sortOrder: 1,
  },
  {
    slug: "premium-gift-box",
    name: "Premium Gift Box",
    description:
      "An elevated rigid keepsake box finished with layered tissue paper and a satin pink ribbon.",
    priceKobo: 350_000, // ₦3,500
    imageUrl: "/images/packaging/premium-gift-box.webp",
    active: true,
    sortOrder: 2,
  },
  {
    slug: "care-pouch",
    name: "Care Pouch",
    description:
      "A simple, reusable soft cotton-linen drawstring pouch for everyday care.",
    priceKobo: 150_000, // ₦1,500
    imageUrl: "/images/packaging/care-pouch.webp",
    active: true,
    sortOrder: 3,
  },
];

function isAllowedPackagingImageUrl(url: string): boolean {
  if (url.startsWith("/images/") || url.startsWith("/brand/")) {
    return !url.includes("..");
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const savePackagingOptionInputSchema = z.object({
  id: z.string().trim().optional(),
  name: z
    .string()
    .trim()
    .min(2, "Packaging name must be at least 2 characters.")
    .max(80, "Packaging name must be 80 characters or fewer."),
  description: z
    .string()
    .trim()
    .min(4, "Short description must be at least 4 characters.")
    .max(240, "Short description must be 240 characters or fewer."),
  priceKobo: z
    .number({ invalid_type_error: "Price must be a valid amount." })
    .int("Price must be a whole number.")
    .min(0, "Packaging price cannot be negative.")
    .max(50_000_000, "Packaging price is unusually high."),
  imageUrl: z
    .string()
    .trim()
    .min(1, "Please upload or select a packaging image.")
    .max(1000, "Image URL is too long.")
    .refine(
      isAllowedPackagingImageUrl,
      "Image must be a valid https:// URL or static asset path.",
    ),
  active: z.boolean().default(true),
  sortOrder: z
    .number()
    .int()
    .min(0)
    .max(9999)
    .optional(),
});

export type SavePackagingOptionInput = z.infer<
  typeof savePackagingOptionInputSchema
>;

export interface PackagingStore {
  listAll(): Promise<PackagingOptionDocument[]>;
  findById(id: string): Promise<PackagingOptionDocument | null>;
  seedIfEmpty(
    items: ReadonlyArray<
      Omit<PackagingOptionDocument, "_id" | "createdAt" | "updatedAt">
    >,
    now: Date,
  ): Promise<void>;
  upsert(input: {
    id?: string;
    slug: string;
    name: string;
    description: string;
    priceKobo: number;
    imageUrl: string;
    active: boolean;
    sortOrder: number;
    now: Date;
  }): Promise<PackagingOptionDocument>;
  setActive(
    id: string,
    active: boolean,
    now: Date,
  ): Promise<PackagingOptionDocument | null>;
}

export interface PackagingServiceDeps {
  store?: PackagingStore;
  now?: () => Date;
}

export function slugifyPackagingName(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "packaging-option";
}

function serializePackagingDoc(doc: PackagingOptionDocument): PackagingOptionDto {
  return {
    id: doc._id ? doc._id.toHexString() : doc.slug,
    slug: doc.slug,
    name: doc.name,
    description: doc.description,
    priceKobo: doc.priceKobo,
    imageUrl: doc.imageUrl,
    active: doc.active,
    sortOrder: doc.sortOrder,
  };
}

export function createMongoPackagingStore(): PackagingStore {
  return {
    async listAll() {
      const db = await getDb();
      const { packagingOptions } = getCollections(db);
      return packagingOptions
        .find({})
        .sort({ sortOrder: 1, createdAt: 1 })
        .toArray();
    },

    async findById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { packagingOptions } = getCollections(db);
      return packagingOptions.findOne({ _id: new ObjectId(id) });
    },

    async seedIfEmpty(items, now) {
      if (items.length === 0) return;
      const db = await getDb();
      const { packagingOptions } = getCollections(db);
      const count = await packagingOptions.estimatedDocumentCount();
      if (count > 0) return;

      await packagingOptions.bulkWrite(
        items.map((item) => ({
          updateOne: {
            filter: { slug: item.slug },
            update: {
              $setOnInsert: {
                ...item,
                createdAt: now,
                updatedAt: now,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    },

    async upsert(input) {
      const db = await getDb();
      const { packagingOptions } = getCollections(db);

      if (input.id && ObjectId.isValid(input.id)) {
        const updated = await packagingOptions.findOneAndUpdate(
          { _id: new ObjectId(input.id) },
          {
            $set: {
              name: input.name,
              description: input.description,
              priceKobo: input.priceKobo,
              imageUrl: input.imageUrl,
              active: input.active,
              sortOrder: input.sortOrder,
              updatedAt: input.now,
            },
          },
          { returnDocument: "after" },
        );
        if (updated) return updated;
      }

      // Ensure unique slug when creating a new packaging option.
      let candidateSlug = input.slug;
      let suffix = 2;
      while (await packagingOptions.findOne({ slug: candidateSlug })) {
        candidateSlug = `${input.slug}-${suffix}`;
        suffix += 1;
      }

      const doc: PackagingOptionDocument = {
        slug: candidateSlug,
        name: input.name,
        description: input.description,
        priceKobo: input.priceKobo,
        imageUrl: input.imageUrl,
        active: input.active,
        sortOrder: input.sortOrder,
        createdAt: input.now,
        updatedAt: input.now,
      };
      const { insertedId } = await packagingOptions.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async setActive(id, active, now) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { packagingOptions } = getCollections(db);
      return packagingOptions.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: { active, updatedAt: now } },
        { returnDocument: "after" },
      );
    },
  };
}

export async function listPackagingOptions(
  deps: PackagingServiceDeps = {},
): Promise<PackagingOptionDto[]> {
  const store = deps.store ?? createMongoPackagingStore();
  const now = (deps.now ?? (() => new Date()))();
  await store.seedIfEmpty(STARTER_PACKAGING_SEED, now);
  const docs = await store.listAll();
  return docs
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map(serializePackagingDoc);
}

export async function listActivePackagingOptions(
  deps: PackagingServiceDeps = {},
): Promise<ActivePackagingOptionDto[]> {
  const all = await listPackagingOptions(deps);
  return all
    .filter((option) => option.active)
    .map(({ active: _active, ...rest }) => rest);
}

export async function findActivePackagingOptionById(
  id: string,
  deps: PackagingServiceDeps = {},
): Promise<ActivePackagingOptionDto | null> {
  const trimmed = id.trim();
  if (!trimmed) return null;
  const activeOptions = await listActivePackagingOptions(deps);
  return (
    activeOptions.find(
      (option) => option.id === trimmed || option.slug === trimmed,
    ) ?? null
  );
}

export async function savePackagingOption(
  rawInput: unknown,
  deps: PackagingServiceDeps = {},
): Promise<PackagingOptionDto> {
  const parsed = savePackagingOptionInputSchema.parse(rawInput);
  const store = deps.store ?? createMongoPackagingStore();
  const now = (deps.now ?? (() => new Date()))();
  await store.seedIfEmpty(STARTER_PACKAGING_SEED, now);

  let sortOrder = parsed.sortOrder;
  if (sortOrder === undefined) {
    if (parsed.id) {
      const existing = await store.findById(parsed.id);
      sortOrder = existing?.sortOrder ?? 10;
    } else {
      const all = await store.listAll();
      const maxSort = all.reduce(
        (max, doc) => Math.max(max, doc.sortOrder ?? 0),
        0,
      );
      sortOrder = maxSort + 1;
    }
  }

  const saved = await store.upsert({
    id: parsed.id,
    slug: slugifyPackagingName(parsed.name),
    name: parsed.name,
    description: parsed.description,
    priceKobo: parsed.priceKobo,
    imageUrl: parsed.imageUrl,
    active: parsed.active,
    sortOrder,
    now,
  });

  return serializePackagingDoc(saved);
}

export async function togglePackagingOptionActive(
  id: string,
  active: boolean,
  deps: PackagingServiceDeps = {},
): Promise<PackagingOptionDto | null> {
  const store = deps.store ?? createMongoPackagingStore();
  const now = (deps.now ?? (() => new Date()))();
  const updated = await store.setActive(id, active, now);
  return updated ? serializePackagingDoc(updated) : null;
}
