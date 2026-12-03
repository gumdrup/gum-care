import { ObjectId } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type CareCategoryDocument,
  type PartnerStoreDocument,
  type ProductRequestDocument,
  type ProductRequestStatus,
  type RecipientProfileDocument,
  type StoreProductDocument,
} from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import {
  createMetaWhatsAppSender,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import {
  createSmtpDeliveryEmailSender,
  type DeliveryAlertEmailSender,
} from "@/lib/personal-shopper/alerts";
import { resolveRecipientWhatsAppPhone } from "@/lib/profile/service";
import { formatStoreDisplayName, isStoreSelectable } from "@/lib/stores/service";

export class ProductRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ProductRequestError";
    this.status = status;
    this.code = code;
  }
}

function optionalHttpUrlSchema(label: string) {
  return z
    .string()
    .trim()
    .max(500, `${label} is too long.`)
    .optional()
    .nullable()
    .transform((val) => {
      const cleaned = (val ?? "").trim();
      return cleaned.length > 0 ? cleaned : null;
    })
    .refine(
      (val) => {
        if (!val) return true;
        try {
          const parsed = new URL(val);
          return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
          return false;
        }
      },
      { message: `${label} must be a valid http:// or https:// link.` },
    );
}

export const submitProductRequestSchema = z.object({
  storeId: z.string().trim().min(1, "Pick a store first."),
  productName: z
    .string()
    .trim()
    .min(2, "Enter the product name you'd like us to source.")
    .max(120, "Product name is too long."),
  brandName: z
    .string()
    .trim()
    .max(80, "Brand name is too long.")
    .optional()
    .nullable()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
  notes: z
    .string()
    .trim()
    .max(400, "Notes must be 400 characters or fewer.")
    .optional()
    .nullable()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
  referenceUrl: optionalHttpUrlSchema("Product link"),
  photoUrl: z
    .string()
    .trim()
    .max(600)
    .optional()
    .nullable()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
});

export const adminResolveProductRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add_to_catalogue"),
    requestId: z.string().trim().min(1, "Request ID is required."),
    name: z.string().trim().min(2, "Enter the product name.").max(120),
    brandName: z
      .string()
      .trim()
      .max(80)
      .optional()
      .nullable()
      .transform((v) => (v && v.trim() ? v.trim() : null)),
    description: z.string().trim().max(500).default(""),
    categoryId: z.string().trim().min(1, "Pick a category."),
    priceKobo: z
      .number({ invalid_type_error: "Enter a valid shelf price." })
      .int("Price must be integer kobo.")
      .min(10_000, "Shelf price must be at least ₦100.")
      .max(50_000_000, "Shelf price is too high."),
    photoUrl: z.string().trim().max(600).default(""),
    adminNote: z.string().trim().max(300).optional().nullable(),
  }),
  z.object({
    action: z.literal("decline"),
    requestId: z.string().trim().min(1, "Request ID is required."),
    adminNote: z
      .string()
      .trim()
      .min(3, "Add a brief reason so the team knows why it couldn't be sourced.")
      .max(300),
  }),
]);

export interface ProductRequestDto {
  id: string;
  storeId: string;
  storeName: string;
  requesterUserId: string;
  requesterName: string;
  requesterEmail: string;
  productName: string;
  brandName: string | null;
  notes: string | null;
  referenceUrl: string | null;
  photoUrl: string | null;
  status: ProductRequestStatus;
  addedProductId: string | null;
  adminNote: string | null;
  resolvedByEmail: string | null;
  resolvedAt: string | null;
  notifiedAt: string | null;
  createdAt: string;
}

export interface AdminProductRequestsView {
  requests: ProductRequestDto[];
  counts: { open: number; added: number; declined: number; total: number };
  categories: Array<{ id: string; name: string; slug: string }>;
}

