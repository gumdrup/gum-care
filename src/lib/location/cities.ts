import { getDb } from "@/lib/db/client";
import { getCollections, type CityDocument } from "@/lib/db/collections";
import { getSettings } from "@/lib/settings/service";

export const DEFAULT_COUNTRY = {
  code: "NG",
  name: "Nigeria",
} as const;

export interface OpenCityOption {
  name: string;
  slug: string;
  countryCode: string;
  countryName: string;
}

export function slugifyCityName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Known delivery zones per open city. Used to derive a clean public zone
 * from her private address area so her street address is never exposed.
 */
export const CITY_ZONES: Record<string, readonly string[]> = {
  abuja: [
    "Wuse",
    "Wuse II",
    "Maitama",
    "Garki",
    "Asokoro",
    "Central Area",
    "Gwarinpa",
    "Utako",
    "Jabi",
    "Lokogoma",
    "Lugbe",
    "Kubwa",
    "Life Camp",
  ],
  lagos: [
    "Lekki",
    "Victoria Island",
    "Ikoyi",
    "Ikeja",
    "Yaba",
    "Surulere",
    "Gbagada",
    "Ajah",
    "Maryland",
    "Ogudu",
  ],
  "port-harcourt": [
    "New GRA",
    "Old GRA",
    "Trans-Amadi",
    "Peter Odili",
    "Rumuola",
    "Ada George",
    "Rumuokoro",
    "Eliozu",
  ],
};

export function deriveZoneFromAddress(params: {
  citySlug: string;
  area: string;
  street?: string;
}): string {
  const knownZones = CITY_ZONES[params.citySlug] ?? [];
  const haystack = `${params.area} ${params.street ?? ""}`.toLowerCase();

  // Match longest zone name first (e.g. "Wuse II" before "Wuse")
  const sorted = [...knownZones].sort((a, b) => b.length - a.length);
  for (const zone of sorted) {
    if (haystack.includes(zone.toLowerCase())) {
      return zone;
    }
  }

  const trimmedArea = params.area.trim();
  if (trimmedArea.length > 0) {
    return trimmedArea
      .split(/\s+/)
      .slice(0, 3)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(" ");
  }

  return "Central";
}

export interface CityStore {
  listAll(): Promise<CityDocument[]>;
  findBySlug(slug: string): Promise<CityDocument | null>;
  seedCities(
    cities: Array<{
      name: string;
      slug: string;
      countryCode: string;
      countryName: string;
      isOpen: boolean;
    }>,
    now: Date,
  ): Promise<void>;
  insertWaitlist(entry: {
    name?: string;
    email: string;
    emailNormalized: string;
    countryName?: string;
    city: string;
    cityNormalized: string;
    userId: string | null;
    createdAt: Date;
  }): Promise<void>;
}

function createMongoCityStore(): CityStore {
  return {
    async listAll() {
      const db = await getDb();
      const { cities } = getCollections(db);
      return cities.find({}).sort({ name: 1 }).toArray();
    },

    async findBySlug(slug) {
      const db = await getDb();
      const { cities } = getCollections(db);
      return cities.findOne({ slug });
    },

    async seedCities(seedList, now) {
      const db = await getDb();
      const { cities } = getCollections(db);
      for (const item of seedList) {
        await cities.updateOne(
          { slug: item.slug },
          {
            $set: {
              name: item.name,
              countryCode: item.countryCode,
              countryName: item.countryName,
              isOpen: item.isOpen,
              updatedAt: now,
            },
            $setOnInsert: {
              slug: item.slug,
              createdAt: now,
            },
          },
          { upsert: true },
        );
      }
    },

    async insertWaitlist(entry) {
      const db = await getDb();
      const { cityWaitlist } = getCollections(db);
      const { name, ...rest } = entry;
      await cityWaitlist.updateOne(
        {
          emailNormalized: entry.emailNormalized,
          cityNormalized: entry.cityNormalized,
        },
        {
          ...(name ? { $set: { name } } : {}),
          $setOnInsert: rest,
        },
        { upsert: true },
      );
    },
  };
}

export interface CityServiceDeps {
  store?: CityStore;
  getOpenCityDefaults?: () => Promise<
    Array<{ name: string; countryCode: string; countryName: string }>
  >;
  now?: () => Date;
}

/**
 * Ensures the cities collection is seeded from settings if empty,
 * and returns all cities. Never hard-codes open-city checks.
 */
export async function listCities(
  deps: CityServiceDeps = {},
): Promise<CityDocument[]> {
  const store = deps.store ?? createMongoCityStore();
  let existing = await store.listAll();

  // When running against the live store (or when empty), keep cities aligned with settings.openCities
  if (!deps.store || existing.length === 0) {
    const configuredOpen = deps.getOpenCityDefaults
      ? await deps.getOpenCityDefaults()
      : (await getSettings()).openCities;

    const existingBySlug = new Map(existing.map((c) => [c.slug, c]));
    const needsSync =
      existing.length === 0 ||
      configuredOpen.some((entry) => {
        const slug = slugifyCityName(entry.name);
        const found = existingBySlug.get(slug);
        return (
          !found ||
          !found.isOpen ||
          found.countryCode !== entry.countryCode ||
          found.countryName !== entry.countryName
        );
      });

    if (needsSync) {
      const now = (deps.now ?? (() => new Date()))();
      await store.seedCities(
        configuredOpen.map((entry) => ({
          name: entry.name,
          slug: slugifyCityName(entry.name),
          countryCode: entry.countryCode || DEFAULT_COUNTRY.code,
          countryName: entry.countryName || DEFAULT_COUNTRY.name,
          isOpen: true,
        })),
        now,
      );
      existing = await store.listAll();
    }
  }

  return existing.map((city) => ({
    ...city,
    countryCode: city.countryCode || DEFAULT_COUNTRY.code,
    countryName: city.countryName || DEFAULT_COUNTRY.name,
  }));
}

export async function listOpenCities(
  deps: CityServiceDeps = {},
): Promise<CityDocument[]> {
  const all = await listCities(deps);
  return all.filter((city) => city.isOpen);
}

export async function findOpenCity(
  cityNameOrSlug: string,
  deps: CityServiceDeps = {},
): Promise<CityDocument | null> {
  const slug = slugifyCityName(cityNameOrSlug);
  if (!slug) return null;

  await listCities(deps);
  const store = deps.store ?? createMongoCityStore();
  const city = await store.findBySlug(slug);
  return city && city.isOpen ? city : null;
}

export async function joinCityWaitlist(
  params: {
    name?: string;
    email: string;
    city: string;
    countryName?: string;
    userId?: string | null;
  },
  deps: CityServiceDeps = {},
): Promise<{ name?: string; email: string; city: string; countryName?: string }> {
  const name = params.name?.trim();
  const email = params.email.trim();
  const city = params.city.trim();
  const countryName = params.countryName?.trim();
  const store = deps.store ?? createMongoCityStore();
  const now = (deps.now ?? (() => new Date()))();

  await store.insertWaitlist({
    ...(name ? { name } : {}),
    email,
    emailNormalized: email.toLowerCase(),
    ...(countryName ? { countryName } : {}),
    city,
    cityNormalized: slugifyCityName(city),
    userId: params.userId ?? null,
    createdAt: now,
  });

  return { ...(name ? { name } : {}), email, city, ...(countryName ? { countryName } : {}) };
}
