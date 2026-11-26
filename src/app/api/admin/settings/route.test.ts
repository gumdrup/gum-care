import { describe, expect, it } from "vitest";
import {
  handleGetSettings,
  handlePatchSettings,
} from "./handlers";
import { runSaveSettingsAction } from "@/lib/settings/action-handler";
import type { AuthGuardDeps } from "@/lib/auth/guard";
import type { SettingsAuditEntry, SettingsStore } from "@/lib/settings/service";

function createTestStore() {
  const map = new Map<string, unknown>();
  const logs: SettingsAuditEntry[] = [];
  const store: SettingsStore = {
    async readAll() {
      return Array.from(map.entries()).map(([key, value]) => ({ key, value }));
    },
    async upsertMany(entries) {
      for (const entry of entries) {
        map.set(entry.key, structuredClone(entry.value));
      }
    },
    async insertAuditLogs(entries) {
      for (const entry of entries) {
        logs.unshift({ id: `log-${logs.length + 1}`, ...structuredClone(entry) });
      }
    },
    async listAuditLogs(limit) {
      return logs.slice(0, limit);
    },
  };
  return { store, logs };
}

const rootDeps: AuthGuardDeps = {
  getSession: async () => ({
    user: {
      id: "root-id",
      email: "root@gumdrup.com",
      name: "Root",
      authProvider: "google",
    },
  }),
  rootAdminEmails: new Set(["root@gumdrup.com"]),
  assignmentLookup: { async findActiveAssignmentByEmail() { return null; } },
};

const nonRootUserDeps: AuthGuardDeps = {
  getSession: async () => ({
    user: {
      id: "user-id",
      email: "ada@example.com",
      name: "Ada",
      authProvider: "google",
    },
  }),
  rootAdminEmails: new Set(["root@gumdrup.com"]),
  assignmentLookup: { async findActiveAssignmentByEmail() { return null; } },
};

const locationAdminDeps: AuthGuardDeps = {
  getSession: async () => ({
    user: {
      id: "loc-id",
      email: "abuja@gumdrup.com",
      name: "Abuja Admin",
      authProvider: "google",
    },
  }),
  rootAdminEmails: new Set(["root@gumdrup.com"]),
  assignmentLookup: {
    async findActiveAssignmentByEmail() {
      return { cities: ["Abuja"], zones: [] };
    },
  },
};

describe("/api/admin/settings route & server action authorisation and validation", () => {
  it("returns 401 for unauthenticated requests", async () => {
    const { store } = createTestStore();
    const res = await handleGetSettings({
      auth: { ...rootDeps, getSession: async () => null },
      settings: { store },
    });
    expect(res.status).toBe(401);
  });

  it("returns 403 for non-root users and location admins on GET, PATCH, and Server Action", async () => {
    const { store } = createTestStore();

    for (const auth of [nonRootUserDeps, locationAdminDeps]) {
      const getRes = await handleGetSettings({ auth, settings: { store } });
      expect(getRes.status).toBe(403);

      const patchReq = new Request("http://localhost/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemsPerBasket: 5 }),
      });
      const patchRes = await handlePatchSettings(patchReq, {
        auth,
        settings: { store },
      });
      expect(patchRes.status).toBe(403);

      const actionRes = await runSaveSettingsAction(
        { itemsPerBasket: 5 },
        { auth, settings: { store } },
      );
      expect(actionRes).toMatchObject({ ok: false, status: 403 });
    }
  });

  it("allows root Google session to update settings and rejects invalid values with 400", async () => {
    const { store, logs } = createTestStore();

    // Reject invalid rate > 100%
    const badRateReq = new Request("http://localhost/api/admin/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serviceFeeTiers: {
          firstTierLimitKobo: 500_000,
          firstTierRatePercent: 150,
          aboveTierRatePercent: 25,
          roundingStepKobo: 5_000,
        },
      }),
    });
    const badRateRes = await handlePatchSettings(badRateReq, {
      auth: rootDeps,
      settings: { store },
    });
    expect(badRateRes.status).toBe(400);

    // Reject basket size < 1
    const badBasketRes = await runSaveSettingsAction(
      { itemsPerBasket: 0 },
      { auth: rootDeps, settings: { store } },
    );
    expect(badBasketRes).toMatchObject({ ok: false, status: 400 });

    // Valid update succeeds and records audit log
    const validReq = new Request("http://localhost/api/admin/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemsPerBasket: 7 }),
    });
    const validRes = await handlePatchSettings(validReq, {
      auth: rootDeps,
      settings: { store },
    });
    expect(validRes.status).toBe(200);
    const body = (await validRes.json()) as {
      settings: { itemsPerBasket: number };
      changedKeys: string[];
    };
    expect(body.settings.itemsPerBasket).toBe(7);
    expect(body.changedKeys).toEqual(["itemsPerBasket"]);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.actorEmail).toBe("root@gumdrup.com");
  });
});