function serializeRequest(doc: ProductRequestDocument): ProductRequestDto {
  return {
    id: doc._id ? doc._id.toHexString() : "",
    storeId: doc.storeId,
    storeName: doc.storeName,
    requesterUserId: doc.requesterUserId,
    requesterName: doc.requesterName,
    requesterEmail: doc.requesterEmail,
    productName: doc.productName,
    brandName: doc.brandName ?? null,
    notes: doc.notes ?? null,
    referenceUrl: doc.referenceUrl ?? null,
    photoUrl: doc.photoUrl ?? null,
    status: doc.status,
    addedProductId: doc.addedProductId ?? null,
    adminNote: doc.adminNote ?? null,
    resolvedByEmail: doc.resolvedByEmail ?? null,
    resolvedAt: doc.resolvedAt ? doc.resolvedAt.toISOString() : null,
    notifiedAt: doc.notifiedAt ? doc.notifiedAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
  };
}

export interface ProductRequestsStore {
  findStoreById(storeId: string): Promise<PartnerStoreDocument | null>;
  findProfileByUserId(userId: string): Promise<RecipientProfileDocument | null>;
  insertRequest(doc: ProductRequestDocument): Promise<ProductRequestDocument>;
  findRequestById(id: string): Promise<ProductRequestDocument | null>;
  listRequestsByUser(userId: string, storeId?: string | null): Promise<ProductRequestDocument[]>;
  listAllRequests(): Promise<ProductRequestDocument[]>;
  listActiveCategories(): Promise<CareCategoryDocument[]>;
  insertApprovedStoreProduct(doc: StoreProductDocument): Promise<StoreProductDocument>;
  markRequestResolved(params: {
    id: string;
    status: "added" | "declined";
    addedProductId?: string | null;
    adminNote?: string | null;
    resolvedByEmail: string;
    notifiedAt?: Date | null;
    now: Date;
  }): Promise<ProductRequestDocument | null>;
  writeAuditLog(params: {
    action: string;
    entityId: string;
    actorEmail: string;
    note: string | null;
    details: Record<string, unknown>;
    now: Date;
  }): Promise<void>;
}

