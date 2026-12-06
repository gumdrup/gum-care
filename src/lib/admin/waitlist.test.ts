import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { CityWaitlistDocument } from "@/lib/db/collections";
import type { AdminCitiesStore } from "@/lib/fulfilment/cities-admin";
import { createInMemoryAdminWaitlistStore, listAdminWaitlist } from "./waitlist";

const NOW = new Date("2026-12-06T12:00:00Z");

function entry(email: string, city: string, daysAgo: number, extra: Partial<CityWaitlistDocument> = {}): CityWaitlistDocument {
  return {
    _id: new ObjectId(),
    email,
    emailNormalized: email.toLowerCase(),
    city,
    cityNormalized: city.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    userId: null,
    createdAt: new Date(NOW.getTime() - daysAgo * 24 * 60 * 60 * 1000),
    ...extra,
  };
}

const citiesStore: AdminCitiesStore = {
  listCities: async () => [],
  upsertCity: async () => {},
  listWaitlistEntries: async () => [],
  listWaitlistEmailsForCity: async () => [],
};

describe("listAdminWaitlist", () => {
  const rows = [
    entry("a@example.com", "Ibadan", 1, { name: "Ada", userId: "u1" }),
    entry("b@example.com", "Ibadan", 10),
    entry("c@example.com", "Enugu", 3),
  ];

  it("returns newest first with totals and cities on the first page", async () => {
    const view = await listAdminWaitlist(
      {},
      { store: createInMemoryAdminWaitlistStore(rows), cities: { store: citiesStore }, now: () => NOW },
    );
    expect(view.entries.map((e) => e.email)).toEqual(["a@example.com", "c@example.com", "b@example.com"]);
    expect(view.entries[0]).toMatchObject({ name: "Ada", city: "Ibadan", citySlug: "ibadan", hasAccount: true });
    expect(view.totals).toEqual({ total: 3, last7d: 2 });
    expect(view.cities).toEqual([]);
    expect(view.nextCursor).toBeNull();
  });

  it("filters by city and pages with a cursor", async () => {
    const deps = { store: createInMemoryAdminWaitlistStore(rows), cities: { store: citiesStore }, now: () => NOW };
    const first = await listAdminWaitlist({ city: "Ibadan", limit: 1 }, deps);
    expect(first.entries.map((e) => e.email)).toEqual(["a@example.com"]);
    expect(first.nextCursor).not.toBeNull();

    const second = await listAdminWaitlist({ city: "Ibadan", limit: 1, cursor: first.nextCursor }, deps);
    expect(second.entries.map((e) => e.email)).toEqual(["b@example.com"]);
    expect(second.nextCursor).toBeNull();
    expect(second.cities).toBeNull();
    expect(second.totals).toBeNull();
  });
});
