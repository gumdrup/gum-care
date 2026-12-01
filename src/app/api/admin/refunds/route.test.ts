import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { RefundDueDocument, RefundDueStatus } from "@/lib/db/collections";
import type { GiftStore } from "@/lib/gifting/store";
import { createInMemoryAuditLogStore } from "@/lib/audit/log";
import { createInMemoryStoreCreditStore, recordPaymentCredit } from "@/lib/credits/ledger";
import { createMemoryGiftStore } from "@/lib/gifting/in-memory";
import { buildPaidOrder } from "@/lib/gifting/test-fixtures";
import {
  handleGetAdminRefunds,
  handlePatchAdminRefund,
  handlePostManualRefund,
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
    productId: "",
    productName: "Payment amount mismatch",
    kind: "amount_mismatch",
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

  it("root records a manual refund as a negative ledger adjustment with a note, never below zero", async () => {
    const order = buildPaidOrder({ reference: "ord_refund", ownerUserId: "her", storeId: "store1", packageId: "cycle1" });
    const { store } = createMemoryGiftStore({ orders: [order] });
    const ledger = createInMemoryStoreCreditStore();
    const audit = createInMemoryAuditLogStore();
    await recordPaymentCredit(
      { recipientId: "her", storeId: "store1", cycleId: "cycle1", kind: "goods", amountKobo: 1_000_000, orderId: "o1" },
      { store: ledger },
    );
    const post = (role: "root" | "user", body: unknown) =>
      handlePostManualRefund(
        new Request("http://localhost:3000/api/admin/refunds", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        { ...makeDeps(role, store), refund: { creditsDeps: { store: ledger }, audit } },
      );

    expect((await post("user", { orderReference: "ord_refund", kind: "goods", amountKobo: 1, note: "nope" })).status).toBe(403);

    const res = await post("root", { orderReference: "ord_refund", kind: "goods", amountKobo: 400_000, note: "Item faulty, store refunded cash" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ balanceAfterKobo: 600_000 });
    expect(ledger.entries.at(-1)).toMatchObject({ type: "adjustment", amountKobo: -400_000, note: "Item faulty, store refunded cash" });
    expect(audit.entries.at(-1)).toMatchObject({ action: "credit.manual_refund", note: "Item faulty, store refunded cash" });

    const over = await post("root", { orderReference: "ord_refund", kind: "goods", amountKobo: 700_000, note: "Too much" });
    expect(over.status).toBe(409);
  });
});

describe("admin refunds paging", () => {
  const entry = (status: RefundDueStatus, minutes: number): RefundDueDocument => ({
    _id: new ObjectId(),
    orderId: `order-${minutes}`,
    reference: `ref-${minutes}`,
    productId: "",
    productName: "Payment amount mismatch",
    kind: "amount_mismatch",
    amountKobo: 1000,
    giverEmail: "g@example.com",
    status,
    note: null,
    createdAt: new Date(Date.UTC(2026, 10, 1) + minutes * 60_000),
    resolvedAt: null,
  });

  it("filters by status on the server, so an old due refund is never hidden behind newer ones", async () => {
    const list = [entry("due", 0), ...Array.from({ length: 400 }, (_, i) => entry("refunded", i + 1))];
    const res = await handleGetAdminRefunds(
      new Request("http://localhost/api/admin/refunds?status=due"),
      makeDeps("root", makeStore(list)),
    );
    const body = (await res.json()) as { refunds: Array<{ reference: string }>; nextCursor: string | null };
    expect(body.refunds.map((r) => r.reference)).toEqual(["ref-0"]);
    expect(body.nextCursor).toBeNull();
  });

  it("returns 25 at a time with a cursor for the next page", async () => {
    const list = Array.from({ length: 30 }, (_, i) => entry("refunded", i));
    const deps = makeDeps("root", makeStore(list));
    const first = (await (await handleGetAdminRefunds(new Request("http://localhost/api/admin/refunds"), deps)).json()) as {
      refunds: unknown[];
      nextCursor: string;
    };
    expect(first.refunds).toHaveLength(25);
    const second = (await (
      await handleGetAdminRefunds(
        new Request(`http://localhost/api/admin/refunds?cursor=${encodeURIComponent(first.nextCursor)}`),
        deps,
      )
    ).json()) as { refunds: unknown[]; nextCursor: string | null };
    expect(second.refunds).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
  });
});
