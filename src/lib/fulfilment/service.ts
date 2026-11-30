import { ObjectId, type Filter } from "mongodb";
import { z } from "zod";
import type { AuthenticatedActor } from "@/lib/auth/guard";
import { makeBrandSupplyKey } from "@/lib/catalogue/brands";
import {
  decryptBankDetails,
  type VendorBankDetails,
} from "@/lib/crypto/field-encryption";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type AddressAccessLogDocument,
  type AdminAssignmentDocument,
  type FulfilmentStatus,
  type OrderDocument,
  type PackageDocument,
  type PrivateAddress,
  type RecipientProfileDocument,
  type VendorDocument,
  type VendorPayableDocument,
  type VendorPayableLine,
} from "@/lib/db/collections";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";
import type { AppSettings } from "@/lib/settings/schema";
import {
  buildAdminPackageQueueFilter,
  canActorClaimPackage,
  canActorManageClaimedPackage,
  canActorSeePackage,
  canActorViewPackageAddress,
} from "./authz";
import { FulfilmentError } from "./vendors";

export interface FulfilmentStore {
  listPackages(filter: Filter<PackageDocument>): Promise<PackageDocument[]>;
  findPackageById(id: string): Promise<PackageDocument | null>;
  /** Single atomic conditional update: only succeeds when fulfilmentStatus is "open". */
  claimPackageAtomic(params: {
    packageId: string;
    adminEmail: string;
    commissionKobo: number;
    now: Date;
  }): Promise<PackageDocument | null>;
  updatePackage(
    packageId: string,
    patch: Partial<PackageDocument>,
  ): Promise<PackageDocument | null>;

  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  listPaidOrdersForPackage(packageId: string): Promise<OrderDocument[]>;
  listPaidOrdersForPackages(packageIds: string[]): Promise<OrderDocument[]>;

  findAdminAssignment(emailNormalized: string): Promise<AdminAssignmentDocument | null>;
  findVendorById(vendorId: string): Promise<VendorDocument | null>;
  listVendorsByIds(vendorIds: string[]): Promise<VendorDocument[]>;

  upsertPayable(doc: VendorPayableDocument): Promise<VendorPayableDocument>;
  findPayableByPackageId(packageId: string): Promise<VendorPayableDocument | null>;
  findPayableById(payableId: string): Promise<VendorPayableDocument | null>;
  listPayables(status?: "unpaid" | "paid"): Promise<VendorPayableDocument[]>;
  markPayablePaidAtomic(params: {
    payableId: string;
    paymentReference: string;
    paidByEmail: string;
    now: Date;
  }): Promise<VendorPayableDocument | null>;

  insertAddressAccessLog(entry: AddressAccessLogDocument): Promise<void>;
  listAddressAccessLogs(packageId: string): Promise<AddressAccessLogDocument[]>;
}

