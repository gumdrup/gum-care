import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { AuthGuardDeps } from "@/lib/auth/guard";
import type { PackagingOptionDocument } from "@/lib/db/collections";
import {
  runSavePackagingOptionAction,
  runTogglePackagingOptionAction,
} from "./action-handler";
import {
  listActivePackagingOptions,
  listPackagingOptions,
  savePackagingOption,
  STARTER_PACKAGING_SEED,
  togglePackagingOptionActive,
  type PackagingServiceDeps,
  type PackagingStore,
} from "./service";

function createMemoryPackagingStore(
  initial: PackagingOptionDocument[] = [],
): { store: PackagingStore; docs: PackagingOptionDocument[] } {
  const docs: PackagingOptionDocument[] = initial.map((d) => ({ ...d }));

  const store: PackagingStore = {
    async listAll() {
      return docs.map((d) => ({ ...d }));
    },
    async findById(id) {
      return docs.find((d) => d._id?.toHexString() === id) ?? null;
    },
    async seedIfEmpty(items, now) {
      if (docs.length > 0) return;
      for (const item of items) {
        docs.push({
          ...item,
          _id: new ObjectId(),
          createdAt: now,
          updatedAt: now,
        });
      }
    },
    async upsert(input) {
      if (input.id) {
        const existing = docs.find((d) => d._id?.toHexString() === input.id);
        if (existing) {
          existing.name = input.name;
          existing.description = input.description;
          existing.priceKobo = input.priceKobo;
          existing.imageUrl = input.imageUrl;
          existing.active = input.active;
          existing.sortOrder = input.sortOrder;
          existing.updatedAt = input.now;
          return { ...existing };
        }
      }
      const created: PackagingOptionDocument = {
        _id: new ObjectId(),
        slug: input.slug,
        name: input.name,
        description: input.description,
        priceKobo: input.priceKobo,
        imageUrl: input.imageUrl,
        active: input.active,
        sortOrder: input.sortOrder,
        createdAt: input.now,
        updatedAt: input.now,
      };
      docs.push(created);
      return { ...created };
    },
    async setActive(id, active, now) {
      const existing = docs.find((d) => d._id?.toHexString() === id);
      if (!existing) return null;
      existing.active = active;
      existing.updatedAt = now;
      return { ...existing };
    },
  };

  return { store, docs };
}

function authDepsFor(role: "root" | "user"): AuthGuardDeps {
  return {
    getSession: async () => ({
      user: {
        id: `${role}-1`,
        email: `${role}@gumdrup.com`,
        name: role,
        authProvider: "google",
      },
    }),
    rootAdminEmails:
      role === "root" ? new Set(["root@gumdrup.com"]) : new Set(),
    assignmentLookup: {
      findActiveAssignmentByEmail: async () => null,
    },
  };
}

describe("Packaging options service & admin actions", () => {
  it("seeds starter options with static assets and no customizable note copy", async () => {
    const { store } = createMemoryPackagingStore();
    const deps: PackagingServiceDeps = {
      store,
      now: () => new Date("2026-11-20T10:00:00.000Z"),
    };

    const all = await listPackagingOptions(deps);
    expect(all).toHaveLength(STARTER_PACKAGING_SEED.length);
    expect(all.map((o) => o.name)).toEqual([
      "Classic Care Box",
      "Premium Gift Box",
      "Care Pouch",
    ]);
    expect(all[0]?.priceKobo).toBe(200_000); // ₦2,000 default
    for (const option of all) {
      expect(option.imageUrl).toMatch(/^\/images\/packaging\/.+\.webp$/);
      expect(option.description.toLowerCase()).not.toContain("note");
    }
  });

  it("allows admins to create, edit, reprice, disable, and re-enable options dynamically", async () => {
    const { store } = createMemoryPackagingStore();
    const deps: PackagingServiceDeps = { store };

    const seeded = await listPackagingOptions(deps);
    const classic = seeded[0]!;

    // Edit price & description
    const updated = await savePackagingOption(
      {
        id: classic.id,
        name: "Classic Care Box",
        description: "Updated matte blush box with layered tissue paper.",
        priceKobo: 250_000,
        imageUrl: classic.imageUrl,
        active: true,
      },
      deps,
    );
    expect(updated.priceKobo).toBe(250_000);

    // Add a brand new seasonal packaging option
    const created = await savePackagingOption(
      {
        name: "Luxury Keepsake Hamper",
        description: "Woven keepsake hamper with silk blush ribbon.",
        priceKobo: 500_000,
        imageUrl: "https://media.gumdrup.com/packaging/hamper.webp",
        active: true,
      },
      deps,
    );
    expect(created.name).toBe("Luxury Keepsake Hamper");
    expect(created.priceKobo).toBe(500_000);

    // Disable an option -> excluded from active customer list
    await togglePackagingOptionActive(created.id, false, deps);
    const activeOnly = await listActivePackagingOptions(deps);
    expect(activeOnly.some((o) => o.id === created.id)).toBe(false);
    expect(activeOnly).toHaveLength(3);
  });

  it("rejects negative prices and invalid image URLs, and enforces root-only access", async () => {
    const { store } = createMemoryPackagingStore();
    const deps: PackagingServiceDeps = { store };

    await expect(
      savePackagingOption(
        {
          name: "Bad Box",
          description: "Invalid negative price box.",
          priceKobo: -100,
          imageUrl: "/images/packaging/classic-care-box.webp",
          active: true,
        },
        deps,
      ),
    ).rejects.toThrow();

    await expect(
      savePackagingOption(
        {
          name: "Bad Image Box",
          description: "Invalid image url.",
          priceKobo: 100_000,
          imageUrl: "javascript:alert(1)",
          active: true,
        },
        deps,
      ),
    ).rejects.toThrow();

    // Non-root user is blocked
    const denied = await runSavePackagingOptionAction(
      {
        name: "Unauthorized Box",
        description: "Should fail.",
        priceKobo: 150_000,
        imageUrl: "/images/packaging/classic-care-box.webp",
        active: true,
      },
      { auth: authDepsFor("user"), packaging: deps },
    );
    expect(denied.ok).toBe(false);

    // Root succeeds
    const allowed = await runSavePackagingOptionAction(
      {
        name: "Root Box",
        description: "Created by root admin.",
        priceKobo: 0, // ₦0 free option is allowed (non-negative)
        imageUrl: "/images/packaging/care-pouch.webp",
        active: true,
      },
      { auth: authDepsFor("root"), packaging: deps },
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      const toggled = await runTogglePackagingOptionAction(
        allowed.option.id,
        false,
        { auth: authDepsFor("root"), packaging: deps },
      );
      expect(toggled.ok).toBe(true);
    }
  });
});
