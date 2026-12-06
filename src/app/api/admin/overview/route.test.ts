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
    const request = () => new Request("http://localhost:3000/api/admin/overview");
    await handleGetAdminOverview(request(), { guard: guard("location_admin"), load });
    await handleGetAdminOverview(request(), { guard: guard("root"), load });
    expect(asked).toEqual([false, true]);
  });

  it("passes a valid range through and falls back to 30 days otherwise", async () => {
    const ranges: string[] = [];
    const load = async (_isRoot: boolean, range: string) => {
      ranges.push(range);
      return {} as never;
    };
    for (const q of ["?range=7d", "?range=all", "?range=bogus", ""]) {
      await handleGetAdminOverview(new Request(`http://localhost:3000/api/admin/overview${q}`), {
        guard: guard("root"),
        load,
      });
    }
    expect(ranges).toEqual(["7d", "all", "30d", "30d"]);
  });
});