export function createMongoFulfilmentStore(): FulfilmentStore {
  return {
    async listPackages(filter) {
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages
        .find(filter)
        .sort({ shipDate: 1, updatedAt: -1 })
        .limit(300)
        .toArray();
    },

    async findPackageById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOne({ _id: new ObjectId(id) });
    },

    async claimPackageAtomic({ packageId, adminEmail, commissionKobo, now }) {
      if (!ObjectId.isValid(packageId)) return null;
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOneAndUpdate(
        {
          _id: new ObjectId(packageId),
          fulfilmentStatus: "open",
        },
        {
          $set: {
            fulfilmentStatus: "claimed",
            claimedByEmail: adminEmail.toLowerCase(),
            claimedAt: now,
            commissionKobo,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async updatePackage(packageId, patch) {
      if (!ObjectId.isValid(packageId)) return null;
      const db = await getDb();
      const { packages } = getCollections(db);
      return packages.findOneAndUpdate(
        { _id: new ObjectId(packageId) },
        { $set: patch },
        { returnDocument: "after" },
      );
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      const { recipientProfiles } = getCollections(db);
      return recipientProfiles.findOne({ userId });
    },

    async listPaidOrdersForPackage(packageId) {
      const db = await getDb();
      const { orders } = getCollections(db);
      return orders.find({ packageId, status: "paid" }).toArray();
    },

    async listPaidOrdersForPackages(packageIds) {
      if (packageIds.length === 0) return [];
      const db = await getDb();
      const { orders } = getCollections(db);
      return orders
        .find({ packageId: { $in: packageIds }, status: "paid" })
        .toArray();
    },

    async findAdminAssignment(emailNormalized) {
      const db = await getDb();
      const { adminAssignments } = getCollections(db);
      return adminAssignments.findOne({ emailNormalized });
    },

    async findVendorById(vendorId) {
      if (!ObjectId.isValid(vendorId)) return null;
      const db = await getDb();
      const { vendors } = getCollections(db);
      return vendors.findOne({ _id: new ObjectId(vendorId) });
    },

    async listVendorsByIds(vendorIds) {
      const objectIds = vendorIds
        .filter((id) => ObjectId.isValid(id))
        .map((id) => new ObjectId(id));
      if (objectIds.length === 0) return [];
      const db = await getDb();
      const { vendors } = getCollections(db);
      return vendors.find({ _id: { $in: objectIds } }).toArray();
    },

    async upsertPayable(doc) {
      const db = await getDb();
      const { vendorPayables } = getCollections(db);
      const updated = await vendorPayables.findOneAndUpdate(
        { packageId: doc.packageId, status: "unpaid" },
        {
          $set: {
            vendorId: doc.vendorId,
            vendorName: doc.vendorName,
            city: doc.city,
            citySlug: doc.citySlug,
            ownerAdminEmail: doc.ownerAdminEmail,
            lines: doc.lines,
            totalCostKobo: doc.totalCostKobo,
            updatedAt: doc.updatedAt,
          },
          $setOnInsert: {
            packageId: doc.packageId,
            status: "unpaid",
            paymentReference: null,
            paidByEmail: null,
            paidAt: null,
            createdAt: doc.createdAt,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (!updated) throw new Error("Failed to save vendor payable.");
      return updated;
    },

    async findPayableByPackageId(packageId) {
      const db = await getDb();
      const { vendorPayables } = getCollections(db);
      return vendorPayables.findOne({ packageId });
    },

    async findPayableById(payableId) {
      if (!ObjectId.isValid(payableId)) return null;
      const db = await getDb();
      const { vendorPayables } = getCollections(db);
      return vendorPayables.findOne({ _id: new ObjectId(payableId) });
    },

    async listPayables(status) {
      const db = await getDb();
      const { vendorPayables } = getCollections(db);
      return vendorPayables
        .find(status ? { status } : {})
        .sort({ status: -1, createdAt: -1 })
        .limit(400)
        .toArray();
    },

    async markPayablePaidAtomic({ payableId, paymentReference, paidByEmail, now }) {
      if (!ObjectId.isValid(payableId)) return null;
      const db = await getDb();
      const { vendorPayables } = getCollections(db);
      return vendorPayables.findOneAndUpdate(
        { _id: new ObjectId(payableId), status: "unpaid" },
        {
          $set: {
            status: "paid",
            paymentReference,
            paidByEmail: paidByEmail.toLowerCase(),
            paidAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async insertAddressAccessLog(entry) {
      const db = await getDb();
      const { addressAccessLogs } = getCollections(db);
      await addressAccessLogs.insertOne(entry);
    },

    async listAddressAccessLogs(packageId) {
      const db = await getDb();
      const { addressAccessLogs } = getCollections(db);
      return addressAccessLogs
        .find({ packageId })
        .sort({ viewedAt: -1 })
        .limit(100)
        .toArray();
    },
  };
}

export interface FulfilmentServiceDeps {
  store?: FulfilmentStore;
  settingsDeps?: SettingsServiceDeps;
  encryptionKey?: string;
  now?: () => Date;
}

export interface PackageQueueItemDto {
  id: string;
  city: string;
  citySlug: string;
  zone: string;
  shipDate: string;
  fulfilmentStatus: FulfilmentStatus;
  itemCount: number;
  claimedByEmail: string | null;
  vendorName: string | null;
  effectiveCommissionKobo: number | null;
  canClaim: boolean;
}

export interface PackageOrderLineSummary {
  productId: string;
  brandId?: string | null;
  name: string;
  quantity: number;
}

export interface PackageDetailDto {
  id: string;
  city: string;
  citySlug: string;
  zone: string;
  shipDate: string;
  fulfilmentStatus: FulfilmentStatus;
  claimedByEmail: string | null;
  claimedAt: string | null;
  vendorId: string | null;
  vendorName: string | null;
  payableStatus: "unpaid" | "paid" | null;
  payableTotalCostKobo: number | null;
  effectiveCommissionKobo: number | null;
  commissionOverrideKobo: number | null;
  failureReason: string | null;
  packagingOptionName: string | null;
  packagingImageUrl: string | null;
  items: PackageOrderLineSummary[];
  /** Legacy field kept empty now that customizable notes are removed. */
  notes: string[];
  /** Only populated after claiming and before Delivered (or for root). */
  deliveryAccess: {
    visible: boolean;
    recipientName: string | null;
    recipientPhone: string | null;
    address: PrivateAddress | null;
  };
  whatsappOrderUrl: string | null;
  canClaim: boolean;
  canManage: boolean;
}

export function effectiveCommissionKoboOf(pkg: PackageDocument): number {
  if (typeof pkg.commissionOverrideKobo === "number") {
    return pkg.commissionOverrideKobo;
  }
  if (typeof pkg.commissionKobo === "number") {
    return pkg.commissionKobo;
  }
  return 0;
}

export function computeDefaultCommissionKobo(params: {
  adminAssignment: AdminAssignmentDocument | null;
  settings: AppSettings;
  packageServiceFeeKobo: number;
}): number {
  if (typeof params.adminAssignment?.defaultCommissionKobo === "number") {
    return params.adminAssignment.defaultCommissionKobo;
  }
  const setting = params.settings.defaultAdminCommission;
  if (setting.mode === "percentage") {
    return Math.round(
      (params.packageServiceFeeKobo * setting.percentageOfServiceFee) / 100,
    );
  }
  return setting.flatAmountKobo;
}

function aggregateGiftedItems(
  packageId: string,
  orders: OrderDocument[],
): { items: PackageOrderLineSummary[]; notes: string[]; serviceFeeKobo: number; deliveryFeeKobo: number } {
  const byProduct = new Map<string, PackageOrderLineSummary>();
  const notes: string[] = [];
  let serviceFeeKobo = 0;
  let deliveryFeeKobo = 0;

  for (const order of orders) {
    if (order.status !== "paid") continue;
    let hasShippedLine = false;
    for (const line of order.lines) {
      if (
        line.packageId === packageId &&
        line.status === "gifted"
      ) {
        hasShippedLine = true;
        serviceFeeKobo +=
          order.itemSubtotalKobo > 0
            ? Math.round((order.serviceChargeKobo * line.priceKobo) / order.itemSubtotalKobo)
            : 0;
        const aggKey = makeBrandSupplyKey(line.productId, line.brandId);
        const existing = byProduct.get(aggKey);
        if (existing) {
          existing.quantity += 1;
        } else {
          byProduct.set(aggKey, {
            productId: line.productId,
            brandId: line.brandId ?? null,
            name: line.name,
            quantity: 1,
          });
        }
      }
    }
    if (hasShippedLine) {
      if (order.deliveryIncluded) {
        deliveryFeeKobo += order.lineBreakdown.deliveryCostKobo;
      }
      if (order.giver.note && order.giver.note.trim().length > 0) {
        notes.push(order.giver.note.trim());
      }
    }
  }

  return {
    items: Array.from(byProduct.values()),
    notes,
    serviceFeeKobo,
    deliveryFeeKobo,
  };
}

export function buildVendorWhatsAppOrderUrl(params: {
  vendorPhone: string;
  vendorName: string;
  packageId: string;
  shipDate: string;
  packagingOptionName?: string | null;
  items: PackageOrderLineSummary[];
  notes: string[];
  recipientName: string | null;
  recipientPhone: string | null;
  address: PrivateAddress | null;
}): string {
  const digits = params.vendorPhone.replace(/\D/g, "");
  const itemLines = params.items.map(
    (item) => `- ${item.name} x${item.quantity}`,
  );
  const addressParts = params.address
    ? [
        params.address.street,
        params.address.area,
        params.address.landmark ? `Landmark: ${params.address.landmark}` : null,
        params.address.deliveryNote ? `Note: ${params.address.deliveryNote}` : null,
      ].filter(Boolean)
    : [];

  const textParts = [
    `Hello ${params.vendorName}, new Gumdrup care order (#${params.packageId.slice(-6).toUpperCase()}):`,
    "",
    params.packagingOptionName
      ? `Packaging: ${params.packagingOptionName}`
      : null,
    "Items:",
    ...itemLines,
    "",
    `Deliver by: ${params.shipDate}`,
    params.recipientName ? `Recipient: ${params.recipientName}` : null,
    params.recipientPhone ? `Recipient phone: ${params.recipientPhone}` : null,
    addressParts.length > 0 ? `Delivery address: ${addressParts.join(", ")}` : null,
  ].filter((part): part is string => part !== null);

  return `https://wa.me/${digits}?text=${encodeURIComponent(textParts.join("\n"))}`;
}

export async function listFulfilmentPackages(
  actor: AuthenticatedActor,
  deps: FulfilmentServiceDeps = {},
): Promise<PackageQueueItemDto[]> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }

  const store = deps.store ?? createMongoFulfilmentStore();
  const filter = buildAdminPackageQueueFilter(actor, {
    includeDeliveredClaimed: true,
  });
  const packages = await store.listPackages(filter);

  const ids = packages.flatMap((p) => (p._id ? [p._id.toHexString()] : []));
  const orders = await store.listPaidOrdersForPackages(ids);

  const ordersByPkg = new Map<string, OrderDocument[]>();
  for (const order of orders) {
    const list = ordersByPkg.get(order.packageId) ?? [];
    list.push(order);
    ordersByPkg.set(order.packageId, list);
  }

  return packages.map((pkg) => {
    const id = pkg._id ? pkg._id.toHexString() : "";
    const status = pkg.fulfilmentStatus ?? "collecting";
    const agg = aggregateGiftedItems(id, ordersByPkg.get(id) ?? []);
    const itemCount = agg.items.reduce((sum, i) => sum + i.quantity, 0);

    return {
      id,
      city: pkg.city,
      citySlug: pkg.citySlug,
      zone: pkg.zone,
      shipDate: pkg.shipDate,
      fulfilmentStatus: status,
      itemCount,
      claimedByEmail: pkg.claimedByEmail ?? null,
      vendorName: pkg.vendorName ?? null,
      effectiveCommissionKobo:
        typeof pkg.commissionOverrideKobo === "number" ||
        typeof pkg.commissionKobo === "number"
          ? effectiveCommissionKoboOf(pkg)
          : null,
      canClaim: canActorClaimPackage(actor, pkg),
    };
  });
}

export async function getFulfilmentPackageDetail(
  actor: AuthenticatedActor,
  packageId: string,
  deps: FulfilmentServiceDeps = {},
): Promise<PackageDetailDto> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }

  const store = deps.store ?? createMongoFulfilmentStore();
  const pkg = await store.findPackageById(packageId);
  if (!pkg) {
    throw new FulfilmentError(404, "PACKAGE_NOT_FOUND", "Package not found.");
  }

  if (!canActorSeePackage(actor, pkg)) {
    throw new FulfilmentError(
      403,
      "LOCATION_FORBIDDEN",
      "You do not have access to this package.",
    );
  }

  const [orders, payable, vendor] = await Promise.all([
    store.listPaidOrdersForPackage(packageId),
    store.findPayableByPackageId(packageId),
    pkg.vendorId ? store.findVendorById(pkg.vendorId) : Promise.resolve(null),
  ]);

  const agg = aggregateGiftedItems(packageId, orders);
  const canViewAddress = canActorViewPackageAddress(actor, pkg);

  let recipientName: string | null = null;
  let recipientPhone: string | null = null;
  let address: PrivateAddress | null = null;

  if (canViewAddress) {
    const profile = await store.findProfileByUserId(pkg.userId);
    if (profile) {
      recipientName = profile.name;
      recipientPhone = profile.phone;
      address = profile.address;
    }
    const now = (deps.now ?? (() => new Date()))();
    await store.insertAddressAccessLog({
      packageId,
      adminEmail: actor.email.toLowerCase(),
      adminRole: actor.role,
      viewedAt: now,
    });
  }

  const whatsappOrderUrl =
    vendor && canViewAddress
      ? buildVendorWhatsAppOrderUrl({
          vendorPhone: vendor.phone,
          vendorName: vendor.name,
          packageId,
          shipDate: pkg.shipDate,
          packagingOptionName: pkg.packagingOptionName ?? null,
          items: agg.items,
          notes: [],
          recipientName,
          recipientPhone,
          address,
        })
      : null;

  return {
    id: packageId,
    city: pkg.city,
    citySlug: pkg.citySlug,
    zone: pkg.zone,
    shipDate: pkg.shipDate,
    fulfilmentStatus: pkg.fulfilmentStatus ?? "collecting",
    claimedByEmail: pkg.claimedByEmail ?? null,
    claimedAt: pkg.claimedAt ? pkg.claimedAt.toISOString() : null,
    vendorId: pkg.vendorId ?? null,
    vendorName: pkg.vendorName ?? null,
    payableStatus: payable?.status ?? null,
    payableTotalCostKobo: payable?.totalCostKobo ?? pkg.vendorCostKobo ?? null,
    effectiveCommissionKobo:
      typeof pkg.commissionOverrideKobo === "number" ||
      typeof pkg.commissionKobo === "number"
        ? effectiveCommissionKoboOf(pkg)
        : null,
    commissionOverrideKobo:
      typeof pkg.commissionOverrideKobo === "number"
        ? pkg.commissionOverrideKobo
        : null,
    failureReason: pkg.failureReason ?? null,
    packagingOptionName: pkg.packagingOptionName ?? null,
    packagingImageUrl: pkg.packagingImageUrl ?? null,
    items: agg.items,
    notes: [],
    deliveryAccess: {
      visible: canViewAddress,
      recipientName,
      recipientPhone,
      address,
    },
    whatsappOrderUrl,
    canClaim: canActorClaimPackage(actor, pkg),
    canManage: canActorManageClaimedPackage(actor, pkg),
  };
}

export async function claimPackageForActor(
  actor: AuthenticatedActor,
  packageId: string,
  deps: FulfilmentServiceDeps = {},
): Promise<PackageDetailDto> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }

  const store = deps.store ?? createMongoFulfilmentStore();
  const pkg = await store.findPackageById(packageId);
  if (!pkg) {
    throw new FulfilmentError(404, "PACKAGE_NOT_FOUND", "Package not found.");
  }

  if (!canActorSeePackage(actor, pkg)) {
    throw new FulfilmentError(
      403,
      "LOCATION_FORBIDDEN",
      "You cannot claim packages outside your assigned locations.",
    );
  }

  if (!canActorClaimPackage(actor, pkg)) {
    throw new FulfilmentError(
      409,
      "ALREADY_CLAIMED",
      "This package has already been claimed.",
    );
  }

  const [assignment, settings, orders] = await Promise.all([
    store.findAdminAssignment(actor.email.toLowerCase()),
    getSettings(deps.settingsDeps),
    store.listPaidOrdersForPackage(packageId),
  ]);
  const agg = aggregateGiftedItems(packageId, orders);
  const commissionKobo = computeDefaultCommissionKobo({
    adminAssignment: assignment,
    settings,
    packageServiceFeeKobo: agg.serviceFeeKobo,
  });

  const now = (deps.now ?? (() => new Date()))();
  const claimed = await store.claimPackageAtomic({
    packageId,
    adminEmail: actor.email.toLowerCase(),
    commissionKobo,
    now,
  });

  if (!claimed) {
    throw new FulfilmentError(
      409,
      "ALREADY_CLAIMED",
      "Another admin just claimed this package.",
    );
  }

  return getFulfilmentPackageDetail(actor, packageId, deps);
}

export async function assignVendorToPackage(
  actor: AuthenticatedActor,
  packageId: string,
  vendorId: string,
  deps: FulfilmentServiceDeps = {},
): Promise<PackageDetailDto> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }

  const store = deps.store ?? createMongoFulfilmentStore();
  const pkg = await store.findPackageById(packageId);
  if (!pkg) {
    throw new FulfilmentError(404, "PACKAGE_NOT_FOUND", "Package not found.");
  }

  if (!canActorManageClaimedPackage(actor, pkg)) {
    throw new FulfilmentError(
      403,
      "FORBIDDEN",
      "Only the admin who claimed this package can assign a vendor.",
    );
  }

  const status = pkg.fulfilmentStatus ?? "collecting";
  if (status !== "claimed" && status !== "vendor_assigned") {
    throw new FulfilmentError(
      409,
      "INVALID_TRANSITION",
      "Vendor can only be assigned before payment is made.",
    );
  }

  const vendor = await store.findVendorById(vendorId);
  if (!vendor || !vendor.active) {
    throw new FulfilmentError(404, "VENDOR_NOT_FOUND", "Active vendor not found.");
  }

  if (
    actor.role === "location_admin" &&
    vendor.ownerAdminEmail.toLowerCase() !== actor.email.toLowerCase()
  ) {
    throw new FulfilmentError(
      403,
      "FORBIDDEN",
      "You can only assign one of your own vendors.",
    );
  }

  if (vendor.citySlug !== pkg.citySlug) {
    throw new FulfilmentError(
      400,
      "VENDOR_CITY_MISMATCH",
      `Vendor must operate in ${pkg.city}.`,
    );
  }

  const orders = await store.listPaidOrdersForPackage(packageId);
  const agg = aggregateGiftedItems(packageId, orders);
  if (agg.items.length === 0) {
    throw new FulfilmentError(400, "NO_ITEMS", "Package has no paid items to assign.");
  }

  const lines: VendorPayableLine[] = [];
  let totalCostKobo = 0;

  for (const item of agg.items) {
    const supplyKey = makeBrandSupplyKey(item.productId, item.brandId);
    const unitCostKobo =
      vendor.itemPricesKobo[supplyKey] ?? vendor.itemPricesKobo[item.productId];
    if (
      typeof unitCostKobo !== "number" ||
      !Number.isInteger(unitCostKobo) ||
      unitCostKobo <= 0
    ) {
      throw new FulfilmentError(
        400,
        "VENDOR_MISSING_ITEM_PRICE",
        `${vendor.name} does not have a configured supply price for "${item.name}".`,
      );
    }
    const lineTotalKobo = unitCostKobo * item.quantity;
    totalCostKobo += lineTotalKobo;
    lines.push({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitCostKobo,
      lineTotalKobo,
    });
  }

  const now = (deps.now ?? (() => new Date()))();
  await store.upsertPayable({
    packageId,
    vendorId,
    vendorName: vendor.name,
    city: pkg.city,
    citySlug: pkg.citySlug,
    ownerAdminEmail: vendor.ownerAdminEmail,
    lines,
    totalCostKobo,
    status: "unpaid",
    paymentReference: null,
    paidByEmail: null,
    paidAt: null,
    createdAt: now,
    updatedAt: now,
  });

  await store.updatePackage(packageId, {
    fulfilmentStatus: "vendor_assigned",
    vendorId,
    vendorName: vendor.name,
    vendorAssignedAt: now,
    vendorCostKobo: totalCostKobo,
    updatedAt: now,
  });

  return getFulfilmentPackageDetail(actor, packageId, deps);
}

export const updatePackageStatusSchema = z.object({
  status: z.enum(["packed", "out_for_delivery", "delivered", "failed"]),
  failureReason: z.string().trim().max(280).optional(),
});

const ALLOWED_NEXT_STATUSES: Record<
  FulfilmentStatus,
  Array<"packed" | "out_for_delivery" | "delivered" | "failed">
> = {
  collecting: [],
  open: [],
  claimed: ["failed"],
  vendor_assigned: ["failed"],
  vendor_paid: ["packed", "failed"],
  packed: ["out_for_delivery", "failed"],
  out_for_delivery: ["delivered", "failed"],
  delivered: [],
  failed: [],
};

export async function updatePackageStatusForActor(
  actor: AuthenticatedActor,
  packageId: string,
  rawInput: unknown,
  deps: FulfilmentServiceDeps = {},
): Promise<PackageDetailDto> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }

  const parsed = updatePackageStatusSchema.parse(rawInput);
  const store = deps.store ?? createMongoFulfilmentStore();
  const pkg = await store.findPackageById(packageId);
  if (!pkg) {
    throw new FulfilmentError(404, "PACKAGE_NOT_FOUND", "Package not found.");
  }

  if (!canActorManageClaimedPackage(actor, pkg)) {
    throw new FulfilmentError(
      403,
      "FORBIDDEN",
      "You cannot update this package.",
    );
  }

  const current = pkg.fulfilmentStatus ?? "collecting";
  const allowed = ALLOWED_NEXT_STATUSES[current] ?? [];
  if (!allowed.includes(parsed.status)) {
    throw new FulfilmentError(
      409,
      "INVALID_TRANSITION",
      `Cannot move package from ${current.replace(/_/g, " ")} to ${parsed.status.replace(/_/g, " ")}.`,
    );
  }

  if (parsed.status === "failed" && !parsed.failureReason) {
    throw new FulfilmentError(
      400,
      "REASON_REQUIRED",
      "Enter a short reason why delivery failed.",
    );
  }

  const now = (deps.now ?? (() => new Date()))();
  const patch: Partial<PackageDocument> = {
    fulfilmentStatus: parsed.status,
    updatedAt: now,
  };

  if (parsed.status === "packed") patch.packedAt = now;
  if (parsed.status === "out_for_delivery") {
    patch.outForDeliveryAt = now;
    patch.status = "shipped";
  }
  if (parsed.status === "delivered") {
    patch.deliveredAt = now;
    patch.commissionEarnedAt = now;
    patch.status = "delivered";
  }
  if (parsed.status === "failed") {
    patch.failedAt = now;
    patch.failureReason = parsed.failureReason ?? "Delivery failed";
  }

  await store.updatePackage(packageId, patch);

  if (parsed.status === "delivered" && !deps.store) {
    void import("@/lib/observability/telemetry").then(({ trackPrdMetric }) =>
      trackPrdMetric("package_delivered", pkg.userId, {
        citySlug: pkg.citySlug,
        onTime: now.toISOString().slice(0, 10) <= pkg.shipDate,
      }),
    );
  }

  return getFulfilmentPackageDetail(actor, packageId, deps);
}

