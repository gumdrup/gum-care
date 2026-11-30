import { describe, expect, it } from "vitest";
import type { AuthGuardDeps } from "@/lib/auth/guard";
import { handleGetAdminOverview } from "./handlers";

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

describe("GET /api/admin/overview", () => {
  it("asks the loader for financials only when the caller is root", async () => {
    const asked: boolean[] = [];
    const load = async (isRoot: boolean) => {
      asked.push(isRoot);
      return { isRoot } as never;
    };
    await handleGetAdminOverview({ guard: guard("location_admin"), load });
    await handleGetAdminOverview({ guard: guard("root"), load });
    expect(asked).toEqual([false, true]);
  });
});
