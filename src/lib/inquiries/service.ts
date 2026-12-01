import { ObjectId } from "mongodb";
import { decodeCursor, DEFAULT_PAGE_SIZE, olderThan, pageInMemory } from "@/lib/pagination";
import nodemailer from "nodemailer";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type ContactInquiryDocument,
  type ContactInquiryTopic,
  type PartnerApplicationDocument,
  type PartnerApplicationStatus,
  type PartnerStoreType,
} from "@/lib/db/collections";
import { getSmtpConfig } from "@/lib/env";

export const SUPPORT_INBOX_EMAIL = "hello@gumdrup.com";
export const PARTNERS_INBOX_EMAIL = "partners@gumdrup.com";

export const contactInquirySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Please enter your name (at least 2 characters).")
    .max(80, "Name is too long."),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address.")
    .max(254, "Email address is too long."),
  topic: z
    .enum(["general", "support", "refund", "privacy", "press"])
    .default("general"),
  orderReference: z
    .string()
    .trim()
    .max(80, "Order reference is too long.")
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  message: z
    .string()
    .trim()
    .min(10, "Please share a little more detail (at least 10 characters).")
    .max(2000, "Message must be 2,000 characters or fewer."),
});

export const partnerApplicationSchema = z.object({
  storeName: z
    .string()
    .trim()
    .min(2, "Enter your store or pharmacy name.")
    .max(120, "Store name is too long."),
  branchName: z
    .string()
    .trim()
    .max(80, "Branch name is too long.")
    .optional()
    .transform((v) => v ?? ""),
  storeType: z
    .enum(["pharmacy", "supermarket", "health_beauty", "other"])
    .default("pharmacy"),
  city: z
    .string()
    .trim()
    .min(2, "Enter your city.")
    .max(80, "City name is too long."),
  area: z
    .string()
    .trim()
    .min(2, "Enter your neighbourhood or area.")
    .max(100, "Area name is too long."),
  contactName: z
    .string()
    .trim()
    .min(2, "Enter the contact person's name.")
    .max(80, "Contact name is too long."),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid business email address.")
    .max(254, "Email address is too long."),
  phone: z
    .string()
    .trim()
    .min(7, "Enter a valid phone number.")
    .max(24, "Phone number is too long."),
  whatsappPhone: z
    .string()
    .trim()
    .max(24, "WhatsApp number is too long.")
    .optional()
    .transform((v) => v ?? ""),
  estimatedSkus: z
    .string()
    .trim()
    .max(40, "Estimated product count is too long.")
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  notes: z
    .string()
    .trim()
    .max(1500, "Notes must be 1,500 characters or fewer.")
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export interface PartnerApplicationDto {
  id: string;
  storeName: string;
  branchName: string;
  storeType: PartnerStoreType;
  city: string;
  area: string;
  contactName: string;
  email: string;
  phone: string;
  whatsappPhone: string;
  estimatedSkus: string | null;
  notes: string | null;
  status: PartnerApplicationStatus;
  createdAt: string;
}

export interface InquiriesStore {
  insertContactInquiry(doc: ContactInquiryDocument): Promise<string>;
  insertPartnerApplication(doc: PartnerApplicationDocument): Promise<string>;
  /**
   * Applications, newest first. `open` = new or reviewed (the work queue, returned in full);
   * `archived` = onboarded or dismissed, one page (`limit + 1` rows older than `cursor`).
   */
  listPartnerApplications(query?: {
    scope: "open" | "archived";
    cursor?: string | null;
    limit?: number;
  }): Promise<PartnerApplicationDocument[]>;
  countArchivedPartnerApplications?(): Promise<number>;
  updatePartnerApplicationStatus(
    id: string,
    status: PartnerApplicationStatus,
    now: Date,
  ): Promise<boolean>;
}

export interface InquiryMailer {
  sendNotification(params: {
    to: string;
    replyTo: string;
    subject: string;
    text: string;
  }): Promise<boolean>;
}

export interface InquiriesServiceDeps {
  store?: InquiriesStore;
  mailer?: InquiryMailer;
  now?: () => Date;
}

function createMongoInquiriesStore(): InquiriesStore {
  return {
    async insertContactInquiry(doc) {
      const db = await getDb();
      const { contactInquiries } = getCollections(db);
      const res = await contactInquiries.insertOne(doc);
      return res.insertedId.toHexString();
    },

    async insertPartnerApplication(doc) {
      const db = await getDb();
      const { partnerApplications } = getCollections(db);
      const res = await partnerApplications.insertOne(doc);
      return res.insertedId.toHexString();
    },

    async listPartnerApplications(query) {
      const db = await getDb();
      const { partnerApplications } = getCollections(db);
      if (!query) return partnerApplications.find({}).sort({ createdAt: -1 }).toArray();
      if (query.scope === "open") {
        return partnerApplications.find({ status: { $in: OPEN_APPLICATION_STATUSES } }).sort({ createdAt: -1 }).toArray();
      }
      return partnerApplications
        .find({ status: { $nin: OPEN_APPLICATION_STATUSES }, ...olderThan("createdAt", decodeCursor(query.cursor)) })
        .sort({ createdAt: -1, _id: -1 })
        .limit((query.limit ?? DEFAULT_PAGE_SIZE) + 1)
        .toArray();
    },

    async countArchivedPartnerApplications() {
      const db = await getDb();
      return getCollections(db).partnerApplications.countDocuments({ status: { $nin: OPEN_APPLICATION_STATUSES } });
    },

    async updatePartnerApplicationStatus(id, status, now) {
      if (!ObjectId.isValid(id)) return false;
      const db = await getDb();
      const { partnerApplications } = getCollections(db);
      const res = await partnerApplications.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status, updatedAt: now } },
      );
      return res.matchedCount > 0;
    },
  };
}

