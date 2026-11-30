import { describe, expect, it } from "vitest";
import { createInMemoryPartnerStoreRepository } from "@/lib/stores/in-memory";
import { seedActiveStore } from "@/lib/stores/test-fixtures";
import {
  requirePartnerStoreManager,
  requirePartnerStoreSetupAccess,
  requirePartnerStoreStaff,
} from "./auth";

function makeStoreFixture(status: "active" | "invited" = "active") {
  const storeRepo = createInMemoryPartnerStoreRepository();
  const { id } = seedActiveStore(storeRepo, {
    name: "H-Medix",
    branchName: "Wuse II",
    managerEmail: "manager@hmedix.example",
    staffEmails: ["cashier@hmedix.example"],
    ...(status === "invited" ? { status: "invited", active: false, subaccountStatus: "pending", subaccountCode: null } : {}),
  });
  return { storeId: id, storeRepo };
}

const managerAuth = {
  rootAdminEmails: new Set<string>(),
  getSession: async () => ({
    user: { id: "u-mgr", email: "manager@hmedix.example", authProvider: "email-code" as const },
  }),
};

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

  it("lets the manager of an invited store reach setup, but not the till", async () => {
    const { storeId, storeRepo } = makeStoreFixture("invited");
    const setup = await requirePartnerStoreSetupAccess(storeId, { storeRepo, auth: managerAuth });
    expect(setup.store.status).toBe("invited");
    await expect(
      requirePartnerStoreStaff(storeId, { storeRepo, auth: managerAuth }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
