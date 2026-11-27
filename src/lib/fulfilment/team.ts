import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type AdminAssignmentDocument,
} from "@/lib/db/collections";
import { listOpenCities, slugifyCityName, type CityServiceDeps } from "@/lib/location/cities";

export const adminAssignmentInputSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid Google email address.")
    .max(254),
  cities: z
    .array(z.string().trim().min(2).max(60))
    .min(1, "Assign at least one open city."),
  zones: z.array(z.string().trim().min(1).max(60)).default([]),
  defaultCommissionKobo: z
    .number()
    .int("Commission must be integer kobo.")
    .min(0, "Commission cannot be negative.")
    .max(10_000_000)
    .nullable()
    .optional(),
  active: z.boolean().default(true),
});

export type AdminAssignmentInput = z.infer<typeof adminAssignmentInputSchema>;

export interface SerializedAdminAssignment {
  id: string;
  email: string;
  cities: string[];
  zones: string[];
  defaultCommissionKobo: number | null;
  active: boolean;
  invitedByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeamStore {
  listAll(): Promise<AdminAssignmentDocument[]>;
  findByEmail(emailNormalized: string): Promise<AdminAssignmentDocument | null>;
  upsert(input: {
    email: string;
    emailNormalized: string;
    cities: string[];
    zones: string[];
    defaultCommissionKobo: number | null;
    active: boolean;
    invitedByEmail: string;
    now: Date;
  }): Promise<AdminAssignmentDocument>;
}

export function createMongoTeamStore(): TeamStore {
  return {
    async listAll() {
      const db = await getDb();
      const { adminAssignments } = getCollections(db);
      return adminAssignments.find({}).sort({ createdAt: -1 }).toArray();
    },

    async findByEmail(emailNormalized) {
      const db = await getDb();
      const { adminAssignments } = getCollections(db);
      return adminAssignments.findOne({ emailNormalized });
    },

    async upsert(input) {
      const db = await getDb();
      const { adminAssignments } = getCollections(db);
      const doc = await adminAssignments.findOneAndUpdate(
        { emailNormalized: input.emailNormalized },
        {
          $set: {
            email: input.email,
            cities: input.cities,
            zones: input.zones,
            defaultCommissionKobo: input.defaultCommissionKobo,
            active: input.active,
            updatedAt: input.now,
          },
          $setOnInsert: {
            emailNormalized: input.emailNormalized,
            role: "location_admin",
            invitedByEmail: input.invitedByEmail,
            createdAt: input.now,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (!doc) throw new Error("Failed to save location admin assignment.");
      return doc;
    },
  };
}

export interface TeamServiceDeps {
  store?: TeamStore;
  cityDeps?: CityServiceDeps;
  now?: () => Date;
}

export function serializeAssignment(
  doc: AdminAssignmentDocument,
): SerializedAdminAssignment {
  return {
    id: doc._id ? doc._id.toHexString() : doc.emailNormalized,
    email: doc.email,
    cities: [...doc.cities],
    zones: [...doc.zones],
    defaultCommissionKobo:
      typeof doc.defaultCommissionKobo === "number"
        ? doc.defaultCommissionKobo
        : null,
    active: doc.active,
    invitedByEmail: doc.invitedByEmail,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function listLocationAdmins(
  deps: TeamServiceDeps = {},
): Promise<SerializedAdminAssignment[]> {
  const store = deps.store ?? createMongoTeamStore();
  const docs = await store.listAll();
  return docs.map(serializeAssignment);
}

/**
 * Root-only invite/update for a location admin.
 * Validates assigned cities against currently configured open cities.
 */
export async function saveLocationAdmin(
  rawInput: unknown,
  actorEmail: string,
  deps: TeamServiceDeps = {},
): Promise<SerializedAdminAssignment> {
  const parsed = adminAssignmentInputSchema.parse(rawInput);
  const openCities = await listOpenCities(deps.cityDeps);
  const openBySlug = new Map(openCities.map((c) => [c.slug, c.name]));

  const resolvedCities: string[] = [];
  for (const city of parsed.cities) {
    const slug = slugifyCityName(city);
    const canonical = openBySlug.get(slug);
    if (!canonical) {
      throw new Error(`"${city}" is not an open city.`);
    }
    if (!resolvedCities.includes(canonical)) {
      resolvedCities.push(canonical);
    }
  }

  const zones = Array.from(
    new Set(parsed.zones.map((z) => z.trim()).filter((z) => z.length > 0)),
  );

  const store = deps.store ?? createMongoTeamStore();
  const now = (deps.now ?? (() => new Date()))();
  const saved = await store.upsert({
    email: parsed.email,
    emailNormalized: parsed.email.toLowerCase(),
    cities: resolvedCities,
    zones,
    defaultCommissionKobo: parsed.defaultCommissionKobo ?? null,
    active: parsed.active,
    invitedByEmail: actorEmail.trim().toLowerCase(),
    now,
  });

  return serializeAssignment(saved);
}

export function isValidObjectId(id: string): boolean {
  return ObjectId.isValid(id);
}
