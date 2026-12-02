import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CareCategoryDocument,
} from "@/lib/db/collections";

export interface CareCategoryDto {
  id: string;
  slug: string;
  name: string;
  description: string;
  sortOrder: number;
  active: boolean;
}

export const STARTER_CARE_CATEGORIES: ReadonlyArray<
  Omit<CareCategoryDocument, "_id" | "createdAt" | "updatedAt">
> = [
  {
    slug: "skincare",
    name: "Skincare",
    description: "Cleansers, serums, moisturisers, sunscreen and treatments.",
    sortOrder: 1,
    active: true,
  },
  {
    slug: "haircare",
    name: "Haircare",
    description: "Shampoos, conditioners, oils, treatments and styling.",
    sortOrder: 2,
    active: true,
  },
  {
    slug: "body-care",
    name: "Body care",
    description: "Body washes, lotions, butters, scrubs and fragrance.",
    sortOrder: 3,
    active: true,
  },
  {
    slug: "period-care",
    name: "Period Care",
    description: "Pads, tampons, liners, and gentle daily period essentials.",
    sortOrder: 4,
    active: true,
  },
  {
    slug: "pain-and-warmth",
    name: "Pain & Warmth",
    description:
      "Heat patches, hot water bottles, cramp balms, and soothing relief.",
    sortOrder: 5,
    active: true,
  },
  {
    slug: "teas-and-treats",
    name: "Teas & Treats",
    description: "Herbal teas, dark chocolate, and everyday comforts.",
    sortOrder: 6,
    active: true,
  },
  {
    slug: "body-and-skincare",
    name: "Body & Skincare",
    description: "Body mists, gentle cleansers, lotions, and shower comforts.",
    sortOrder: 7,
    active: true,
  },
  {
    slug: "comfort-and-wellness",
    name: "Comfort & Wellness",
    description:
      "Vitamins, electrolytes, cosy essentials, and everyday wellness.",
    sortOrder: 8,
    active: true,
  },
  {
    slug: "hair-accessories",
    name: "Hair Accessories",
    description:
      "Scrunchies, clips, headbands, and everything needed for a good hair day.",
    sortOrder: 9,
    active: true,
  },
  {
    slug: "fragrance",
    name: "Fragrance",
    description: "Perfumes, body mists, and everything needed for a good day.",
    sortOrder: 10,
    active: true,
  },
  {
    slug: "make-up",
    name: "Make-up",
    description:
      "Lipsticks, glosses, eye palettes, concealers, and face essentials.",
    sortOrder: 11,
    active: true,
  },
];

export const saveCareCategorySchema = z.object({
  id: z.string().trim().optional(),
  name: z
    .string()
    .trim()
    .min(2, "Category name must be at least 2 characters.")
    .max(60, "Category name must be 60 characters or fewer."),
  description: z
    .string()
    .trim()
    .max(200, "Description must be 200 characters or fewer.")
    .default(""),
  sortOrder: z.number().int().min(0).max(999).optional(),
  active: z.boolean().default(true),
});

export interface CareCategoryStore {
  listAll(): Promise<CareCategoryDocument[]>;
  findById(id: string): Promise<CareCategoryDocument | null>;
  seedIfEmpty(
    items: ReadonlyArray<
      Omit<CareCategoryDocument, "_id" | "createdAt" | "updatedAt">
    >,
    now: Date,
  ): Promise<void>;
  upsert(input: {
    id?: string;
    slug: string;
    name: string;
    description: string;
    sortOrder: number;
    active: boolean;
    now: Date;
  }): Promise<CareCategoryDocument>;
  setActive(
    id: string,
    active: boolean,
    now: Date,
  ): Promise<CareCategoryDocument | null>;
}

export interface CareCategoryServiceDeps {
  store?: CareCategoryStore;
  now?: () => Date;
}

export function slugifyCategoryName(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "care-category";
}

function serializeCategory(doc: CareCategoryDocument): CareCategoryDto {
  return {
    id: doc._id ? doc._id.toHexString() : doc.slug,
    slug: doc.slug,
    name: doc.name,
    description: doc.description,
    sortOrder: doc.sortOrder,
    active: doc.active,
  };
}