function createSmtpInquiryMailer(): InquiryMailer {
  return {
    async sendNotification(params) {
      if (!process.env.SMTP_URL?.trim()) {
        return false;
      }
      try {
        const smtp = getSmtpConfig();
        const transporter = nodemailer.createTransport(smtp.url);
        await transporter.sendMail({
          from: smtp.from,
          to: params.to,
          replyTo: params.replyTo,
          subject: params.subject,
          text: params.text,
        });
        return true;
      } catch {
        // Never fail a saved database submission if SMTP is momentarily unavailable.
        return false;
      }
    },
  };
}

const TOPIC_LABELS: Record<ContactInquiryTopic, string> = {
  general: "General question",
  support: "Basket / Care Pass support",
  refund: "Refund enquiry",
  privacy: "Privacy & data request",
  press: "Press & brand enquiry",
};

const STORE_TYPE_LABELS: Record<PartnerStoreType, string> = {
  pharmacy: "Pharmacy",
  supermarket: "Supermarket / Retail Store",
  health_beauty: "Health & Beauty Mart",
  other: "Other",
};

function toPartnerApplicationDto(
  doc: PartnerApplicationDocument,
): PartnerApplicationDto {
  return {
    id: doc._id ? doc._id.toHexString() : "",
    storeName: doc.storeName,
    branchName: doc.branchName,
    storeType: doc.storeType,
    city: doc.city,
    area: doc.area,
    contactName: doc.contactName,
    email: doc.email,
    phone: doc.phone,
    whatsappPhone: doc.whatsappPhone,
    estimatedSkus: doc.estimatedSkus ?? null,
    notes: doc.notes ?? null,
    status: doc.status,
    createdAt: doc.createdAt.toISOString(),
  };
}

export async function submitContactInquiry(
  rawInput: unknown,
  deps: InquiriesServiceDeps = {},
): Promise<{ id: string; emailNotified: boolean }> {
  const input = contactInquirySchema.parse(rawInput);
  const store = deps.store ?? createMongoInquiriesStore();
  const mailer = deps.mailer ?? createSmtpInquiryMailer();
  const now = (deps.now ?? (() => new Date()))();

  const id = await store.insertContactInquiry({
    name: input.name,
    email: input.email,
    topic: input.topic,
    orderReference: input.orderReference,
    message: input.message,
    status: "open",
    createdAt: now,
  });

  const emailNotified = await mailer.sendNotification({
    to: SUPPORT_INBOX_EMAIL,
    replyTo: input.email,
    subject: `[Gumdrup Contact] ${TOPIC_LABELS[input.topic]} — ${input.name}`,
    text: [
      `New contact enquiry submitted on Gumdrup`,
      `ID: ${id}`,
      `From: ${input.name} <${input.email}>`,
      `Topic: ${TOPIC_LABELS[input.topic]}`,
      ...(input.orderReference ? [`Order reference: ${input.orderReference}`] : []),
      "",
      input.message,
    ].join("\n"),
  });

  return { id, emailNotified };
}

