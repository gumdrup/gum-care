import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { handleGetAdminCities } from "@/app/api/admin/cities/handlers";
import { handleGetAdminEarnings } from "@/app/api/admin/earnings/handlers";
import { handleGetAdminPackages } from "@/app/api/admin/packages/handlers";
import { handleGetAdminPackageDetail } from "@/app/api/admin/packages/[id]/handlers";
import { handleGetAdminPayables } from "@/app/api/admin/payables/handlers";
import { handleGetAdminCategories } from "@/app/api/admin/categories/handlers";
import { handleGetAdminOverview } from "@/app/api/admin/overview/handlers";
import { handleGetProductReview } from "@/app/api/admin/product-review/handlers";
import { handleGetReconciliation } from "@/app/api/admin/reconciliation/handlers";
import { handleGetAdminRefunds } from "@/app/api/admin/refunds/handlers";
import { handleGetSettings } from "@/app/api/admin/settings/handlers";
import { handleGetAdminTeam } from "@/app/api/admin/team/handlers";
import { handleGetAdminVendors } from "@/app/api/admin/vendors/handlers";
import { handleGetAdminWaitlist } from "@/app/api/admin/waitlist/handlers";
import { createInMemoryAdminWaitlistStore } from "@/lib/admin/waitlist";
import { handleRequestEmailCode } from "@/app/api/auth/email-code/request/handlers";
import { handlePostCheckout } from "@/app/api/gifts/[username]/checkout/handlers";
import { handleGetGiftPage } from "@/app/api/gifts/[username]/handlers";
import { handleDeleteOwnerAccount } from "@/app/api/me/account/handlers";
import { handleGetOwnerHistory } from "@/app/api/me/history/handlers";
import { handlePostPaymentWebhook } from "@/app/api/webhooks/payments/handlers";
import type { AuthGuardDeps } from "@/lib/auth/guard";
import type { PackageDocument } from "@/lib/db/collections";
import type { FulfilmentStore } from "@/lib/fulfilment/service";
import type { VendorStore } from "@/lib/fulfilment/vendors";
import type { GiftStore } from "@/lib/gifting/store";
import { createFakePaymentProvider } from "@/lib/payments/fake";
import { createRateLimiter } from "@/lib/rate-limit";
import type { RecordsStore } from "@/lib/records/service";
import { DEFAULT_SETTINGS } from "@/lib/settings/schema";
import type { SettingsStore } from "@/lib/settings/service";

type MatrixRole =
  | "unauthenticated"
  | "user"
  | "location_admin_abuja"
  | "location_admin_lagos"
  | "root";

function guardForRole(role: MatrixRole): AuthGuardDeps {
  if (role === "unauthenticated") {
    return { getSession: async () => null };
  }
  const emailMap: Record<Exclude<MatrixRole, "unauthenticated">, string> = {
    user: "ada@example.com",
    location_admin_abuja: "abj@gumdrup.com",
    location_admin_lagos: "lag@gumdrup.com",
    root: "root@gumdrup.com",
  };
  const email = emailMap[role];
  return {
    getSession: async () => ({
      user: {
        id: `uid-${role}`,
        email,
        name: role,
        authProvider: role === "user" ? "email-code" : "google",
      },
    }),
    rootAdminEmails:
      role === "root" ? new Set([email]) : new Set(["root@gumdrup.com"]),
    assignmentLookup: {
      findActiveAssignmentByEmail: async () => {
        if (role === "location_admin_abuja") {
          return { cities: ["Abuja"], zones: [] };
        }
        if (role === "location_admin_lagos") {
          return { cities: ["Lagos"], zones: [] };
        }
        return null;
      },
    },
  };
}