export async function overridePackageCommissionForRoot(
  actor: AuthenticatedActor,
  packageId: string,
  commissionKobo: number,
  deps: FulfilmentServiceDeps = {},
): Promise<{ packageId: string; commissionOverrideKobo: number }> {
  if (actor.role !== "root") {
    throw new FulfilmentError(403, "FORBIDDEN", "Only root admin can override commission.");
  }
  if (!Number.isInteger(commissionKobo) || commissionKobo < 0 || commissionKobo > 10_000_000) {
    throw new FulfilmentError(400, "INVALID_AMOUNT", "Enter a valid non-negative kobo commission.");
  }

  const store = deps.store ?? createMongoFulfilmentStore();
  const now = (deps.now ?? (() => new Date()))();
  const updated = await store.updatePackage(packageId, {
    commissionOverrideKobo: commissionKobo,
    updatedAt: now,
  });
  if (!updated) {
    throw new FulfilmentError(404, "PACKAGE_NOT_FOUND", "Package not found.");
  }
  return { packageId, commissionOverrideKobo: commissionKobo };
}

export interface RootPayableEntryDto {
  id: string;
  packageId: string;
  city: string;
  ownerAdminEmail: string;
  lines: VendorPayableLine[];
  totalCostKobo: number;
  status: "unpaid" | "paid";
  paymentReference: string | null;
  paidByEmail: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface RootVendorPayableGroupDto {
  vendorId: string;
  vendorName: string;
  city: string;
  ownerAdminEmail: string;
  bankDetails: VendorBankDetails | null;
  bankName: string;
  bankLast4: string;
  unpaidTotalKobo: number;
  paidTotalKobo: number;
  payables: RootPayableEntryDto[];
}

/**
 * Root-only payables grouped by vendor, with decrypted bank details.
 * Never call this for non-root sessions.
 */
export async function listRootVendorPayables(
  actor: AuthenticatedActor,
  deps: FulfilmentServiceDeps = {},
): Promise<RootVendorPayableGroupDto[]> {
  if (actor.role !== "root") {
    throw new FulfilmentError(403, "FORBIDDEN", "Root admin access required.");
  }

  const store = deps.store ?? createMongoFulfilmentStore();
  const payables = await store.listPayables();
  const vendorIds = Array.from(new Set(payables.map((p) => p.vendorId)));
  const vendors = await store.listVendorsByIds(vendorIds);
  const vendorById = new Map(
    vendors.map((v) => [v._id ? v._id.toHexString() : "", v]),
  );

  const groups = new Map<string, RootVendorPayableGroupDto>();

  for (const payable of payables) {
    let group = groups.get(payable.vendorId);
    if (!group) {
      const vendor = vendorById.get(payable.vendorId);
      let decrypted: VendorBankDetails | null = null;
      if (vendor?.bankDetailsEncrypted) {
        try {
          decrypted = decryptBankDetails(
            vendor.bankDetailsEncrypted,
            deps.encryptionKey,
          );
        } catch {
          decrypted = null;
        }
      }
      group = {
        vendorId: payable.vendorId,
        vendorName: payable.vendorName,
        city: payable.city,
        ownerAdminEmail: payable.ownerAdminEmail,
        bankDetails: decrypted,
        bankName: vendor?.bankName ?? "",
        bankLast4: vendor?.bankLast4 ?? "",
        unpaidTotalKobo: 0,
        paidTotalKobo: 0,
        payables: [],
      };
      groups.set(payable.vendorId, group);
    }

    if (payable.status === "unpaid") {
      group.unpaidTotalKobo += payable.totalCostKobo;
    } else {
      group.paidTotalKobo += payable.totalCostKobo;
    }

    group.payables.push({
      id: payable._id ? payable._id.toHexString() : "",
      packageId: payable.packageId,
      city: payable.city,
      ownerAdminEmail: payable.ownerAdminEmail,
      lines: payable.lines,
      totalCostKobo: payable.totalCostKobo,
      status: payable.status,
      paymentReference: payable.paymentReference,
      paidByEmail: payable.paidByEmail,
      paidAt: payable.paidAt ? payable.paidAt.toISOString() : null,
      createdAt: payable.createdAt.toISOString(),
    });
  }

  return Array.from(groups.values()).sort(
    (a, b) => b.unpaidTotalKobo - a.unpaidTotalKobo,
  );
}

/**
 * Root manually pays the vendor outside the app and records the reference here.
 * Advances the linked package from vendor_assigned -> vendor_paid so the admin can proceed.
 */
export async function markVendorPayablePaidForRoot(
  actor: AuthenticatedActor,
  payableId: string,
  paymentReference: string,
  deps: FulfilmentServiceDeps = {},
): Promise<{ ok: true; packageId: string }> {
  if (actor.role !== "root") {
    throw new FulfilmentError(403, "FORBIDDEN", "Root admin access required.");
  }

  const ref = paymentReference.trim();
  if (ref.length < 2 || ref.length > 120) {
    throw new FulfilmentError(
      400,
      "REFERENCE_REQUIRED",
      "Enter the transfer reference from your bank payment.",
    );
  }

  const store = deps.store ?? createMongoFulfilmentStore();
  const now = (deps.now ?? (() => new Date()))();
  const paid = await store.markPayablePaidAtomic({
    payableId,
    paymentReference: ref,
    paidByEmail: actor.email.toLowerCase(),
    now,
  });

  if (!paid) {
    throw new FulfilmentError(
      404,
      "PAYABLE_NOT_FOUND",
      "Unpaid vendor payable not found.",
    );
  }

  const pkg = await store.findPackageById(paid.packageId);
  if (pkg && pkg.fulfilmentStatus === "vendor_assigned") {
    await store.updatePackage(paid.packageId, {
      fulfilmentStatus: "vendor_paid",
      vendorPaidAt: now,
      updatedAt: now,
    });
  }

  return { ok: true, packageId: paid.packageId };
}

export interface EarningsPeriodBucket {
  earnedKobo: number;
  pendingKobo: number;
}

export interface EarningsPackageRow {
  packageId: string;
  city: string;
  zone: string;
  shipDate: string;
  fulfilmentStatus: FulfilmentStatus;
  claimedByEmail: string | null;
  commissionKobo: number;
  commissionEarned: boolean;
  deliveredAt: string | null;
  /** Root-only margin fields (null for location admins). */
  vendorCostKobo: number | null;
  serviceFeeKobo: number | null;
  deliveryFeeKobo: number | null;
  netMarginKobo: number | null;
}

export interface EarningsSummaryDto {
  role: "root" | "location_admin";
  thisWeek: EarningsPeriodBucket;
  thisMonth: EarningsPeriodBucket;
  allTime: EarningsPeriodBucket;
  packages: EarningsPackageRow[];
}

function startOfUtcWeek(now: Date): number {
  const day = now.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? 6 : day - 1;
  return Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() - diffToMonday,
  );
}

