import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CityDocument,
  type CityWaitlistDocument,
} from "@/lib/db/collections";
import {
  DEFAULT_COUNTRY,
  listCities,
  slugifyCityName,
  type CityServiceDeps,
} from "@/lib/location/cities";
import {
  createSmtpNotificationChannel,
  type NotificationChannel,
} from "@/lib/notifications/channel";
import {
  getSettings,
  updateSettings,
  type SettingsServiceDeps,
} from "@/lib/settings/service";

export interface AdminCityRow {
  name: string;
  slug: string;
  countryCode: string;
  countryName: string;
  isOpen: boolean;
  waitlistCount: number;
}

export interface AdminCitiesStore {
  listCities(): Promise<CityDocument[]>;
  upsertCity(input: {
    name: string;
    slug: string;
    countryCode: string;
    countryName: string;
    isOpen: boolean;
    now: Date;
  }): Promise<void>;
  listWaitlistEntries(): Promise<CityWaitlistDocument[]>;
  listWaitlistEmailsForCity(cityNormalized: string): Promise<string[]>;
}

export function createMongoAdminCitiesStore(): AdminCitiesStore {
  return {
    async listCities() {
      const db = await getDb();
      const { cities } = getCollections(db);
      return cities.find({}).sort({ name: 1 }).toArray();
    },

    async upsertCity(input) {
      const db = await getDb();
      const { cities } = getCollections(db);
      await cities.updateOne(
        { slug: input.slug },
        {
          $set: {
            name: input.name,
            countryCode: input.countryCode,
            countryName: input.countryName,
            isOpen: input.isOpen,
            updatedAt: input.now,
          },
          $setOnInsert: {
            slug: input.slug,
            createdAt: input.now,
          },
        },
        { upsert: true },
      );
    },

    async listWaitlistEntries() {
      const db = await getDb();
      const { cityWaitlist } = getCollections(db);
      return cityWaitlist.find({}).toArray();
    },

    async listWaitlistEmailsForCity(cityNormalized) {
      const db = await getDb();
      const { cityWaitlist } = getCollections(db);
      const docs = await cityWaitlist
        .find({ cityNormalized })
        .project<{ email: string }>({ email: 1 })
        .toArray();
      return Array.from(new Set(docs.map((d) => d.email)));
    },
  };
}

export interface AdminCitiesDeps {
  store?: AdminCitiesStore;
  cityDeps?: CityServiceDeps;
  settingsDeps?: SettingsServiceDeps;
  notificationChannel?: NotificationChannel;
  now?: () => Date;
}

/**
 * Lists every known city (open, closed, and any waitlisted cities) with live waitlist counts.
 */
export async function listCitiesWithWaitlistCounts(
  deps: AdminCitiesDeps = {},
): Promise<AdminCityRow[]> {
  const store = deps.store ?? createMongoAdminCitiesStore();
  // Ensure seeded from settings first when using live store
  if (!deps.store) {
    await listCities(deps.cityDeps);
  }

  const [cityDocs, waitlistDocs] = await Promise.all([
    store.listCities(),
    store.listWaitlistEntries(),
  ]);

  const counts = new Map<string, { count: number; displayName: string; countryName: string }>();
  for (const entry of waitlistDocs) {
    const slug = slugifyCityName(entry.cityNormalized || entry.city);
    if (!slug) continue;
    const prev = counts.get(slug);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(slug, {
        count: 1,
        displayName: entry.city,
        countryName: entry.countryName || DEFAULT_COUNTRY.name,
      });
    }
  }

  const rowsBySlug = new Map<string, AdminCityRow>();
  for (const doc of cityDocs) {
    rowsBySlug.set(doc.slug, {
      name: doc.name,
      slug: doc.slug,
      countryCode: doc.countryCode || DEFAULT_COUNTRY.code,
      countryName: doc.countryName || DEFAULT_COUNTRY.name,
      isOpen: doc.isOpen,
      waitlistCount: counts.get(doc.slug)?.count ?? 0,
    });
  }

  for (const [slug, meta] of counts) {
    if (!rowsBySlug.has(slug)) {
      rowsBySlug.set(slug, {
        name: meta.displayName,
        slug,
        countryCode: DEFAULT_COUNTRY.code,
        countryName: meta.countryName,
        isOpen: false,
        waitlistCount: meta.count,
      });
    }
  }

  return Array.from(rowsBySlug.values()).sort((a, b) => {
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
    if (b.waitlistCount !== a.waitlistCount) return b.waitlistCount - a.waitlistCount;
    return a.name.localeCompare(b.name);
  });
}

export const saveAdminCitySchema = z.object({
  name: z.string().trim().min(2, "Enter a city name.").max(60),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,3}$/, "Country code must be 2–3 letters.")
    .default(DEFAULT_COUNTRY.code),
  countryName: z.string().trim().min(2).max(60).default(DEFAULT_COUNTRY.name),
  isOpen: z.boolean(),
  notifyWaitlist: z.boolean().default(false),
});

export async function saveAdminCity(
  rawInput: unknown,
  actor: { userId: string; email: string },
  options: { appOrigin: string },
  deps: AdminCitiesDeps = {},
): Promise<{
  city: AdminCityRow;
  notifiedCount: number;
}> {
  const parsed = saveAdminCitySchema.parse(rawInput);
  const slug = slugifyCityName(parsed.name);
  if (!slug) {
    throw new Error("City name must contain letters or numbers.");
  }

  const store = deps.store ?? createMongoAdminCitiesStore();
  const now = (deps.now ?? (() => new Date()))();

  const existingCities = await store.listCities();
  const previous = existingCities.find((c) => c.slug === slug);
  const wasOpen = previous?.isOpen ?? false;

  // Sync settings.openCities so new women can create a list immediately with zero redeploy.
  const currentSettings = await getSettings(deps.settingsDeps);
  const nextOpenCities = currentSettings.openCities.filter(
    (entry) => slugifyCityName(entry.name) !== slug,
  );
  if (parsed.isOpen) {
    nextOpenCities.push({
      name: parsed.name,
      countryCode: parsed.countryCode,
      countryName: parsed.countryName,
    });
  }

  if (nextOpenCities.length === 0) {
    throw new Error("At least one city must remain open.");
  }

  await updateSettings(
    { openCities: nextOpenCities },
    { userId: actor.userId, email: actor.email },
    deps.settingsDeps,
  );

  await store.upsertCity({
    name: parsed.name,
    slug,
    countryCode: parsed.countryCode,
    countryName: parsed.countryName,
    isOpen: parsed.isOpen,
    now,
  });

  let notifiedCount = 0;
  if (parsed.isOpen && !wasOpen && parsed.notifyWaitlist) {
    const emails = await store.listWaitlistEmailsForCity(slug);
    const channel = deps.notificationChannel ?? createSmtpNotificationChannel();
    const startUrl = `${options.appOrigin.replace(/\/+$/, "")}/my-list`;
    if (channel.sendCityOpenedEmail) {
      for (const recipientEmail of emails) {
        await channel.sendCityOpenedEmail({
          city: parsed.name,
          recipientEmail,
          startUrl,
        });
        notifiedCount += 1;
      }
    }
  }

  const rows = await listCitiesWithWaitlistCounts(deps);
  const updated = rows.find((r) => r.slug === slug) ?? {
    name: parsed.name,
    slug,
    countryCode: parsed.countryCode,
    countryName: parsed.countryName,
    isOpen: parsed.isOpen,
    waitlistCount: 0,
  };

  return { city: updated, notifiedCount };
}