export function createMongoCareCategoryStore(): CareCategoryStore {
  return {
    async listAll() {
      const db = await getDb();
      const { careCategories } = getCollections(db);
      return careCategories.find({}).sort({ sortOrder: 1, name: 1 }).toArray();
    },

    async findById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { careCategories } = getCollections(db);
      return careCategories.findOne({ _id: new ObjectId(id) });
    },

    async seedIfEmpty(items, now) {
      if (items.length === 0) return;
      const db = await getDb();
      const { careCategories } = getCollections(db);
      // Adds any starter category that is missing (new ones ship with releases); never
      // touches a category that exists, so Root's edits and deactivations stay.
      const present = await careCategories.countDocuments({
        slug: { $in: items.map((i) => i.slug) },
      });
      if (present >= items.length) return;

      await careCategories.bulkWrite(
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
      const { careCategories } = getCollections(db);

      if (input.id && ObjectId.isValid(input.id)) {
        const updated = await careCategories.findOneAndUpdate(
          { _id: new ObjectId(input.id) },
          {
            $set: {
              name: input.name,
              description: input.description,
              sortOrder: input.sortOrder,
              active: input.active,
              updatedAt: input.now,
            },
          },
          { returnDocument: "after" },
        );
        if (updated) return updated;
      }

      let candidateSlug = input.slug;
      let suffix = 2;
      while (await careCategories.findOne({ slug: candidateSlug })) {
        candidateSlug = `${input.slug}-${suffix}`;
        suffix += 1;
      }

      const doc: CareCategoryDocument = {
        slug: candidateSlug,
        name: input.name,
        description: input.description,
        sortOrder: input.sortOrder,
        active: input.active,
        createdAt: input.now,
        updatedAt: input.now,
      };
      const { insertedId } = await careCategories.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async setActive(id, active, now) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { careCategories } = getCollections(db);
      return careCategories.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: { active, updatedAt: now } },
        { returnDocument: "after" },
      );
    },
  };
}

export async function listCareCategories(
  deps: CareCategoryServiceDeps = {},
): Promise<CareCategoryDto[]> {
  const store = deps.store ?? createMongoCareCategoryStore();
  const now = (deps.now ?? (() => new Date()))();
  await store.seedIfEmpty(STARTER_CARE_CATEGORIES, now);
  const docs = await store.listAll();
  return docs
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map(serializeCategory);
}

export async function listActiveCareCategories(
  deps: CareCategoryServiceDeps = {},
): Promise<CareCategoryDto[]> {
  const all = await listCareCategories(deps);
  return all.filter((c) => c.active);
}

export async function saveCareCategory(
  rawInput: unknown,
  deps: CareCategoryServiceDeps = {},
): Promise<CareCategoryDto> {
  const parsed = saveCareCategorySchema.parse(rawInput);
  const store = deps.store ?? createMongoCareCategoryStore();
  const now = (deps.now ?? (() => new Date()))();
  await store.seedIfEmpty(STARTER_CARE_CATEGORIES, now);

  let sortOrder = parsed.sortOrder;
  if (sortOrder === undefined) {
    if (parsed.id) {
      const existing = await store.findById(parsed.id);
      sortOrder = existing?.sortOrder ?? 10;
    } else {
      const all = await store.listAll();
      sortOrder = all.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1;
    }
  }

  const saved = await store.upsert({
    id: parsed.id,
    slug: slugifyCategoryName(parsed.name),
    name: parsed.name,
    description: parsed.description,
    sortOrder,
    active: parsed.active,
    now,
  });
  return serializeCategory(saved);
}

export async function toggleCareCategoryActive(
  id: string,
  active: boolean,
  deps: CareCategoryServiceDeps = {},
): Promise<CareCategoryDto | null> {
  const store = deps.store ?? createMongoCareCategoryStore();
  const now = (deps.now ?? (() => new Date()))();
  const updated = await store.setActive(id, active, now);
  return updated ? serializeCategory(updated) : null;
}