export async function submitPartnerApplication(
  rawInput: unknown,
  deps: InquiriesServiceDeps = {},
): Promise<{ id: string; emailNotified: boolean }> {
  const input = partnerApplicationSchema.parse(rawInput);
  const store = deps.store ?? createMongoInquiriesStore();
  const mailer = deps.mailer ?? createSmtpInquiryMailer();
  const now = (deps.now ?? (() => new Date()))();
  const whatsappPhone = input.whatsappPhone || input.phone;

  const id = await store.insertPartnerApplication({
    storeName: input.storeName,
    branchName: input.branchName,
    storeType: input.storeType,
    city: input.city,
    area: input.area,
    contactName: input.contactName,
    email: input.email,
    phone: input.phone,
    whatsappPhone,
    estimatedSkus: input.estimatedSkus,
    notes: input.notes,
    status: "new",
    createdAt: now,
    updatedAt: now,
  });

  const emailNotified = await mailer.sendNotification({
    to: PARTNERS_INBOX_EMAIL,
    replyTo: input.email,
    subject: `[Gumdrup Partner Application] ${input.storeName} (${input.area}, ${input.city})`,
    text: [
      `New Partner Store application received on Gumdrup`,
      `Application ID: ${id}`,
      `Store: ${input.storeName}${input.branchName ? ` — ${input.branchName}` : ""}`,
      `Type: ${STORE_TYPE_LABELS[input.storeType]}`,
      `Location: ${input.area}, ${input.city}`,
      `Contact: ${input.contactName} <${input.email}>`,
      `Phone: ${input.phone}`,
      `WhatsApp: ${whatsappPhone}`,
      ...(input.estimatedSkus ? [`Estimated care SKUs: ${input.estimatedSkus}`] : []),
      ...(input.notes ? ["", `Notes: ${input.notes}`] : []),
    ].join("\n"),
  });

  return { id, emailNotified };
}

const OPEN_APPLICATION_STATUSES: PartnerApplicationStatus[] = ["new", "reviewed"];

/** The applications still to act on (new or reviewed), newest first, in full. */
export async function listPartnerApplications(
  deps: InquiriesServiceDeps = {},
): Promise<PartnerApplicationDto[]> {
  const store = deps.store ?? createMongoInquiriesStore();
  const docs = await store.listPartnerApplications({ scope: "open" });
  // Stores that ignore the scope still return only open ones.
  return docs.filter((d) => OPEN_APPLICATION_STATUSES.includes(d.status)).map(toPartnerApplicationDto);
}

export async function countArchivedPartnerApplications(deps: InquiriesServiceDeps = {}): Promise<number> {
  const store = deps.store ?? createMongoInquiriesStore();
  if (store.countArchivedPartnerApplications) return store.countArchivedPartnerApplications();
  return (await store.listPartnerApplications()).filter((d) => !OPEN_APPLICATION_STATUSES.includes(d.status)).length;
}

/** One page of onboarded or dismissed applications, newest first. */
export async function pageArchivedPartnerApplications(
  cursor: string | null,
  deps: InquiriesServiceDeps = {},
): Promise<{ items: PartnerApplicationDto[]; nextCursor: string | null }> {
  const store = deps.store ?? createMongoInquiriesStore();
  const rows = await store.listPartnerApplications({ scope: "archived", cursor, limit: DEFAULT_PAGE_SIZE });
  const page = pageInMemory(
    rows.filter((d) => !OPEN_APPLICATION_STATUSES.includes(d.status)),
    cursor,
    DEFAULT_PAGE_SIZE,
    (d) => d.createdAt,
  );
  return { items: page.items.map(toPartnerApplicationDto), nextCursor: page.nextCursor };
}

export async function updatePartnerApplicationStatus(
  id: string,
  status: PartnerApplicationStatus,
  deps: InquiriesServiceDeps = {},
): Promise<boolean> {
  const store = deps.store ?? createMongoInquiriesStore();
  const now = (deps.now ?? (() => new Date()))();
  return store.updatePartnerApplicationStatus(id, status, now);
}
