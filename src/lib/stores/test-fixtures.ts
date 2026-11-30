import { ObjectId } from "mongodb";
import type { PartnerStoreDocument, SubaccountStatus } from "@/lib/db/collections";

/** Builds an active, selectable store document for tests (verified subaccount by default). */
export function buildActiveStore(
  overrides: Partial<Omit<PartnerStoreDocument, "location">> & {
    lat?: number;
    lng?: number;
    subaccountStatus?: SubaccountStatus;
  } = {},
): PartnerStoreDocument {
  const now = new Date("2026-11-01T00:00:00Z");
  const { lat = 9.0765, lng = 7.4828, ...rest } = overrides;
  const name = rest.name ?? "H-Medix";
  return {
    _id: new ObjectId(),
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    placeId: `place-${name}`,
    name,
    branchName: "",
    city: "Abuja",
    citySlug: "abuja",
    area: "Wuse II",
    countryCode: "NG",
    formattedAddress: "Wuse II, Abuja",
    location: { type: "Point", coordinates: [lng, lat] },
    phone: "+2348011112222",
    whatsappPhone: "+2348011112222",
    managerEmail: "manager@store.example",
    staffEmails: ["manager@store.example"],
    bankDetailsEncrypted: "v1:fake",
    bankCode: "058",
    bankName: "GTBank",
    bankLast4: "6789",
    maxProductSlotsOverride: null,
    offersDelivery: true,
    maxDeliveryRadiusKm: null,
    status: "active",
    active: true,
    subaccountCode: "RS_TESTSTORE",
    subaccountStatus: "verified",
    resolvedAccountName: `${name} Ltd`,
    nameMatch: true,
    createdAt: now,
    updatedAt: now,
    ...rest,
  };
}

/** Inserts an active store into an in-memory repository synchronously and returns `{ id, doc }`. */
export function seedActiveStore(
  repo: { stores: PartnerStoreDocument[] },
  overrides: Parameters<typeof buildActiveStore>[0] = {},
): { id: string; doc: PartnerStoreDocument } {
  const doc = buildActiveStore(overrides);
  repo.stores.push(doc);
  return { id: doc._id!.toHexString(), doc };
}