function startOfUtcMonth(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
}

export async function getEarningsSummaryForActor(
  actor: AuthenticatedActor,
  deps: FulfilmentServiceDeps = {},
): Promise<EarningsSummaryDto> {
  if (actor.role !== "root" && actor.role !== "location_admin") {
    throw new FulfilmentError(403, "FORBIDDEN", "Admin access required.");
  }

  const store = deps.store ?? createMongoFulfilmentStore();
  const now = (deps.now ?? (() => new Date()))();
  const weekStartMs = startOfUtcWeek(now);
  const monthStartMs = startOfUtcMonth(now);

  const filter: Filter<PackageDocument> =
    actor.role === "root"
      ? {
          fulfilmentStatus: {
            $in: [
              "claimed",
              "vendor_assigned",
              "vendor_paid",
              "packed",
              "out_for_delivery",
              "delivered",
              "failed",
            ],
          },
        }
      : {
          claimedByEmail: actor.email.toLowerCase(),
          fulfilmentStatus: {
            $in: [
              "claimed",
              "vendor_assigned",
              "vendor_paid",
              "packed",
              "out_for_delivery",
              "delivered",
              "failed",
            ],
          },
        };

  const packages = await store.listPackages(filter);
  const ids = packages.flatMap((p) => (p._id ? [p._id.toHexString()] : []));
  const orders =
    actor.role === "root" ? await store.listPaidOrdersForPackages(ids) : [];

  const ordersByPkg = new Map<string, OrderDocument[]>();
  for (const order of orders) {
    const list = ordersByPkg.get(order.packageId) ?? [];
    list.push(order);
    ordersByPkg.set(order.packageId, list);
  }

  const thisWeek: EarningsPeriodBucket = { earnedKobo: 0, pendingKobo: 0 };
  const thisMonth: EarningsPeriodBucket = { earnedKobo: 0, pendingKobo: 0 };
  const allTime: EarningsPeriodBucket = { earnedKobo: 0, pendingKobo: 0 };

  const rows: EarningsPackageRow[] = [];

  for (const pkg of packages) {
    const id = pkg._id ? pkg._id.toHexString() : "";
    const status = pkg.fulfilmentStatus ?? "collecting";
    const commissionKobo = effectiveCommissionKoboOf(pkg);
    const isEarned = status === "delivered";
    const isPending =
      status === "claimed" ||
      status === "vendor_assigned" ||
      status === "vendor_paid" ||
      status === "packed" ||
      status === "out_for_delivery";

    const refDate = isEarned
      ? (pkg.deliveredAt ?? pkg.commissionEarnedAt ?? pkg.updatedAt)
      : (pkg.claimedAt ?? pkg.updatedAt);
    const refMs = refDate.getTime();

    if (isEarned) {
      allTime.earnedKobo += commissionKobo;
      if (refMs >= monthStartMs) thisMonth.earnedKobo += commissionKobo;
      if (refMs >= weekStartMs) thisWeek.earnedKobo += commissionKobo;
    } else if (isPending) {
      allTime.pendingKobo += commissionKobo;
      if (refMs >= monthStartMs) thisMonth.pendingKobo += commissionKobo;
      if (refMs >= weekStartMs) thisWeek.pendingKobo += commissionKobo;
    }

    let vendorCostKobo: number | null = null;
    let serviceFeeKobo: number | null = null;
    let deliveryFeeKobo: number | null = null;
    let netMarginKobo: number | null = null;

    if (actor.role === "root") {
      const agg = aggregateGiftedItems(id, ordersByPkg.get(id) ?? []);
      const pkgOrders = ordersByPkg.get(id) ?? [];
      let itemsRevenueKobo = 0;
      for (const order of pkgOrders) {
        for (const line of order.lines) {
          if (
            line.packageId === id &&
            line.status === "gifted"
          ) {
            itemsRevenueKobo += line.priceKobo;
          }
        }
      }
      vendorCostKobo = pkg.vendorCostKobo ?? 0;
      serviceFeeKobo = agg.serviceFeeKobo;
      deliveryFeeKobo = agg.deliveryFeeKobo;
      netMarginKobo =
        itemsRevenueKobo +
        serviceFeeKobo +
        deliveryFeeKobo -
        vendorCostKobo -
        commissionKobo;
    }

    rows.push({
      packageId: id,
      city: pkg.city,
      zone: pkg.zone,
      shipDate: pkg.shipDate,
      fulfilmentStatus: status,
      claimedByEmail: pkg.claimedByEmail ?? null,
      commissionKobo,
      commissionEarned: isEarned,
      deliveredAt: pkg.deliveredAt ? pkg.deliveredAt.toISOString() : null,
      vendorCostKobo,
      serviceFeeKobo,
      deliveryFeeKobo,
      netMarginKobo,
    });
  }

  return {
    role: actor.role,
    thisWeek,
    thisMonth,
    allTime,
    packages: rows,
  };
}
