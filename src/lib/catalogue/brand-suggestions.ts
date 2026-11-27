import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type BrandSuggestionDocument,
  type BrandSuggestionStatus,
} from "@/lib/db/collections";
import { slugifyCityName } from "@/lib/location/cities";

export const brandSuggestionInputSchema = z.object({
  productId: z.string().trim().min(1, "Select a product."),
  productName: z.string().trim().min(1).max(80),
  cityName: z.string().trim().min(1).max(60),
  suggestedBrand: z
    .string()
    .trim()
    .min(2, "Enter a brand name (at least 2 characters).")
    .max(60, "Brand name is too long."),
});

export interface GroupedBrandSuggestionDto {
  groupKey: string;
  productId: string;
  productName: string;
  citySlug: string;
  cityName: string;
  suggestedBrand: string;
  suggestedBrandNormalized: string;
  requestCount: number;
  latestAt: string;
}

export interface BrandSuggestionStore {
  insert(doc: BrandSuggestionDocument): Promise<void>;
  listOpen(): Promise<BrandSuggestionDocument[]>;
  resolveGroup(params: {
    productId: string;
    suggestedBrandNormalized: string;
    citySlug?: string;
    status: Exclude<BrandSuggestionStatus, "open">;
    now: Date;
  }): Promise<number>;
}

function createMongoBrandSuggestionStore(): BrandSuggestionStore {
  return {
    async insert(doc) {
      const db = await getDb();
      const { brandSuggestions } = getCollections(db);
      await brandSuggestions.insertOne(doc);
    },

    async listOpen() {
      const db = await getDb();
      const { brandSuggestions } = getCollections(db);
      return brandSuggestions
        .find({ status: "open" })
        .sort({ createdAt: -1 })
        .limit(300)
        .toArray();
    },

    async resolveGroup(params) {
      const db = await getDb();
      const { brandSuggestions } = getCollections(db);
      const filter: Record<string, unknown> = {
        status: "open",
        productId: params.productId,
        suggestedBrandNormalized: params.suggestedBrandNormalized,
      };
      if (params.citySlug) {
        filter.citySlug = params.citySlug;
      }
      const res = await brandSuggestions.updateMany(filter, {
        $set: {
          status: params.status,
          resolvedAt: params.now,
        },
      });
      return res.modifiedCount;
    },
  };
}

export interface BrandSuggestionServiceDeps {
  store?: BrandSuggestionStore;
  now?: () => Date;
}

export async function submitBrandSuggestion(
  rawInput: unknown,
  userId: string | null,
  deps: BrandSuggestionServiceDeps = {},
): Promise<{ ok: true; suggestedBrand: string }> {
  const parsed = brandSuggestionInputSchema.parse(rawInput);
  const citySlug = slugifyCityName(parsed.cityName) || "unknown";
  const suggestedBrandNormalized = parsed.suggestedBrand.trim().toLowerCase();

  const store = deps.store ?? createMongoBrandSuggestionStore();
  const now = (deps.now ?? (() => new Date()))();

  await store.insert({
    _id: new ObjectId(),
    productId: parsed.productId,
    productName: parsed.productName,
    citySlug,
    cityName: parsed.cityName,
    suggestedBrand: parsed.suggestedBrand,
    suggestedBrandNormalized,
    userId,
    status: "open",
    createdAt: now,
    resolvedAt: null,
  });

  return { ok: true, suggestedBrand: parsed.suggestedBrand };
}

export async function listOpenBrandSuggestionsGrouped(
  deps: BrandSuggestionServiceDeps = {},
): Promise<GroupedBrandSuggestionDto[]> {
  const store = deps.store ?? createMongoBrandSuggestionStore();
  const openDocs = await store.listOpen();

  const groups = new Map<
    string,
    {
      productId: string;
      productName: string;
      citySlug: string;
      cityName: string;
      suggestedBrand: string;
      suggestedBrandNormalized: string;
      requestCount: number;
      latestAt: Date;
    }
  >();

  for (const doc of openDocs) {
    const key = `${doc.productId}::${doc.citySlug}::${doc.suggestedBrandNormalized}`;
    const existing = groups.get(key);
    if (existing) {
      existing.requestCount += 1;
      if (doc.createdAt.getTime() > existing.latestAt.getTime()) {
        existing.latestAt = doc.createdAt;
      }
    } else {
      groups.set(key, {
        productId: doc.productId,
        productName: doc.productName,
        citySlug: doc.citySlug,
        cityName: doc.cityName,
        suggestedBrand: doc.suggestedBrand,
        suggestedBrandNormalized: doc.suggestedBrandNormalized,
        requestCount: 1,
        latestAt: doc.createdAt,
      });
    }
  }

  return Array.from(groups.entries())
    .map(([groupKey, g]) => ({
      groupKey,
      productId: g.productId,
      productName: g.productName,
      citySlug: g.citySlug,
      cityName: g.cityName,
      suggestedBrand: g.suggestedBrand,
      suggestedBrandNormalized: g.suggestedBrandNormalized,
      requestCount: g.requestCount,
      latestAt: g.latestAt.toISOString(),
    }))
    .sort((a, b) => {
      if (b.requestCount !== a.requestCount) {
        return b.requestCount - a.requestCount;
      }
      return b.latestAt.localeCompare(a.latestAt);
    });
}

export async function resolveBrandSuggestionGroup(
  input: {
    productId: string;
    suggestedBrandNormalized: string;
    citySlug?: string;
    status: "added" | "dismissed";
  },
  deps: BrandSuggestionServiceDeps = {},
): Promise<{ ok: true; resolvedCount: number }> {
  const store = deps.store ?? createMongoBrandSuggestionStore();
  const now = (deps.now ?? (() => new Date()))();
  const resolvedCount = await store.resolveGroup({
    productId: input.productId,
    suggestedBrandNormalized: input.suggestedBrandNormalized.trim().toLowerCase(),
    citySlug: input.citySlug,
    status: input.status,
    now,
  });
  return { ok: true, resolvedCount };
}
