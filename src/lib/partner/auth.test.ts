import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { PartnerStoreDocument } from "@/lib/db/collections";
import type { PartnerStoreRepository } from "@/lib/stores/service";
import {
  requirePartnerStoreManager,
  requirePartnerStoreStaff,
} from "./auth";

function makeStoreFixture() {
  const now = new Date("2026-11-28T10:00:00Z");
  const storeId = new ObjectId();
  const store: PartnerStoreDocument = {
    _id: storeId,
    slug: "h-medix-wuse-ii",
    name: "H-Medix",
    branchName: "Wuse II",
    city: "Abuja",
    citySlug: "abuja",
    area: "Wuse II",
    countryCode: "NG",
    formattedAddress: "Wuse II, Abuja",
    location: { type: "Point", coordinates: [7.48, 9.07] },
    phone: "+2348011112222",
    whatsappPhone: "+2348011112222",
    managerEmail: "manager@hmedix.example",
    staffEmails: ["cashier@hmedix.example"],
    bankDetailsEncrypted: "enc",
    bankName: "Zenith Bank",
    bankLast4: "2334",
    active: true,
    createdAt: now,
    updatedAt: now,
  };

  const storeRepo: PartnerStoreRepository = {
    async listAll() {
      return [store];
    },
    async findById(id) {
      return id === storeId.toHexString() ? store : null;
    },
    async findByStaffEmail(emailNormalized) {
      if (
        store.managerEmail === emailNormalized ||
        store.staffEmails.includes(emailNormalized)
      ) {
        return [store];
      }
      return [];
    },
    async insert(doc) {
      return doc;
    },
    async update() {
      return null;
    },
    async insertStoreRequest() {},
    async listStoreRequests() {
      return [];
    },
    async resolveStoreRequestGroup() {
      return 0;
    },
  };

  return { storeId: storeId.toHexString(), storeRepo };
}

describe("partner store manager vs staff authorization", () => {
  it("grants manager role to managerEmail and allows manager-only actions", async () => {
    const { storeId, storeRepo } = makeStoreFixture();
    const ctx = await requirePartnerStoreManager(storeId, {
      storeRepo,
      auth: {
        rootAdminEmails: new Set(),
        getSession: async () => ({
          user: {
            id: "u-mgr",
            email: "manager@hmedix.example",
            authProvider: "email-code",
          },
        }),
      },
    });
    expect(ctx.isManager).toBe(true);
    expect(ctx.activeStore.role).toBe("manager");
  });

  it("allows staffEmails for staff operations but blocks manager-only actions with 403", async () => {
    const { storeId, storeRepo } = makeStoreFixture();
    const auth = {
      rootAdminEmails: new Set<string>(),
      getSession: async () => ({
        user: {
          id: "u-staff",
          email: "cashier@hmedix.example",
          authProvider: "email-code" as const,
        },
      }),
    };

    const staffCtx = await requirePartnerStoreStaff(storeId, {
      storeRepo,
      auth,
    });
    expect(staffCtx.isManager).toBe(false);
    expect(staffCtx.activeStore.role).toBe("staff");

    await expect(
      requirePartnerStoreManager(storeId, { storeRepo, auth }),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("grants manager role to root admins for QA and support", async () => {
    const { storeId, storeRepo } = makeStoreFixture();
    const ctx = await requirePartnerStoreManager(storeId, {
      storeRepo,
      auth: {
        rootAdminEmails: new Set(["founder@gumdrup.com"]),
        getSession: async () => ({
          user: {
            id: "u-root",
            email: "founder@gumdrup.com",
            authProvider: "google",
          },
        }),
      },
    });
    expect(ctx.isManager).toBe(true);
  });
});
