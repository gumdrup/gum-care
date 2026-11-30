import { ObjectId } from "mongodb";
import type { PartnerStoreDocument, StoreRequestDocument } from "@/lib/db/collections";
import type { PartnerStoreRepository } from "./service";

/** In-memory PartnerStoreRepository for tests, with the same conditional-claim semantics as Mongo. */
export function createInMemoryPartnerStoreRepository(): PartnerStoreRepository & {
  stores: PartnerStoreDocument[];
  requests: StoreRequestDocument[];
} {
  const stores: PartnerStoreDocument[] = [];
  const requests: StoreRequestDocument[] = [];
  const byId = (id: string) => stores.findIndex((s) => s._id?.toHexString() === id);

  return {
    stores,
    requests,
    async listAll() {
      return [...stores];
    },
    async findById(id) {
      const i = byId(id);
      return i >= 0 ? stores[i]! : null;
    },
    async findByStaffEmail(email) {
      return stores.filter((s) => s.active && (s.managerEmail === email || s.staffEmails.includes(email)));
    },
    async findManagedByEmail(email) {
      return stores.filter((s) => s.managerEmail === email && s.status !== "disabled");
    },
    async insert(doc) {
      const inserted = { ...doc, _id: new ObjectId() };
      stores.push(inserted);
      return inserted;
    },
    async update(id, patch) {
      const i = byId(id);
      if (i < 0) return null;
      stores[i] = { ...stores[i]!, ...patch };
      return stores[i]!;
    },
    async listInvited() {
      return stores.filter((s) => s.status === "invited");
    },
    async claimSetupReminder(id, slot, now, markStalled) {
      const i = byId(id);
      if (i < 0) return false;
      const doc = stores[i]!;
      const reminders = doc.setupReminders ?? { firstSentAt: null, secondSentAt: null };
      const current = slot === "first" ? reminders.firstSentAt : reminders.secondSentAt;
      if (doc.status !== "invited" || current) return false;
      stores[i] = {
        ...doc,
        setupReminders: { ...reminders, [slot === "first" ? "firstSentAt" : "secondSentAt"]: now },
        ...(markStalled ? { setupStalledAt: now } : {}),
        updatedAt: now,
      };
      return true;
    },
    async insertStoreRequest(doc) {
      requests.push({ ...doc, _id: new ObjectId() });
    },
    async listStoreRequests(status) {
      return status ? requests.filter((r) => r.status === status) : [...requests];
    },
    async resolveStoreRequestGroup(target, status, now) {
      let count = 0;
      for (const r of requests) {
        const matches = target.placeId
          ? r.placeId === target.placeId
          : r.storeNameNormalized === target.storeNameNormalized && r.areaNormalized === target.areaNormalized;
        if (matches && r.status === "open") {
          r.status = status;
          r.resolvedAt = now;
          count += 1;
        }
      }
      return count;
    },
  };
}
