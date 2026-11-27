import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { RefundDueDocument, RefundDueStatus } from "@/lib/db/collections";
import type { GiftStore } from "@/lib/gifting/store";
import {
  handleGetAdminRefunds,
  handlePatchAdminRefund,
  type AdminRefundsHandlerDeps,
} from "./handlers";

function makeStore(initial: RefundDueDocument[]): GiftStore {
  const list = initial.map((item) => ({ ...item }));
  return {
    listRefundDues: async (status?: RefundDueStatus) =>
      list.filter((item) => (status ? item.status === status : true)),
    resolveRefundDue: async (
      id: string,
      status: Exclude<RefundDueStatus, "due">,
      now: Date,
      note: string | null,
    ) => {
      const found = list.find(
        (item) => item._id?.toHexString() === id && item.status === "due",
      );
      if (!found) return false;
      found.status = status;
      found.resolvedAt = now;
      found.note = note;
      return true;
    },
  } as unknown as GiftStore;
}

function makeDeps(role: "root" | "location_admin" | "user" | null, store: GiftStore): AdminRefundsHandlerDeps {
  return {
    store,
    guard: {
      getSession: async () =>
        role
          ? {
              user: {
                id: "actor-1",
                email: "actor@example.com",
                name: "Actor",
                authProvider: "google",
              },
            }
          : null,
      rootAdminEmails: role === "root" ? new Set(["actor@example.com"]) : new Set(),
      assignmentLookup: {
        findActiveAssignmentByEmail: async () =>
          role === "location_admin"
            ? { cities: ["lagos"], zones: [] }
            : null,
      },
    },
    now: () => new Date("2026-11-12T12:00:00.000Z"),
  };
}

describe("admin refunds API", () => {
  const dueId = new ObjectId();
  const sampleDue: RefundDueDocument = {
    _id: dueId,
    orderId: "order-1",
    reference: "ord_ref_1",
    productId: "prod-1",
    productName: "Organic Cotton Pads",
    kind: "item_unavailable",
    amountKobo: 415_000,
    giverEmail: "giver@example.com",
    status: "due",
    note: null,
    createdAt: new Date("2026-11-11T10:00:00.000Z"),
    resolvedAt: null,
  };

  it("blocks unauthenticated and non-root callers with 401/403", async () => {
    const store = makeStore([sampleDue]);

    const unauth = await handleGetAdminRefunds(
      new Request("http://localhost:3000/api/admin/refunds"),
      makeDeps(null, store),
    );
    expect(unauth.status).toBe(401);

    const regular = await handleGetAdminRefunds(
      new Request("http://localhost:3000/api/admin/refunds"),
      makeDeps("user", store),
    );
    expect(regular.status).toBe(403);

    const locAdmin = await handlePatchAdminRefund(
      new Request("http://localhost:3000/api/admin/refunds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: dueId.toHexString(), status: "refunded" }),
      }),
      makeDeps("location_admin", store),
    );
    expect(locAdmin.status).toBe(403);
  });

  it("allows root admin to list and resolve refund dues", async () => {
    const store = makeStore([sampleDue]);
    const deps = makeDeps("root", store);

    const listRes = await handleGetAdminRefunds(
      new Request("http://localhost:3000/api/admin/refunds?status=due"),
      deps,
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.refunds).toHaveLength(1);
    expect(listBody.refunds[0].amountKobo).toBe(415_000);

    const patchRes = await handlePatchAdminRefund(
      new Request("http://localhost:3000/api/admin/refunds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: dueId.toHexString(),
          status: "refunded",
          note: "Refunded via bank transfer",
        }),
      }),
      deps,
    );
    expect(patchRes.status).toBe(200);

    // Resolving a second time returns 404.
    const repeatRes = await handlePatchAdminRefund(
      new Request("http://localhost:3000/api/admin/refunds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: dueId.toHexString(), status: "refunded" }),
      }),
      deps,
    );
    expect(repeatRes.status).toBe(404);
  });
});