describe("Phase 6 authorisation matrix across every role and location", () => {
  const abujaPkgId = new ObjectId();
  const now = new Date("2026-11-20T10:00:00.000Z");

  const abujaPkg: PackageDocument = {
    _id: abujaPkgId,
    userId: "user-ada",
    cycleStartDate: "2026-11-29",
    shipDate: "2026-11-27",
    giftingCutoffDate: "2026-11-22",
    city: "Abuja",
    citySlug: "abuja",
    zone: "Wuse II",
    status: "locked",
    fulfilmentStatus: "open",
    claimedByEmail: null,
    totalValueKobo: 320_000,
    createdAt: now,
    updatedAt: now,
  };

  const mockFulfilmentStore = {
    listPackages: async () => [abujaPkg],
    findPackageById: async (id: string) =>
      id === abujaPkgId.toHexString() ? abujaPkg : null,
    findProfileByUserId: async () => null,
    listPaidOrdersForPackage: async () => [],
    listPaidOrdersForPackages: async () => [],
    findPayableByPackageId: async () => null,
    listPayables: async () => [],
    listVendorsByIds: async () => [],
    insertAddressAccessLog: async () => {},
  } as unknown as FulfilmentStore;

  const mockVendorStore = {
    list: async () => [],
  } as unknown as VendorStore;

  const mockGiftStore = {
    listRefundDues: async () => [],
  } as unknown as GiftStore;

  const mockSettingsStore: SettingsStore = {
    readAll: async () =>
      Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value })),
    upsertMany: async () => {},
    insertAuditLogs: async () => {},
    listAuditLogs: async () => [],
  };

  const mockRecordsStore = {
    findProfileByUserId: async () => null,
    listPackagesForOwner: async () => [],
    listPaidOrdersForOwner: async () => [],
    deleteOwnerPersonalData: async () => {},
  } as unknown as RecordsStore;

  const endpoints: Array<{
    name: string;
    call: (role: MatrixRole) => Promise<number>;
    expected: Record<MatrixRole, number>;
  }> = [
    {
      name: "GET /api/admin/overview (root + support)",
      call: async (role) =>
        (
          await handleGetAdminOverview(new Request("http://localhost:3000/api/admin/overview"), {
            guard: guardForRole(role),
            load: async (isRoot, range) => ({
              isRoot,
              range,
              rangeStartDay: null,
              users: {
                totalUsers: 0,
                newUsers: 0,
                activeUsers24h: 0,
                openBasketsCount: 0,
                fundedBasketsCount: 0,
                openBasketsFundedSumKobo: 0,
                openBasketsTargetSumKobo: 0,
              },
              counts: {
                activeStores: 0,
                openStoreRequests: 0,
                photosToReview: 0,
                openPersonalShopper: 0,
                activePersonalShopper: 0,
                openRefunds: 0,
                completedRedemptions: 0,
                storesNeedingAction: 0,
              },
              financials: null,
              creditByStore: null,
              waitlist: null,
              paymentsTrend: null,
            }),
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 200,
        location_admin_lagos: 200,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/categories (root only)",
      call: async (role) =>
        (
          await handleGetAdminCategories({
            guard: guardForRole(role),
            categories: {
              store: {
                seedIfEmpty: async () => {},
                listAll: async () => [],
              } as never,
            },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 403,
        location_admin_lagos: 403,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/product-review (root + support)",
      call: async (role) =>
        (
          await handleGetProductReview({
            guard: guardForRole(role),
            load: async () => ({ filter: "photos" as const, products: [], nextCursor: null, counts: { photos: 0, hidden: 0, live: 0 }, stores: [], categories: [] }),
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 200,
        location_admin_lagos: 200,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/reconciliation (root only)",
      call: async (role) =>
        (
          await handleGetReconciliation({
            guard: guardForRole(role),
            load: async () => ({ stores: [], pendingAdjustments: [], tillSpendIssues: [] }),
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 403,
        location_admin_lagos: 403,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/settings (root only)",
      call: async (role) =>
        (
          await handleGetSettings({
            auth: guardForRole(role),
            settings: { store: mockSettingsStore, useCache: false },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 403,
        location_admin_lagos: 403,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/refunds (root only)",
      call: async (role) =>
        (
          await handleGetAdminRefunds(
            new Request("http://localhost:3000/api/admin/refunds"),
            { guard: guardForRole(role), store: mockGiftStore },
          )
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 403,
        location_admin_lagos: 403,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/team (root only)",
      call: async (role) =>
        (
          await handleGetAdminTeam({
            guard: guardForRole(role),
            team: {
              store: {
                listAll: async () => [],
                findByEmail: async () => null,
                upsert: async () => {
                  throw new Error("unused");
                },
              },
            },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 403,
        location_admin_lagos: 403,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/cities (root only)",
      call: async (role) =>
        (
          await handleGetAdminCities({
            guard: guardForRole(role),
            cities: {
              store: {
                listCities: async () => [],
                upsertCity: async () => {},
                listWaitlistEntries: async () => [],
                listWaitlistEmailsForCity: async () => [],
              },
            },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 403,
        location_admin_lagos: 403,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/waitlist (root only — waitlist emails)",
      call: async (role) =>
        (
          await handleGetAdminWaitlist(new Request("http://localhost:3000/api/admin/waitlist"), {
            guard: guardForRole(role),
            waitlist: {
              store: createInMemoryAdminWaitlistStore([]),
              cities: {
                store: {
                  listCities: async () => [],
                  upsertCity: async () => {},
                  listWaitlistEntries: async () => [],
                  listWaitlistEmailsForCity: async () => [],
                },
              },
            },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 403,
        location_admin_lagos: 403,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/payables (root only — decrypted bank details)",
      call: async (role) =>
        (
          await handleGetAdminPayables({
            guard: guardForRole(role),
            fulfilment: { store: mockFulfilmentStore },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 403,
        location_admin_lagos: 403,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/vendors (root + location_admin)",
      call: async (role) =>
        (
          await handleGetAdminVendors({
            guard: guardForRole(role),
            vendors: { store: mockVendorStore },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 200,
        location_admin_lagos: 200,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/packages (root + location_admin)",
      call: async (role) =>
        (
          await handleGetAdminPackages({
            guard: guardForRole(role),
            fulfilment: { store: mockFulfilmentStore },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 200,
        location_admin_lagos: 200,
        root: 200,
      },
    },
    {
      name: "GET /api/admin/packages/[abujaId] (location-scoped)",
      call: async (role) =>
        (
          await handleGetAdminPackageDetail(abujaPkgId.toHexString(), {
            guard: guardForRole(role),
            fulfilment: { store: mockFulfilmentStore },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 200,
        location_admin_lagos: 403, // Different city blocked!
        root: 200,
      },
    },
    {
      name: "GET /api/admin/earnings (root + location_admin)",
      call: async (role) =>
        (
          await handleGetAdminEarnings({
            guard: guardForRole(role),
            fulfilment: { store: mockFulfilmentStore },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 403,
        location_admin_abuja: 200,
        location_admin_lagos: 200,
        root: 200,
      },
    },
    {
      name: "GET /api/me/history (any signed-in user)",
      call: async (role) =>
        (
          await handleGetOwnerHistory({
            guard: guardForRole(role),
            records: { store: mockRecordsStore },
          })
        ).status,
      expected: {
        unauthenticated: 401,
        user: 200,
        location_admin_abuja: 200,
        location_admin_lagos: 200,
        root: 200,
      },
    },
    {
      name: "DELETE /api/me/account (any signed-in user with confirm)",
      call: async (role) =>
        (
          await handleDeleteOwnerAccount(
            new Request("http://localhost:3000/api/me/account", {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ confirm: "DELETE" }),
            }),
            {
              guard: guardForRole(role),
              records: { store: mockRecordsStore },
            },
          )
        ).status,
      expected: {
        unauthenticated: 401,
        user: 200,
        location_admin_abuja: 200,
        location_admin_lagos: 200,
        root: 200,
      },
    },
  ];

  const roles: MatrixRole[] = [
    "unauthenticated",
    "user",
    "location_admin_abuja",
    "location_admin_lagos",
    "root",
  ];

  it.each(endpoints)("$name enforces role & location rules", async ({ call, expected }) => {
    for (const role of roles) {
      const status = await call(role);
      expect(status, `role=${role}`).toBe(expected[role]);
    }
  });
});

describe("Phase 6 rate limiting across lookup, sign-in, checkout, and webhooks", () => {
  it("rate limits username lookups, sign-in, checkout, and webhooks with HTTP 429 + Retry-After", async () => {
    const headers = { "x-forwarded-for": "198.51.100.42" };

    // 1. Username lookup
    const lookupLim = createRateLimiter({ limit: 1, windowMs: 60_000 });
    const mockLookupStore = {
      findProfileByUsername: async () => null,
      findRedirect: async () => null,
    } as unknown as GiftStore;
    const g1 = await handleGetGiftPage(
      "unknown",
      new Request("http://localhost:3000/api/gifts/unknown", { headers }),
      { deps: { store: mockLookupStore }, limiter: lookupLim },
    );
    const g2 = await handleGetGiftPage(
      "unknown",
      new Request("http://localhost:3000/api/gifts/unknown", { headers }),
      { deps: { store: mockLookupStore }, limiter: lookupLim },
    );
    expect(g1.status).toBe(404);
    expect(g2.status).toBe(429);
    expect(g2.headers.get("Retry-After")).toBeTruthy();

    // 2. Sign-in email code request
    const signInLim = createRateLimiter({ limit: 1, windowMs: 60_000 });
    const s1 = await handleRequestEmailCode(
      new Request("http://localhost:3000/api/auth/email-code/request", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "nobody@example.com" }),
      }),
      {
        limiter: signInLim,
        checkExistingAccount: async () => false,
      },
    );
    const s2 = await handleRequestEmailCode(
      new Request("http://localhost:3000/api/auth/email-code/request", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "nobody@example.com" }),
      }),
      {
        limiter: signInLim,
        checkExistingAccount: async () => false,
      },
    );
    expect(s1.status).toBe(403);
    expect(s2.status).toBe(429);

    // 3. Checkout
    const checkoutLim = createRateLimiter({ limit: 1, windowMs: 60_000 });
    const c1 = await handlePostCheckout(
      "ada",
      new Request("http://localhost:3000/api/gifts/ada/checkout", {
        method: "POST",
        headers,
      }),
      { limiter: checkoutLim },
    );
    const c2 = await handlePostCheckout(
      "ada",
      new Request("http://localhost:3000/api/gifts/ada/checkout", {
        method: "POST",
        headers,
      }),
      { limiter: checkoutLim },
    );
    expect(c1.status).toBe(400);
    expect(c2.status).toBe(429);

    // 4. Webhooks
    const webhookLim = createRateLimiter({ limit: 1, windowMs: 60_000 });
    const provider = createFakePaymentProvider({ secret: "test" });
    const w1 = await handlePostPaymentWebhook(
      new Request("http://localhost:3000/api/webhooks/payments", {
        method: "POST",
        headers,
        body: "{}",
      }),
      { provider, limiter: webhookLim },
    );
    const w2 = await handlePostPaymentWebhook(
      new Request("http://localhost:3000/api/webhooks/payments", {
        method: "POST",
        headers,
        body: "{}",
      }),
      { provider, limiter: webhookLim },
    );
    expect(w1.status).toBe(401);
    expect(w2.status).toBe(429);
  });
});
