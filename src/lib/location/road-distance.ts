/**
 * Road distance store -> her address, for the delivery cost.
 *
 * Uses Google Routes API (`computeRoutes`, driving, no live traffic) with GOOGLE_MAPS_API_KEY,
 * the same key as address search; "Routes API" must be enabled on it. Google's legacy Distance
 * Matrix API can't be enabled on new projects, so this uses its replacement.
 *
 * Results are cached in Mongo for 30 days per (store point, her point rounded to ~11 m), so a gift
 * page view doesn't call Google each time. When the key is missing or Google fails, it falls back
 * to straight-line distance (the old behaviour) and says so in `source`; that fallback is not cached.
 *
 * The delivery RADIUS check stays on straight-line distance (it decides which stores serve her);
 * only the COST uses road distance.
 */
import { getDb } from "@/lib/db/client";
import { haversineDistanceKm } from "./places";

export const ROAD_DISTANCE_COLLECTION = "road_distances";
const CACHE_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RoadDistance {
  km: number;
  source: "road" | "cache" | "straight_line";
}

interface RoadDistanceDocument {
  _id: string;
  km: number;
  createdAt: Date;
}

export interface RoadDistanceDeps {
  apiKey?: string | null;
  fetchFn?: typeof fetch;
  cache?: {
    get(key: string): Promise<number | null>;
    set(key: string, km: number): Promise<void>;
  } | null;
}

const round = (n: number) => n.toFixed(4);

export function roadDistanceCacheKey(from: LatLng, to: LatLng): string {
  return `${round(from.lat)},${round(from.lng)}>${round(to.lat)},${round(to.lng)}`;
}

let indexReady: Promise<unknown> | null = null;

function mongoCache(): NonNullable<RoadDistanceDeps["cache"]> {
  const collection = async () => {
    const col = (await getDb()).collection<RoadDistanceDocument>(ROAD_DISTANCE_COLLECTION);
    indexReady ??= col
      .createIndex({ createdAt: 1 }, { expireAfterSeconds: CACHE_TTL_SECONDS, name: "road_distances_ttl" })
      .catch(() => (indexReady = null));
    return col;
  };
  return {
    async get(key) {
      const doc = await (await collection()).findOne({ _id: key });
      return doc ? doc.km : null;
    },
    async set(key, km) {
      await (await collection()).updateOne({ _id: key }, { $set: { km, createdAt: new Date() } }, { upsert: true });
    },
  };
}

function straightLine(from: LatLng, to: LatLng): RoadDistance {
  return { km: haversineDistanceKm(from.lat, from.lng, to.lat, to.lng), source: "straight_line" };
}

/** Driving distance in km (1 decimal). Never throws. */
export async function getRoadDistanceKm(from: LatLng, to: LatLng, deps: RoadDistanceDeps = {}): Promise<RoadDistance> {
  if (![from.lat, from.lng, to.lat, to.lng].every(Number.isFinite)) return straightLine(from, to);
  const apiKey = deps.apiKey !== undefined ? deps.apiKey : process.env.GOOGLE_MAPS_API_KEY?.trim() || null;
  if (!apiKey) return straightLine(from, to);

  const cache = deps.cache !== undefined ? deps.cache : mongoCache();
  const key = roadDistanceCacheKey(from, to);
  try {
    const cached = cache ? await cache.get(key) : null;
    if (cached !== null) return { km: cached, source: "cache" };
  } catch {
    // Cache trouble never blocks a quote.
  }

  try {
    const response = await (deps.fetchFn ?? fetch)("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.distanceMeters",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
        destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return straightLine(from, to);
    const data = (await response.json()) as { routes?: Array<{ distanceMeters?: number }> };
    const metres = data.routes?.[0]?.distanceMeters;
    if (typeof metres !== "number" || !Number.isFinite(metres) || metres < 0) return straightLine(from, to);
    const km = Math.round(metres / 100) / 10;
    try {
      await cache?.set(key, km);
    } catch {
      // Ignore cache write failures.
    }
    return { km, source: "road" };
  } catch {
    return straightLine(from, to);
  }
}