export function createMongoProductRequestsStore(): ProductRequestsStore {
  return {
    async findStoreById(storeId) {
      if (!ObjectId.isValid(storeId)) return null;
      const db = await getDb();
      return getCollections(db).partnerStores.findOne({ _id: new ObjectId(storeId) });
    },

    async findProfileByUserId(userId) {
      const db = await getDb();
      return getCollections(db).recipientProfiles.findOne({ userId });
    },

    async insertRequest(doc) {
      const db = await getDb();
      const { insertedId } = await getCollections(db).productRequests.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async findRequestById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      return getCollections(db).productRequests.findOne({ _id: new ObjectId(id) });
    },

    async listRequestsByUser(userId, storeId) {
      const db = await getDb();
      return getCollections(db)
        .productRequests.find({
          requesterUserId: userId,
          ...(storeId ? { storeId } : {}),
        })
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray();
    },

    async listAllRequests() {
      const db = await getDb();
      return getCollections(db)
        .productRequests.find({})
        .sort({ createdAt: -1 })
        .limit(300)
        .toArray();
    },

    async listActiveCategories() {
      const db = await getDb();
      return getCollections(db)
        .careCategories.find({ active: true })
        .sort({ sortOrder: 1, name: 1 })
        .toArray();
    },

    async insertApprovedStoreProduct(doc) {
      const db = await getDb();
      const { insertedId } = await getCollections(db).storeProducts.insertOne(doc);
      return { ...doc, _id: insertedId };
    },

    async markRequestResolved({ id, status, addedProductId, adminNote, resolvedByEmail, notifiedAt, now }) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      return getCollections(db).productRequests.findOneAndUpdate(
        { _id: new ObjectId(id) },
        {
          $set: {
            status,
            addedProductId: addedProductId ?? null,
            adminNote: adminNote ?? null,
            resolvedByEmail: resolvedByEmail.toLowerCase(),
            resolvedAt: now,
            ...(notifiedAt !== undefined ? { notifiedAt } : {}),
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async writeAuditLog({ action, entityId, actorEmail, note, details, now }) {
      const db = await getDb();
      await getCollections(db).auditLogs.insertOne({
        action,
        entityType: "store_product",
        entityId,
        actorEmail: actorEmail.toLowerCase(),
        note,
        details,
        createdAt: now,
      });
    },
  };
}

export interface ProductRequestsDeps {
  store?: ProductRequestsStore;
  emailSender?: DeliveryAlertEmailSender;
  whatsapp?: WhatsAppSender;
  appOrigin?: string;
  now?: () => Date;
}

function resolveOrigin(override?: string): string {
  return (override?.trim() || process.env.AUTH_URL?.trim() || "https://gumdrup.com").replace(/\/+$/, "");
}

export async function submitProductRequest(
  rawInput: unknown,
  actor: { userId: string; email: string; name?: string | null },
  deps: ProductRequestsDeps = {},
): Promise<ProductRequestDto> {
  const input = submitProductRequestSchema.parse(rawInput);
  const store = deps.store ?? createMongoProductRequestsStore();
  const now = (deps.now ?? (() => new Date()))();

  const [partnerStore, profile] = await Promise.all([
    store.findStoreById(input.storeId),
    store.findProfileByUserId(actor.userId),
  ]);
  if (!partnerStore || !isStoreSelectable(partnerStore)) {
    throw new ProductRequestError(404, "STORE_NOT_FOUND", "That store is not active right now.");
  }

  const inserted = await store.insertRequest({
    storeId: input.storeId,
    storeName: formatStoreDisplayName(partnerStore.name, partnerStore.branchName),
    requesterUserId: actor.userId,
    requesterName: profile?.name?.trim() || actor.name?.trim() || actor.email,
    requesterEmail: actor.email.trim().toLowerCase(),
    productName: input.productName,
    brandName: input.brandName,
    notes: input.notes,
    referenceUrl: input.referenceUrl,
    photoUrl: input.photoUrl,
    status: "open",
    addedProductId: null,
    adminNote: null,
    resolvedByEmail: null,
    resolvedAt: null,
    notifiedAt: null,
    createdAt: now,
    updatedAt: now,
  });

  return serializeRequest(inserted);
}

export async function listProductRequestsForUser(
  userId: string,
  storeId?: string | null,
  deps: ProductRequestsDeps = {},
): Promise<ProductRequestDto[]> {
  const store = deps.store ?? createMongoProductRequestsStore();
  const docs = await store.listRequestsByUser(userId, storeId);
  return docs.map(serializeRequest);
}

export async function listAdminProductRequests(
  params: { status?: ProductRequestStatus | "all"; query?: string } = {},
  deps: ProductRequestsDeps = {},
): Promise<AdminProductRequestsView> {
  const store = deps.store ?? createMongoProductRequestsStore();
  const [all, categories] = await Promise.all([
    store.listAllRequests(),
    store.listActiveCategories(),
  ]);

  const counts = { open: 0, added: 0, declined: 0, total: all.length };
  for (const r of all) {
    if (r.status === "open") counts.open += 1;
    else if (r.status === "added") counts.added += 1;
    else counts.declined += 1;
  }

  const q = (params.query ?? "").trim().toLowerCase();
  const status = params.status ?? "open";
  const filtered = all.filter((r) => {
    if (status !== "all" && r.status !== status) return false;
    if (!q) return true;
    return (
      r.productName.toLowerCase().includes(q) ||
      (r.brandName ?? "").toLowerCase().includes(q) ||
      r.requesterName.toLowerCase().includes(q) ||
      r.requesterEmail.toLowerCase().includes(q) ||
      r.storeName.toLowerCase().includes(q)
    );
  });

  return {
    requests: filtered.map(serializeRequest),
    counts,
    categories: categories
      .filter((c) => c._id)
      .map((c) => ({ id: c._id!.toHexString(), name: c.name, slug: c.slug })),
  };
}

export async function resolveAdminProductRequest(
  rawInput: unknown,
  actorEmail: string,
  deps: ProductRequestsDeps = {},
): Promise<{ request: ProductRequestDto; message: string; addedProductId?: string }> {
  const input = adminResolveProductRequestSchema.parse(rawInput);
  const store = deps.store ?? createMongoProductRequestsStore();
  const now = (deps.now ?? (() => new Date()))();

  const existing = await store.findRequestById(input.requestId);
  if (!existing) {
    throw new ProductRequestError(404, "REQUEST_NOT_FOUND", "Product request was not found.");
  }

  if (input.action === "decline") {
    const updated = await store.markRequestResolved({
      id: input.requestId,
      status: "declined",
      adminNote: input.adminNote,
      resolvedByEmail: actorEmail,
      now,
    });
    await store.writeAuditLog({
      action: "product_request.declined",
      entityId: input.requestId,
      actorEmail,
      note: input.adminNote,
      details: { productName: existing.productName, storeId: existing.storeId },
      now,
    });
    return {
      request: serializeRequest(updated ?? existing),
      message: `Marked "${existing.productName}" as declined.`,
    };
  }

  // action === "add_to_catalogue"
  const matchKey = `${input.name.trim().toLowerCase()}|${(input.brandName ?? "").trim().toLowerCase()}`;
  const createdProduct = await store.insertApprovedStoreProduct({
    storeId: existing.storeId,
    categoryId: input.categoryId,
    name: input.name,
    description: input.description,
    brandName: input.brandName,
    photoUrl: input.photoUrl || existing.photoUrl || "",
    priceKobo: input.priceKobo,
    inStock: true,
    matchKey,
    approvalStatus: "approved",
    rejectionReason: null,
    active: true,
    createdAt: now,
    updatedAt: now,
  });
  const addedProductId = createdProduct._id ? createdProduct._id.toHexString() : "";

  const updated = await store.markRequestResolved({
    id: input.requestId,
    status: "added",
    addedProductId,
    adminNote: input.adminNote?.trim() || null,
    resolvedByEmail: actorEmail,
    notifiedAt: now,
    now,
  });

  await store.writeAuditLog({
    action: "product_request.added_to_catalogue",
    entityId: addedProductId || input.requestId,
    actorEmail,
    note: input.adminNote?.trim() || null,
    details: {
      requestId: input.requestId,
      storeId: existing.storeId,
      productName: input.name,
      priceKobo: input.priceKobo,
    },
    now,
  });

  // Notify requester by email and verified WhatsApp (best-effort).
  const origin = resolveOrigin(deps.appOrigin);
  const firstName = (existing.requesterName || "there").trim().split(/\s+/)[0] || "there";
  const label = input.brandName ? `${input.name} (${input.brandName})` : input.name;
  const priceLabel = formatKobo(input.priceKobo);
  const text = [
    `Hi ${firstName},`,
    "",
    `Good news! The product you requested — ${label} (${priceLabel}) — has been sourced and added to ${existing.storeName} on Gumdrup.`,
    "",
    `You can add it to your basket now: ${origin}/my-list`,
  ].join("\n");

  const emailSender = deps.emailSender ?? createSmtpDeliveryEmailSender();
  if (existing.requesterEmail) {
    await emailSender
      .sendEmail({
        to: existing.requesterEmail,
        subject: `${label} is now live on Gumdrup!`,
        text,
      })
      .catch(() => undefined);
  }

  const profile = await store.findProfileByUserId(existing.requesterUserId);
  const waPhone = profile ? resolveRecipientWhatsAppPhone(profile) : null;
  if (waPhone) {
    const whatsapp = deps.whatsapp ?? createMetaWhatsAppSender();
    await whatsapp.send({ toPhone: waPhone, bodyText: text }).catch(() => undefined);
  }

  return {
    request: serializeRequest(updated ?? existing),
    addedProductId,
    message: `Added "${label}" to ${existing.storeName} and notified ${existing.requesterName}.`,
  };
}
