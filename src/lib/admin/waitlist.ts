import { getDb } from "@/lib/db/client";
import { getCollections, type CityWaitlistDocument } from "@/lib/db/collections";
import {
  listCitiesWithWaitlistCounts,
  type AdminCitiesDeps,
  type AdminCityRow,
} from "@/lib/fulfilment/cities-admin";
import { slugifyCityName } from "@/lib/location/cities";
import {
  clampPageSize,
  decodeCursor,
  olderThan,
  pageInMemory,
  toPage,
  type Page,
} from "@/lib/pagination";

export interface AdminWaitlistEntryDto {
  id: string;
  name: string | null;
  email: string;
  city: string;
  citySlug: string;
  countryName: string | null;
  /** True when she signed up while signed in (linked to an account). */
  hasAccount: boolean;
  createdAt: string;
}

export interface AdminWaitlistView {
  entries: AdminWaitlistEntryDto[];
  nextCursor: string | null;
  /** First page only (null on "Show more" pages): every city with its live waitlist count. */
  cities: AdminCityRow[] | null;
  /** First page only: signups across all cities. */
  totals: { total: number; last7d: number } | null;
}

export interface AdminWaitlistStore {
  pageEntries(citySlug: string | null, cursor: string | null, limit: number): Promise<Page<CityWaitlistDocument>>;
  countSince(since: Date | null): Promise<number>;
}

const createdAtOf = (row: CityWaitlistDocument) => row.createdAt;

export function createMongoAdminWaitlistStore(): AdminWaitlistStore {
  return {
    async pageEntries(citySlug, cursor, limit) {
      const db = await getDb();
      const { cityWaitlist } = getCollections(db);
      const rows = await cityWaitlist
        .find({
          ...(citySlug ? { cityNormalized: citySlug } : {}),
          ...olderThan("createdAt", decodeCursor(cursor)),
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      return toPage(rows, limit, createdAtOf);
    },

    async countSince(since) {
      const db = await getDb();
      const { cityWaitlist } = getCollections(db);
      return cityWaitlist.countDocuments(since ? { createdAt: { $gte: since } } : {});
    },
  };
}

/** Test double over a plain array. */
export function createInMemoryAdminWaitlistStore(rows: CityWaitlistDocument[]): AdminWaitlistStore {
  return {
    async pageEntries(citySlug, cursor, limit) {
      const filtered = citySlug ? rows.filter((r) => r.cityNormalized === citySlug) : rows;
      return pageInMemory(filtered, cursor, limit, createdAtOf);
    },
    async countSince(since) {
      return since ? rows.filter((r) => r.createdAt >= since).length : rows.length;
    },
  };
}

export interface AdminWaitlistDeps {
  store?: AdminWaitlistStore;
  cities?: AdminCitiesDeps;
  now?: () => Date;
}

function toDto(doc: CityWaitlistDocument): AdminWaitlistEntryDto {
  return {
    id: doc._id?.toHexString() ?? `${doc.emailNormalized}:${doc.cityNormalized}`,
    name: doc.name?.trim() || null,
    email: doc.email,
    city: doc.city,
    citySlug: doc.cityNormalized || slugifyCityName(doc.city),
    countryName: doc.countryName?.trim() || null,
    hasAccount: Boolean(doc.userId),
    createdAt: doc.createdAt.toISOString(),
  };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Root-only waitlist view: newest signups first, optionally for one city. */
export async function listAdminWaitlist(
  params: { city?: string | null; cursor?: string | null; limit?: number | string | null },
  deps: AdminWaitlistDeps = {},
): Promise<AdminWaitlistView> {
  const store = deps.store ?? createMongoAdminWaitlistStore();
  const citySlug = params.city ? slugifyCityName(params.city) || null : null;
  const cursor = params.cursor?.trim() || null;
  const limit = clampPageSize(params.limit ?? null);

  const page = await store.pageEntries(citySlug, cursor, limit);
  const entries = page.items.map(toDto);

  if (cursor) {
    return { entries, nextCursor: page.nextCursor, cities: null, totals: null };
  }

  const now = (deps.now ?? (() => new Date()))();
  const [cities, total, last7d] = await Promise.all([
    listCitiesWithWaitlistCounts(deps.cities),
    store.countSince(null),
    store.countSince(new Date(now.getTime() - WEEK_MS)),
  ]);

  return { entries, nextCursor: page.nextCursor, cities, totals: { total, last7d } };
}
