import { describe, expect, it } from "vitest";
import type { AuthGuardDeps } from "@/lib/auth/guard";
import { handlePostProductReview, productReviewActionSchema } from "./handlers";

function guard(role: "root" | "location_admin"): AuthGuardDeps {
  return {
    getSession: async () => ({
      user: { id: "actor-1", email: "actor@example.com", name: "Actor", authProvider: "google" },
    }),
    rootAdminEmails: role === "root" ? new Set(["actor@example.com"]) : new Set(),
    assignmentLookup: {
      findActiveAssignmentByEmail: async () => (role === "location_admin" ? { cities: ["abuja"], zones: [] } : null),
    },
  } as AuthGuardDeps;
}

const post = (body: unknown) =>
  new Request("http://localhost:3000/api/admin/product-review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("POST /api/admin/product-review", () => {
  it("refuses support staff adding a product for a store", async () => {
    const res = await handlePostProductReview(post({ action: "add_for_store", product: {} }), {
      guard: guard("location_admin"),
      load: async () => ({ filter: "photos" as const, products: [], nextCursor: null, counts: { photos: 0, hidden: 0, live: 0 }, stores: [], categories: [] }),
    });
    expect(res.status).toBe(403);
  });

  it("rejects malformed actions before touching the database", async () => {
    const res = await handlePostProductReview(post({ action: "photo", productId: "p1", decision: "maybe" }), {
      guard: guard("root"),
    });
    expect(res.status).toBe(400);
    expect(productReviewActionSchema.safeParse({ action: "delete", productId: "p1" }).success).toBe(false);
    // The approval step is gone.
    expect(productReviewActionSchema.safeParse({ action: "review", productId: "p1", decision: "approved" }).success).toBe(false);
    expect(productReviewActionSchema.safeParse({ action: "set_hidden", productId: "p1", hidden: true }).success).toBe(true);
  });
});
