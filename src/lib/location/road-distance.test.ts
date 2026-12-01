import { describe, expect, it, vi } from "vitest";
import { getRoadDistanceKm, roadDistanceCacheKey } from "./road-distance";

const store = { lat: 9.0765, lng: 7.3986 };
const her = { lat: 9.1, lng: 7.43 };

function memoryCache() {
  const map = new Map<string, number>();
  return { map, cache: { get: async (k: string) => map.get(k) ?? null, set: async (k: string, km: number) => void map.set(k, km) } };
}

describe("getRoadDistanceKm", () => {
  it("uses Google's driving distance and caches it", async () => {
    const { map, cache } = memoryCache();
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ routes: [{ distanceMeters: 6789 }] }), { status: 200 }));
    const first = await getRoadDistanceKm(store, her, { apiKey: "k", fetchFn: fetchFn as unknown as typeof fetch, cache });
    expect(first).toEqual({ km: 6.8, source: "road" });
    expect(map.get(roadDistanceCacheKey(store, her))).toBe(6.8);

    const second = await getRoadDistanceKm(store, her, { apiKey: "k", fetchFn: fetchFn as unknown as typeof fetch, cache });
    expect(second).toEqual({ km: 6.8, source: "cache" });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.travelMode).toBe("DRIVE");
    expect(body.origin.location.latLng).toEqual({ latitude: store.lat, longitude: store.lng });
  });

  it("falls back to straight-line distance without a key, on errors, or on empty results (not cached)", async () => {
    const { map, cache } = memoryCache();
    const noKey = await getRoadDistanceKm(store, her, { apiKey: null, cache });
    expect(noKey.source).toBe("straight_line");
    expect(noKey.km).toBeGreaterThan(0);

    for (const fetchFn of [
      vi.fn(async () => new Response("denied", { status: 403 })),
      vi.fn(async () => new Response(JSON.stringify({ routes: [] }), { status: 200 })),
      vi.fn(async () => {
        throw new TypeError("network");
      }),
    ]) {
      const result = await getRoadDistanceKm(store, her, { apiKey: "k", fetchFn: fetchFn as unknown as typeof fetch, cache });
      expect(result).toEqual(noKey);
    }
    expect(map.size).toBe(0);
  });

  it("still quotes when the cache is broken", async () => {
    const cache = { get: async () => { throw new Error("db down"); }, set: async () => { throw new Error("db down"); } };
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ routes: [{ distanceMeters: 1000 }] }), { status: 200 }));
    expect(await getRoadDistanceKm(store, her, { apiKey: "k", fetchFn: fetchFn as unknown as typeof fetch, cache })).toEqual({ km: 1, source: "road" });
  });
});
