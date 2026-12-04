import { ObjectId } from "mongodb";
import { getStoreAppUrl } from "@/lib/env";
import { z } from "zod";
import {
  createMongoAuditLogStore,
  writeAuditLog,
  type AuditLogStore,
} from "@/lib/audit/log";
import { decryptBankDetails, encryptBankDetails } from "@/lib/crypto/field-encryption";
import { getDb } from "@/lib/db/client";
import {
  getCollections,
  type MerchantAgreementAcceptance,
  type PartnerStoreDocument,
  type PartnerStoreStatus,
  type StoreRequestDocument,
  type StoreRequestStatus,
  type SubaccountStatus,
} from "@/lib/db/collections";
import { MERCHANT_AGREEMENT_VERSION } from "@/lib/legal/merchant-agreement";
import { haversineDistanceKm, slugifyLocationCity } from "@/lib/location/places";
import type { NotificationChannel } from "@/lib/notifications/channel";
import type { WhatsAppSender } from "@/lib/notifications/whatsapp";
import {
  getPaymentProvider,
  getPaymentProviderName,
  subaccountMatchesProvider,
  type PaymentProvider,
} from "@/lib/payments";
import { parseAndValidatePhone } from "@/lib/phone/validate";
import {
  checkWhatsAppChallenge,
  createWhatsAppChallenge,
  deliverWhatsAppCode,
  newWhatsAppCode,
  WhatsAppVerifyError,
} from "@/lib/profile/whatsapp-verify";
import { createMetaWhatsAppSender } from "@/lib/notifications/whatsapp";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";

export class StoreServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "StoreServiceError";
    this.status = status;
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/**
 * A store can be picked for a list, and can take payment, when it is active AND either:
 * - it is a Gumdrup internal store (`isInternal: true` — settles straight into Gumdrup's main account), OR
 * - it has a verified subaccount on the payment provider currently in use.
 */
export function isStoreSelectable(
  doc: Pick<PartnerStoreDocument, "status" | "subaccountStatus" | "subaccountCode" | "isInternal">,
): boolean {
  if (doc.status !== "active") return false;
  if (doc.isInternal && !doc.subaccountCode) return true;
  return (
    doc.subaccountStatus === "verified" &&
    subaccountMatchesProvider(doc.subaccountCode, getPaymentProviderName())
  );
}

/** The store's walk-in switch. Missing means on (stores from before the switch took walk-ins). */
export function storeAcceptsWalkIns(doc: Pick<PartnerStoreDocument, "acceptsWalkIns"> | null | undefined): boolean {
  return doc?.acceptsWalkIns !== false;
}

// Banks often drop "&"/"and" and "Ltd", so none of them count when comparing names.
const IGNORED_NAME_WORDS = new Set(["ltd", "limited", "and"]);

/**
 * Lowercase, "&" means "and", apostrophes disappear (Jay's = Jays), other punctuation becomes a
 * space, drop the words "Ltd"/"Limited"/"and", collapse spaces. The other words must still match
 * exactly and in order.
 */
export function normalizeBusinessName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['\u2018\u2019`\u00b4]/g, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !IGNORED_NAME_WORDS.has(w))
    .join(" ");
}

export function businessNamesMatch(registeredName: string, accountName: string): boolean {
  const a = normalizeBusinessName(registeredName);
  return a.length > 0 && a === normalizeBusinessName(accountName);
}

/**
 * Whether a store's name matches its bank account name RIGHT NOW. The result saved at setup can
 * be stale (the matching rules change over time), so this re-checks from the two names; the saved
 * value is only used when there is no account name to compare.
 */
export function currentNameMatch(
  storeName: string,
  resolvedAccountName: string | null | undefined,
  saved: boolean | null | undefined,
): boolean {
  return resolvedAccountName ? businessNamesMatch(storeName, resolvedAccountName) : Boolean(saved);
}

const CITY_TO_STATE: Record<string, string> = {
  abuja: "FCT",
  lagos: "Lagos State",
  ikeja: "Lagos State",
  lekki: "Lagos State",
  "port harcourt": "Rivers State",
  ibadan: "Oyo State",
  kano: "Kano State",
  enugu: "Enugu State",
  "benin city": "Edo State",
  benin: "Edo State",
  kaduna: "Kaduna State",
  owerri: "Imo State",
  abeokuta: "Ogun State",
  uyo: "Akwa Ibom State",
  calabar: "Cross River State",
  warri: "Delta State",
  asaba: "Delta State",
  jos: "Plateau State",
  ilorin: "Kwara State",
  akure: "Ondo State",
  awka: "Anambra State",
  onitsha: "Anambra State",
  aba: "Abia State",
  umuahia: "Abia State",
  zaria: "Kaduna State",
  maiduguri: "Borno State",
  sokoto: "Sokoto State",
  minna: "Niger State",
  lokoja: "Kogi State",
  makurdi: "Benue State",
  osogbo: "Osun State",
  "ado-ekiti": "Ekiti State",
  yenagoa: "Bayelsa State",
};

/** Formats a store's city and state (e.g. "Abuja, FCT" or "Lagos, Lagos State") for distant/nationwide display. */
export function formatStoreCityState(
  store: Pick<PartnerStoreDocument, "city" | "formattedAddress">,
): string {
  const city = store.city.trim();
  if (!city) return "";
  const lowerCity = city.toLowerCase();
  const mappedState = CITY_TO_STATE[lowerCity];
  if (mappedState) {
    return `${city}, ${mappedState}`;
  }
  // Fallback: inspect comma-separated segments in formattedAddress (e.g. "... , Rivers State, Nigeria")
  const parts = (store.formattedAddress ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !/^nigeria$/i.test(p) && !/^\d+$/.test(p));
  const statePart = parts.find(
    (p) =>
      p.toLowerCase() !== lowerCity &&
      (/\bstate\b/i.test(p) || /\bfct\b/i.test(p) || /federal capital territory/i.test(p)),
  );
  if (statePart) {
    const cleanState = /federal capital territory/i.test(statePart) ? "FCT" : statePart;
    return `${city}, ${cleanState}`;
  }
  return city;
}

export function formatStoreDisplayName(name: string, branchName?: string | null): string {
  const cleanName = name.trim();
  const cleanBranch = branchName?.trim() ?? "";
  if (!cleanBranch) return cleanName;
  if (cleanName.toLowerCase().includes(cleanBranch.toLowerCase())) return cleanName;
  return `${cleanName} (${cleanBranch})`;
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export interface PartnerStoreAdminDto {
  id: string;
  slug: string;
  placeId: string | null;
  name: string;
  branchName: string;
  displayName: string;
  status: PartnerStoreStatus;
  selectable: boolean;
  subaccountStatus: SubaccountStatus;
  subaccountFailureReason: string | null;
  hasSubaccount: boolean;
  /** The subaccount belongs to the payment provider in use (false after switching providers). */
  subaccountOnCurrentProvider: boolean;
  /** The payment provider in use ("paystack", "flutterwave" or "fake"). */
  paymentProvider: string;
  resolvedAccountName: string | null;
  nameMatch: boolean | null;
  nameMatchOverrideNote: string | null;
  pendingBankChange: {
    bankName: string;
    bankLast4: string;
    resolvedAccountName: string;
    nameMatch: boolean;
    requestedAt: string;
  } | null;
  bankChangedAt: string | null;
  invitedByEmail: string | null;
  invitedAt: string | null;
  setupStalled: boolean;
  remindersSent: number;
  city: string;
  citySlug: string;
  area: string;
  countryCode: string;
  formattedAddress: string;
  lat: number | null;
  lng: number | null;
  phone: string;
  whatsappPhone: string;
  managerEmail: string;
  staffEmails: string[];
  bankName: string;
  bankLast4: string;
  offersDelivery: boolean;
  maxDeliveryRadiusKm: number | null;
  effectiveDeliveryRadiusKm: number;
  /** True for a Gumdrup-operated internal store (no Paystack subaccount needed). */
  isInternal: boolean;
  /** True when this store delivers nationwide across all cities. */
  nationwide: boolean;
  /** Flat delivery fee (integer kobo) outside this store's local radius. */
  interstateDeliveryFeeKobo: number | null;
  /** The store's walk-in switch. Off = delivery only. */
  acceptsWalkIns: boolean;
  /** When the store confirmed it handles deliveries (required before activation). */
  deliveryConfirmedAt: string | null;
  /** Latest Merchant Agreement acceptance (null if not yet accepted). */
  merchantAgreement: {
    version: string;
    acceptedAt: string;
    acceptedByEmail: string;
    signatoryName: string;
    signatoryRole: string;
    acceptedCurrent: boolean;
  } | null;
  active: boolean;
}

/**
 * A store as she sees it in search. A delivery-only store's address is private: its
 * `area`, `formattedAddress`, `lat` and `lng` are blanked here (the address is only
 * used on the server to price delivery).
 */
export interface NearbyPartnerStoreDto {
  id: string;
  slug: string;
  name: string;
  branchName: string;
  displayName: string;
  city: string;
  citySlug: string;
  area: string;
  formattedAddress: string;
  lat: number | null;
  lng: number | null;
  distanceKm: number;
  offersDelivery?: boolean;
  effectiveDeliveryRadiusKm?: number;
  /** False for a delivery-only store: show the "Delivery only" label before she picks it. */
  acceptsWalkIns: boolean;
  /** True for a Gumdrup-operated internal store. */
  isInternal?: boolean;
  /** True when this store delivers nationwide regardless of city or distance. */
  nationwide?: boolean;
  /** City and state label (e.g. "Abuja, FCT", "Lagos, Lagos State") shown when distance is hidden. */
  cityState?: string;
  /** True when the store is beyond 5x the default discovery radius (hide km distance; show city & state). */
  hideDistance?: boolean;
  /** True when a nationwide store is outside its local delivery radius (uses Delivery only, not Personal Shopper). */
  outsideLocalRadius?: boolean;
  /** Flat inter-state delivery fee in kobo when outside the store's local radius. */
  interstateDeliveryFeeKobo?: number | null;
  /** Number of in-stock approved products currently listed at this store (when pre-counted). */
  productCount?: number;
}

export interface GroupedStoreRequestDto {
  placeId: string | null;
  storeName: string;
  storeNameNormalized: string;
  formattedAddress: string;
  area: string;
  areaNormalized: string;
  city: string;
  lat: number | null;
  lng: number | null;
  count: number;
  latestAt: string;
}

function storeIdOf(doc: PartnerStoreDocument): string {
  return doc._id ? doc._id.toHexString() : doc.slug;
}

function serializeStoreAdmin(
  doc: PartnerStoreDocument,
  defaultDeliveryRadiusKm: number,
): PartnerStoreAdminDto {
  const coords = doc.location?.coordinates ?? null;
  const maxDeliveryRadiusKm =
    typeof doc.maxDeliveryRadiusKm === "number" &&
    Number.isFinite(doc.maxDeliveryRadiusKm) &&
    doc.maxDeliveryRadiusKm > 0
      ? doc.maxDeliveryRadiusKm
      : null;
  const reminders = doc.setupReminders;
  return {
    id: storeIdOf(doc),
    slug: doc.slug,
    placeId: doc.placeId ?? null,
    name: doc.name,
    branchName: doc.branchName,
    displayName: formatStoreDisplayName(doc.name, doc.branchName),
    status: doc.status,
    selectable: isStoreSelectable(doc),
    subaccountStatus: doc.subaccountStatus,
    subaccountFailureReason: doc.subaccountFailureReason ?? null,
    hasSubaccount: Boolean(doc.subaccountCode),
    subaccountOnCurrentProvider: subaccountMatchesProvider(doc.subaccountCode, getPaymentProviderName()),
    paymentProvider: getPaymentProviderName(),
    resolvedAccountName: doc.resolvedAccountName ?? null,
    nameMatch: doc.resolvedAccountName
      ? businessNamesMatch(doc.name, doc.resolvedAccountName)
      : typeof doc.nameMatch === "boolean"
        ? doc.nameMatch
        : null,
    nameMatchOverrideNote: doc.nameMatchOverride?.note ?? null,
    pendingBankChange: doc.pendingBankChange
      ? {
          bankName: doc.pendingBankChange.bankName,
          bankLast4: doc.pendingBankChange.bankLast4,
          resolvedAccountName: doc.pendingBankChange.resolvedAccountName,
          nameMatch: currentNameMatch(doc.name, doc.pendingBankChange.resolvedAccountName, doc.pendingBankChange.nameMatch),
          requestedAt: doc.pendingBankChange.requestedAt.toISOString(),
        }
      : null,
    bankChangedAt: doc.bankChangedAt ? doc.bankChangedAt.toISOString() : null,
    invitedByEmail: doc.invitedByEmail ?? null,
    invitedAt: doc.invitedAt ? doc.invitedAt.toISOString() : null,
    setupStalled: doc.status === "invited" && Boolean(doc.setupStalledAt),
    remindersSent: (reminders?.firstSentAt ? 1 : 0) + (reminders?.secondSentAt ? 1 : 0),
    city: doc.city,
    citySlug: doc.citySlug,
    area: doc.area,
    countryCode: doc.countryCode,
    formattedAddress: doc.formattedAddress,
    lat: coords ? coords[1] : null,
    lng: coords ? coords[0] : null,
    phone: doc.phone,
    whatsappPhone: doc.whatsappPhone,
    managerEmail: doc.managerEmail,
    staffEmails: doc.staffEmails,
    bankName: doc.bankName,
    bankLast4: doc.bankLast4,
    offersDelivery: true,
    maxDeliveryRadiusKm,
    effectiveDeliveryRadiusKm: maxDeliveryRadiusKm ?? defaultDeliveryRadiusKm,
    isInternal: Boolean(doc.isInternal),
    nationwide: Boolean(doc.nationwide),
    interstateDeliveryFeeKobo:
      typeof doc.interstateDeliveryFeeKobo === "number" && doc.interstateDeliveryFeeKobo > 0
        ? doc.interstateDeliveryFeeKobo
        : null,
    acceptsWalkIns: storeAcceptsWalkIns(doc),
    deliveryConfirmedAt: doc.deliveryConfirmedAt ? doc.deliveryConfirmedAt.toISOString() : null,
    merchantAgreement: doc.merchantAgreement
      ? {
          version: doc.merchantAgreement.version,
          acceptedAt: doc.merchantAgreement.acceptedAt.toISOString(),
          acceptedByEmail: doc.merchantAgreement.acceptedByEmail,
          signatoryName: doc.merchantAgreement.signatoryName,
          signatoryRole: doc.merchantAgreement.signatoryRole,
          acceptedCurrent: doc.merchantAgreement.version === MERCHANT_AGREEMENT_VERSION,
        }
      : null,
    active: doc.active,
  };
}

/** True when a store has accepted the current Merchant Agreement version (internal stores are exempt). */
export function hasAcceptedCurrentMerchantAgreement(
  doc: Pick<PartnerStoreDocument, "isInternal" | "merchantAgreement">,
): boolean {
  if (doc.isInternal) return true;
  return doc.merchantAgreement?.version === MERCHANT_AGREEMENT_VERSION;
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export interface ResolveStoreRequestTarget {
  placeId?: string | null;
  storeNameNormalized?: string;
  areaNormalized?: string;
}

export type SetupReminderSlot = "first" | "second";

export interface PartnerStoreRepository {
  listAll(): Promise<PartnerStoreDocument[]>;
  findById(id: string): Promise<PartnerStoreDocument | null>;
  /** Active stores this email can operate (cashier, products, deliveries). */
  findByStaffEmail(emailNormalized: string): Promise<PartnerStoreDocument[]>;
  /** Stores this email manages, in any status except disabled (used for setup). */
  findManagedByEmail(emailNormalized: string): Promise<PartnerStoreDocument[]>;
  insert(doc: PartnerStoreDocument): Promise<PartnerStoreDocument>;
  update(id: string, patch: Partial<PartnerStoreDocument>): Promise<PartnerStoreDocument | null>;
  listInvited(): Promise<PartnerStoreDocument[]>;
  /**
   * Atomically marks a reminder slot as sent while the store is still `invited` and the
   * slot is empty. Returns true only for the one caller that won, so a reminder is never
   * sent twice.
   */
  claimSetupReminder(id: string, slot: SetupReminderSlot, now: Date, markStalled: boolean): Promise<boolean>;
  insertStoreRequest(doc: StoreRequestDocument): Promise<void>;
  listStoreRequests(status?: StoreRequestStatus): Promise<StoreRequestDocument[]>;
  resolveStoreRequestGroup(
    target: ResolveStoreRequestTarget,
    status: Exclude<StoreRequestStatus, "open">,
    now: Date,
  ): Promise<number>;
}

export function createMongoPartnerStoreRepository(): PartnerStoreRepository {
  return {
    async listAll() {
      const db = await getDb();
      return getCollections(db).partnerStores.find({}).sort({ name: 1, branchName: 1 }).toArray();
    },

    async findById(id) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      return getCollections(db).partnerStores.findOne({ _id: new ObjectId(id) });
    },

    async findByStaffEmail(emailNormalized) {
      const db = await getDb();
      return getCollections(db)
        .partnerStores.find({
          active: true,
          $or: [{ staffEmails: emailNormalized }, { managerEmail: emailNormalized }],
        })
        .toArray();
    },

    async findManagedByEmail(emailNormalized) {
      const db = await getDb();
      return getCollections(db)
        .partnerStores.find({ managerEmail: emailNormalized, status: { $ne: "disabled" } })
        .toArray();
    },

    async insert(doc) {
      const db = await getDb();
      const { partnerStores } = getCollections(db);
      let candidateSlug = doc.slug;
      let suffix = 2;
      while (await partnerStores.findOne({ slug: candidateSlug })) {
        candidateSlug = `${doc.slug}-${suffix}`;
        suffix += 1;
      }
      const toInsert = { ...doc, slug: candidateSlug };
      const { insertedId } = await partnerStores.insertOne(toInsert);
      return { ...toInsert, _id: insertedId };
    },

    async update(id, patch) {
      if (!ObjectId.isValid(id)) return null;
      const db = await getDb();
      return getCollections(db).partnerStores.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: patch },
        { returnDocument: "after" },
      );
    },

    async listInvited() {
      const db = await getDb();
      return getCollections(db).partnerStores.find({ status: "invited" }).toArray();
    },

    async claimSetupReminder(id, slot, now, markStalled) {
      if (!ObjectId.isValid(id)) return false;
      const db = await getDb();
      const field = slot === "first" ? "setupReminders.firstSentAt" : "setupReminders.secondSentAt";
      const result = await getCollections(db).partnerStores.updateOne(
        { _id: new ObjectId(id), status: "invited", [field]: null },
        {
          $set: {
            [field]: now,
            ...(markStalled ? { setupStalledAt: now } : {}),
            updatedAt: now,
          },
        },
      );
      return result.modifiedCount > 0;
    },

    async insertStoreRequest(doc) {
      const db = await getDb();
      await getCollections(db).storeRequests.insertOne(doc);
    },

    async listStoreRequests(status) {
      const db = await getDb();
      return getCollections(db)
        .storeRequests.find(status ? { status } : {})
        .sort({ createdAt: -1 })
        .limit(500)
        .toArray();
    },

    async resolveStoreRequestGroup(target, status, now) {
      const db = await getDb();
      const filter = target.placeId
        ? { placeId: target.placeId, status: "open" as const }
        : {
            storeNameNormalized: target.storeNameNormalized ?? "",
            areaNormalized: target.areaNormalized ?? "",
            status: "open" as const,
          };
      const result = await getCollections(db).storeRequests.updateMany(filter, {
        $set: { status, resolvedAt: now },
      });
      return result.modifiedCount;
    },
  };
}

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export interface PartnerStoreServiceDeps {
  store?: PartnerStoreRepository;
  settingsDeps?: SettingsServiceDeps;
  encryptionKey?: string;
  now?: () => Date;
  provider?: PaymentProvider;
  audit?: AuditLogStore;
  notifications?: Pick<NotificationChannel, "sendStoreSetupEmail">;
  /** Public origin used in invite and reminder links. */
  appOrigin?: string;
  /** WhatsApp verification code delivery (tests stub these). */
  whatsapp?: WhatsAppSender;
  generateCode?: () => string;
  /** Open baskets at this store with the personal shopper switch off (tests stub this). */
  countShopperOffBaskets?: (storeId: string) => Promise<number>;
}

function repoOf(deps: PartnerStoreServiceDeps): PartnerStoreRepository {
  return deps.store ?? createMongoPartnerStoreRepository();
}
function clock(deps: PartnerStoreServiceDeps): Date {
  return (deps.now ?? (() => new Date()))();
}
function auditOf(deps: PartnerStoreServiceDeps): AuditLogStore {
  return deps.audit ?? createMongoAuditLogStore();
}
function providerOf(deps: PartnerStoreServiceDeps): PaymentProvider {
  return deps.provider ?? getPaymentProvider();
}
async function notificationsOf(
  deps: PartnerStoreServiceDeps,
): Promise<Pick<NotificationChannel, "sendStoreSetupEmail">> {
  if (deps.notifications) return deps.notifications;
  const { createSmtpNotificationChannel } = await import("@/lib/notifications/channel");
  return createSmtpNotificationChannel();
}
/** Store invites and setup reminders: the store app, whose sign-in leads straight into setup. */
function signInUrl(deps: PartnerStoreServiceDeps): string {
  return `${(deps.appOrigin ?? getStoreAppUrl()).replace(/\/+$/, "")}/`;
}

async function requireStore(repo: PartnerStoreRepository, id: string): Promise<PartnerStoreDocument> {
  const doc = await repo.findById(id);
  if (!doc) throw new StoreServiceError(404, "STORE_NOT_FOUND", "Partner store was not found.");
  return doc;
}

async function toAdminDto(doc: PartnerStoreDocument, deps: PartnerStoreServiceDeps): Promise<PartnerStoreAdminDto> {
  const settings = await getSettings(deps.settingsDeps);
  return serializeStoreAdmin(doc, settings.storeDiscoveryRadiusKm);
}

function slugifyStore(name: string, branchName: string): string {
  const base = `${name} ${branchName}`
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "partner-store";
}

// ---------------------------------------------------------------------------
// Admin: list, invite, configure
// ---------------------------------------------------------------------------

export async function listPartnerStores(deps: PartnerStoreServiceDeps = {}): Promise<PartnerStoreAdminDto[]> {
  const repo = repoOf(deps);
  const [docs, settings] = await Promise.all([repo.listAll(), getSettings(deps.settingsDeps)]);
  return docs.map((doc) =>
    serializeStoreAdmin(doc, settings.storeDiscoveryRadiusKm),
  );
}

export async function findPartnerStoreById(
  id: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreDocument | null> {
  return repoOf(deps).findById(id);
}

export const inviteStoreSchema = z.object({
  name: z.string().trim().min(2, "Store name must be at least 2 characters.").max(80, "Store name is too long."),
  email: z.string().trim().toLowerCase().email("Enter the store's email address.").max(254),
});

/**
 * Admin creates a store with only a name and the store's email. The store starts
 * `invited` and gets an invite email. Admins never enter an address or bank details.
 */
export async function inviteStore(
  rawInput: unknown,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = inviteStoreSchema.parse(rawInput);
  const repo = repoOf(deps);
  const now = clock(deps);

  const created = await repo.insert({
    slug: slugifyStore(parsed.name, ""),
    placeId: null,
    name: parsed.name,
    branchName: "",
    city: "",
    citySlug: "",
    area: "",
    countryCode: "NG",
    formattedAddress: "",
    location: null,
    phone: "",
    whatsappPhone: "",
    managerEmail: parsed.email,
    staffEmails: [parsed.email],
    bankDetailsEncrypted: "",
    bankCode: "",
    bankName: "",
    bankLast4: "",
    offersDelivery: true,
    maxDeliveryRadiusKm: null,
    acceptsWalkIns: true,
    deliveryConfirmedAt: null,
    status: "invited",
    active: false,
    subaccountCode: null,
    subaccountStatus: "pending",
    subaccountFailureReason: null,
    resolvedAccountName: null,
    nameMatchOverride: null,
    pendingBankChange: null,
    bankChangedAt: null,
    invitedByEmail: actorEmail.trim().toLowerCase(),
    invitedAt: now,
    setupCompletedAt: null,
    activatedAt: null,
    setupReminders: { firstSentAt: null, secondSentAt: null },
    setupStalledAt: null,
    createdAt: now,
    updatedAt: now,
  });

  await writeAuditLog(auditOf(deps), {
    action: "store.invited",
    entityType: "store",
    entityId: storeIdOf(created),
    actorEmail,
    details: { name: parsed.name, email: parsed.email },
    createdAt: now,
  });

  try {
    const channel = await notificationsOf(deps);
    await channel.sendStoreSetupEmail?.({
      kind: "invite",
      recipientEmail: parsed.email,
      storeName: parsed.name,
      signInUrl: signInUrl(deps),
    });
  } catch {
    // The store is created either way; the admin can resend by re-inviting or wait for reminders.
  }

  return toAdminDto(created, deps);
}

export const createInternalStoreSchema = z.object({
  name: z.string().trim().min(2, "Enter the internal store name.").max(120),
  branchName: z.string().trim().max(80).default(""),
  managerEmail: z.string().trim().toLowerCase().email("Enter a valid manager email."),
  staffEmails: z.array(z.string().trim().toLowerCase().email("Invalid staff email.")).max(50).default([]),
  phone: z.string().trim().max(30).default(""),
  whatsappPhone: z.string().trim().max(30).default(""),
  city: z.string().trim().min(2, "Enter the hub city (e.g. Abuja or Lagos).").max(80),
  area: z.string().trim().max(100).default(""),
  formattedAddress: z.string().trim().max(240).default(""),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lng: z.number().finite().min(-180).max(180).nullable().optional(),
  acceptsWalkIns: z.boolean().default(false),
  nationwide: z.boolean().default(true),
  maxDeliveryRadiusKm: z.number().finite().min(1).max(50).nullable().optional(),
  interstateDeliveryFeeKobo: z.number().int().min(10_000, "Inter-state delivery fee must be at least ₦100.").max(50_000_000).nullable().optional(),
});

/**
 * Root creates a Gumdrup-operated internal store that is immediately active without
 * Paystack subaccount onboarding (100% settles straight into Gumdrup's main account)
 * and optionally delivers nationwide across every city.
 */
export async function createInternalStore(
  rawInput: unknown,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = createInternalStoreSchema.parse(rawInput);
  const repo = repoOf(deps);
  const now = clock(deps);

  const citySlug = parsed.city
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const staffEmails = Array.from(new Set([parsed.managerEmail, ...parsed.staffEmails]));
  const location =
    typeof parsed.lat === "number" && typeof parsed.lng === "number"
      ? { type: "Point" as const, coordinates: [parsed.lng, parsed.lat] as [number, number] }
      : null;

  const created = await repo.insert({
    slug: slugifyStore(parsed.name, parsed.branchName),
    placeId: null,
    name: parsed.name,
    branchName: parsed.branchName,
    city: parsed.city,
    citySlug,
    area: parsed.area,
    countryCode: "NG",
    formattedAddress: parsed.formattedAddress || [parsed.area, parsed.city].filter(Boolean).join(", "),
    location,
    phone: parsed.phone,
    whatsappPhone: parsed.whatsappPhone || parsed.phone,
    managerEmail: parsed.managerEmail,
    staffEmails,
    bankDetailsEncrypted: "",
    bankCode: "",
    bankName: "Gumdrup Main Settlement",
    bankLast4: "",
    offersDelivery: true,
    maxDeliveryRadiusKm: parsed.maxDeliveryRadiusKm ?? null,
    isInternal: true,
    nationwide: parsed.nationwide,
    interstateDeliveryFeeKobo: parsed.interstateDeliveryFeeKobo ?? 450_000,
    acceptsWalkIns: parsed.acceptsWalkIns,
    deliveryConfirmedAt: now,
    status: "active",
    active: true,
    subaccountCode: null,
    subaccountStatus: "pending",
    subaccountFailureReason: null,
    resolvedAccountName: null,
    nameMatchOverride: null,
    pendingBankChange: null,
    bankChangedAt: null,
    invitedByEmail: actorEmail.trim().toLowerCase(),
    invitedAt: now,
    setupCompletedAt: now,
    activatedAt: now,
    setupReminders: { firstSentAt: null, secondSentAt: null },
    setupStalledAt: null,
    createdAt: now,
    updatedAt: now,
  });

  await writeAuditLog(auditOf(deps), {
    action: "store.internal_created",
    entityType: "store",
    entityId: storeIdOf(created),
    actorEmail,
    details: {
      name: parsed.name,
      city: parsed.city,
      nationwide: parsed.nationwide,
      interstateDeliveryFeeKobo: created.interstateDeliveryFeeKobo,
    },
    createdAt: now,
  });

  return toAdminDto(created, deps);
}

export const updateStoreConfigSchema = z.object({
  id: z.string().trim().min(1),
  branchName: z.string().trim().max(80, "Branch name is too long.").default(""),
  staffEmails: z.array(z.string().trim().toLowerCase().email("Invalid staff email.")).max(50).default([]),
  /** Ignored: product slots were removed. Accepted so older Control builds still save. */
  maxProductSlotsOverride: z.unknown().optional(),
  /** Ignored: every store handles deliveries. Accepted so older Control builds still save. */
  offersDelivery: z.boolean().optional(),
  maxDeliveryRadiusKm: z
    .number()
    .finite("Delivery radius must be a number.")
    .min(1, "Delivery radius must be at least 1 km.")
    .max(50, "Delivery radius cannot exceed 50 km.")
    .nullable()
    .optional(),
  nationwide: z.boolean().optional(),
  interstateDeliveryFeeKobo: z
    .number()
    .int("Inter-state delivery fee must be whole kobo.")
    .min(10_000, "Inter-state delivery fee must be at least ₦100.")
    .max(50_000_000)
    .nullable()
    .optional(),
});

/** Root edits operational config. Never bank details or the business name. */
export async function updateStoreConfig(
  rawInput: unknown,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = updateStoreConfigSchema.parse(rawInput);
  const repo = repoOf(deps);
  const existing = await requireStore(repo, parsed.id);
  const staffEmails = Array.from(new Set([existing.managerEmail, ...parsed.staffEmails]));
  const updated = await repo.update(parsed.id, {
    branchName: parsed.branchName,
    staffEmails,
    maxDeliveryRadiusKm: parsed.maxDeliveryRadiusKm ?? null,
    ...(parsed.nationwide !== undefined ? { nationwide: parsed.nationwide } : {}),
    ...(parsed.interstateDeliveryFeeKobo !== undefined
      ? { interstateDeliveryFeeKobo: parsed.interstateDeliveryFeeKobo }
      : {}),
    updatedAt: clock(deps),
  });
  if (!updated) throw new StoreServiceError(404, "STORE_NOT_FOUND", "Partner store was not found.");
  return toAdminDto(updated, deps);
}

/** Root disables a store (it stops being selectable) or re-enables it. */
export async function setStoreDisabled(
  id: string,
  disabled: boolean,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const repo = repoOf(deps);
  const existing = await requireStore(repo, id);
  const now = clock(deps);
  let status: PartnerStoreStatus;
  if (disabled) {
    status = "disabled";
  } else if (existing.isInternal || (existing.subaccountStatus === "verified" && existing.subaccountCode)) {
    status = "active";
  } else {
    status = existing.setupCompletedAt ? "pending_activation" : "invited";
  }
  const updated = await repo.update(id, { status, active: status === "active", updatedAt: now });
  await writeAuditLog(auditOf(deps), {
    action: disabled ? "store.disabled" : "store.enabled",
    entityType: "store",
    entityId: id,
    actorEmail,
    details: { from: existing.status, to: status },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

export const setInterstateFeeSchema = z.object({
  interstateDeliveryFeeKobo: z
    .number({ invalid_type_error: "Enter a valid flat inter-state delivery fee." })
    .int("Fee must be whole kobo.")
    .min(10_000, "Inter-state delivery fee must be at least ₦100.")
    .max(50_000_000, "Inter-state delivery fee cannot exceed ₦500,000."),
});

/**
 * Allows a store that Gumdrup has enabled for nationwide delivery (`nationwide: true`)
 * to set or update its own flat inter-state delivery fee. Normal stores cannot enable
 * `nationwide` themselves — only Root admin can enable nationwide delivery.
 */
export async function setStoreInterstateDeliveryFee(
  id: string,
  rawInput: unknown,
  actor: { email: string; asRoot?: boolean },
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = setInterstateFeeSchema.parse(rawInput);
  const repo = repoOf(deps);
  const existing = await requireStore(repo, id);
  if (!existing.nationwide && !actor.asRoot) {
    throw new StoreServiceError(
      403,
      "NATIONWIDE_NOT_ENABLED",
      "Nationwide delivery is enabled by Gumdrup. Contact support to enable it for your store.",
    );
  }
  const now = clock(deps);
  const updated = await repo.update(id, {
    interstateDeliveryFeeKobo: parsed.interstateDeliveryFeeKobo,
    updatedAt: now,
  });
  await writeAuditLog(auditOf(deps), {
    action: "store.interstate_fee_updated",
    entityType: "store",
    entityId: id,
    actorEmail: actor.email,
    details: {
      fromKobo: existing.interstateDeliveryFeeKobo ?? null,
      toKobo: parsed.interstateDeliveryFeeKobo,
    },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

// ---------------------------------------------------------------------------
// Store self-service: setup, bank change, address change
// ---------------------------------------------------------------------------

export const storeAddressSchema = z.object({
  placeId: z.string().trim().min(2, "Pick the address from the suggestions.").max(200),
  formattedAddress: z.string().trim().min(4, "Pick the address from the suggestions.").max(240),
  area: z.string().trim().min(2, "Area is required.").max(80),
  city: z.string().trim().min(2, "City is required.").max(60),
  countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2,3}$/).default("NG"),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

export const bankAccountSchema = z.object({
  bankCode: z.string().trim().min(2, "Choose your bank.").max(20),
  bankName: z.string().trim().min(2, "Choose your bank.").max(80),
  accountNumber: z.string().trim().regex(/^\d{10}$/, "Enter your 10-digit account number."),
});

/** A valid Nigerian number, normalized to E.164 (same rules as a user's phone). */
const nigerianPhone = (which: string) =>
  z
    .string()
    .trim()
    .max(25)
    .transform((value, ctx) => {
      const checked = parseAndValidatePhone(value);
      if (!checked.ok) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${which}: ${checked.message}` });
        return z.NEVER;
      }
      return checked.e164;
    });

export const merchantAgreementAcceptanceSchema = z.object({
  accepted: z.literal(true, {
    errorMap: () => ({ message: "You must accept the Gumdrup Merchant Agreement before continuing." }),
  }),
  version: z
    .string()
    .trim()
    .refine((v) => v === MERCHANT_AGREEMENT_VERSION, {
      message: "The Merchant Agreement has been updated. Refresh this page to review and accept the latest version.",
    }),
  signatoryName: z
    .string()
    .trim()
    .min(2, "Enter the authorised signatory's full name.")
    .max(120, "Signatory name is too long."),
  signatoryRole: z
    .string()
    .trim()
    .min(2, "Enter the signatory's role or title (e.g. Owner, Store Manager).")
    .max(80, "Signatory role is too long."),
});

export type MerchantAgreementActor =
  | string
  | { email: string; ip?: string | null; userAgent?: string | null };

function normalizeAgreementActor(actor: MerchantAgreementActor): {
  email: string;
  ip: string | null;
  userAgent: string | null;
} {
  if (typeof actor === "string") {
    return { email: actor.trim().toLowerCase(), ip: null, userAgent: null };
  }
  return {
    email: actor.email.trim().toLowerCase(),
    ip: actor.ip?.trim().slice(0, 100) || null,
    userAgent: actor.userAgent?.trim().slice(0, 300) || null,
  };
}

export const completeStoreSetupSchema = z.object({
  address: storeAddressSchema,
  phone: nigerianPhone("Store phone"),
  whatsappPhone: nigerianPhone("WhatsApp number"),
  bank: bankAccountSchema,
  /** The store saw the resolved account name and confirmed it is theirs. */
  confirmedAccountName: z.literal(true, {
    errorMap: () => ({ message: "Confirm the account name before saving." }),
  }),
  /** "We accept walk-ins": the store's choice, on by default. */
  acceptsWalkIns: z.boolean().default(true),
  /** "We can handle deliveries": every store must confirm this. */
  confirmedDeliveries: z.literal(true, {
    errorMap: () => ({ message: "Confirm that your store can handle deliveries. Every Gumdrup store delivers." }),
  }),
  /** Signed Merchant Agreement acceptance (required before setup can be completed). */
  merchantAgreement: merchantAgreementAcceptanceSchema,
});

function addressPatch(address: z.infer<typeof storeAddressSchema>): Partial<PartnerStoreDocument> {
  return {
    placeId: address.placeId,
    formattedAddress: address.formattedAddress,
    area: address.area,
    city: address.city,
    citySlug: slugifyLocationCity(address.city),
    countryCode: address.countryCode,
    location: { type: "Point", coordinates: [address.lng, address.lat] },
  };
}

/** Resolves the account name straight away so the store can confirm it before saving. */
export async function previewBankAccount(
  rawInput: unknown,
  deps: PartnerStoreServiceDeps = {},
): Promise<{ accountName: string }> {
  const parsed = bankAccountSchema.parse(rawInput);
  try {
    return await providerOf(deps).resolveAccount({
      bankCode: parsed.bankCode,
      accountNumber: parsed.accountNumber,
    });
  } catch {
    throw new StoreServiceError(
      400,
      "ACCOUNT_NOT_RESOLVED",
      "We could not find that account. Check the bank and account number.",
    );
  }
}

async function resolveAndEncrypt(
  bank: z.infer<typeof bankAccountSchema>,
  businessName: string,
  deps: PartnerStoreServiceDeps,
) {
  const { accountName } = await previewBankAccount(bank, deps);
  const encrypted = encryptBankDetails(
    { bankName: bank.bankName, accountNumber: bank.accountNumber, accountName },
    deps.encryptionKey,
  );
  return {
    accountName,
    nameMatch: businessNamesMatch(businessName, accountName),
    encrypted,
  };
}

/**
 * The store completes its own setup: address (Places Autocomplete), contact numbers,
 * and the bank account to be paid into. Moves `invited` -> `pending_activation`.
 * Allowed again while still pending, so a store can correct a mistake before Root reviews.
 */
export async function completeStoreSetup(
  storeId: string,
  rawInput: unknown,
  actor: MerchantAgreementActor,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = completeStoreSetupSchema.parse(rawInput);
  const { email: actorEmail, ip, userAgent } = normalizeAgreementActor(actor);
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  if (existing.status !== "invited" && existing.status !== "pending_activation") {
    throw new StoreServiceError(
      409,
      "SETUP_ALREADY_DONE",
      "This store is already set up. Use the bank and address forms to change details.",
    );
  }
  // Same as a user's WhatsApp: the number must be confirmed with the code sent to it.
  if (existing.whatsappVerifiedPhone !== parsed.whatsappPhone) {
    throw new StoreServiceError(
      400,
      "WHATSAPP_NOT_VERIFIED",
      "Verify the WhatsApp number with the 6-digit code we send to it before submitting.",
    );
  }
  const now = clock(deps);
  const bank = await resolveAndEncrypt(parsed.bank, existing.name, deps);
  const agreementRecord: MerchantAgreementAcceptance = {
    version: parsed.merchantAgreement.version,
    acceptedAt: now,
    acceptedByEmail: actorEmail,
    signatoryName: parsed.merchantAgreement.signatoryName,
    signatoryRole: parsed.merchantAgreement.signatoryRole,
    acceptedIp: ip,
    userAgent,
  };

  const updated = await repo.update(storeId, {
    ...addressPatch(parsed.address),
    phone: parsed.phone,
    whatsappPhone: parsed.whatsappPhone,
    acceptsWalkIns: parsed.acceptsWalkIns,
    deliveryConfirmedAt: existing.deliveryConfirmedAt ?? now,
    merchantAgreement: agreementRecord,
    bankDetailsEncrypted: bank.encrypted.ciphertext,
    bankCode: parsed.bank.bankCode,
    bankName: bank.encrypted.bankName,
    bankLast4: bank.encrypted.last4,
    resolvedAccountName: bank.accountName,
    nameMatch: bank.nameMatch,
    subaccountStatus: "pending",
    subaccountFailureReason: null,
    status: "pending_activation",
    active: false,
    setupCompletedAt: now,
    setupStalledAt: null,
    updatedAt: now,
  });

  await writeAuditLog(auditOf(deps), {
    action: "store.setup_completed",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    details: {
      placeId: parsed.address.placeId,
      bankName: bank.encrypted.bankName,
      bankLast4: bank.encrypted.last4,
      resolvedAccountName: bank.accountName,
      nameMatch: bank.nameMatch,
      acceptsWalkIns: parsed.acceptsWalkIns,
      merchantAgreementVersion: agreementRecord.version,
    },
    createdAt: now,
  });
  await writeAuditLog(auditOf(deps), {
    action: "store.merchant_agreement_accepted",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    details: {
      version: agreementRecord.version,
      signatoryName: agreementRecord.signatoryName,
      signatoryRole: agreementRecord.signatoryRole,
      ip,
      during: "setup",
    },
    createdAt: now,
  });
  if (storeAcceptsWalkIns(existing) !== parsed.acceptsWalkIns) {
    await writeAuditLog(auditOf(deps), {
      action: "store.walk_ins_changed",
      entityType: "store",
      entityId: storeId,
      actorEmail,
      details: { from: storeAcceptsWalkIns(existing), to: parsed.acceptsWalkIns, during: "setup" },
      createdAt: now,
    });
  }
  if (!existing.deliveryConfirmedAt) {
    await writeAuditLog(auditOf(deps), {
      action: "store.deliveries_confirmed",
      entityType: "store",
      entityId: storeId,
      actorEmail,
      createdAt: now,
    });
  }

  return toAdminDto(updated ?? existing, deps);
}

/**
 * Records electronic acceptance of the current Gumdrup Merchant Agreement for an
 * existing active or pending store (e.g. stores onboarded before the agreement was
 * introduced, or when a new version is published).
 */
export async function acceptMerchantAgreement(
  storeId: string,
  rawInput: unknown,
  actor: MerchantAgreementActor,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = merchantAgreementAcceptanceSchema.parse(rawInput);
  const { email: actorEmail, ip, userAgent } = normalizeAgreementActor(actor);
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  if (existing.status === "disabled") {
    throw new StoreServiceError(409, "STORE_DISABLED", "This store is disabled.");
  }
  const now = clock(deps);
  const agreementRecord: MerchantAgreementAcceptance = {
    version: parsed.version,
    acceptedAt: now,
    acceptedByEmail: actorEmail,
    signatoryName: parsed.signatoryName,
    signatoryRole: parsed.signatoryRole,
    acceptedIp: ip,
    userAgent,
  };
  const updated = await repo.update(storeId, {
    merchantAgreement: agreementRecord,
    updatedAt: now,
  });
  await writeAuditLog(auditOf(deps), {
    action: "store.merchant_agreement_accepted",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    details: {
      version: agreementRecord.version,
      signatoryName: agreementRecord.signatoryName,
      signatoryRole: agreementRecord.signatoryRole,
      ip,
      previousVersion: existing.merchantAgreement?.version ?? null,
    },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

// ---------------------------------------------------------------------------
// Walk-ins and deliveries (store options)
// ---------------------------------------------------------------------------

async function countShopperOffBasketsAt(storeId: string, deps: PartnerStoreServiceDeps): Promise<number> {
  if (deps.countShopperOffBaskets) return deps.countShopperOffBaskets(storeId);
  const db = await getDb();
  return getCollections(db).baskets.countDocuments({ storeId, status: { $ne: "closed" }, allowShopper: false });
}

export const setWalkInsSchema = z.object({
  acceptsWalkIns: z.boolean(),
  /** Root only: turns walk-ins off even though some baskets would have no way to redeem. */
  overrideNote: z.string().trim().max(500).optional(),
});

/**
 * Changes the store's walk-in switch (the store itself, or Root for support).
 * Turning it off is refused while any open basket at the store has the personal
 * shopper switch off, because that basket would have no way to redeem. Root can
 * override with a note. Existing credit is never touched.
 */
export async function setStoreWalkIns(
  storeId: string,
  rawInput: unknown,
  actor: { email: string; asRoot: boolean },
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = setWalkInsSchema.parse(rawInput);
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  const from = storeAcceptsWalkIns(existing);
  if (from === parsed.acceptsWalkIns) return toAdminDto(existing, deps);

  const overrideNote = actor.asRoot ? parsed.overrideNote?.trim() || "" : "";
  let affected = 0;
  if (!parsed.acceptsWalkIns) {
    affected = await countShopperOffBasketsAt(storeId, deps);
    if (affected > 0 && !overrideNote) {
      throw new StoreServiceError(
        409,
        "BASKETS_NEED_WALK_INS",
        `${affected} open ${affected === 1 ? "basket has" : "baskets have"} the personal shopper switched off, so ${
          affected === 1 ? "it" : "they"
        } can only be used in store. Walk-ins must stay on until ${affected === 1 ? "it changes" : "they change"}.`,
      );
    }
  }
  const now = clock(deps);
  const updated = await repo.update(storeId, { acceptsWalkIns: parsed.acceptsWalkIns, updatedAt: now });
  await writeAuditLog(auditOf(deps), {
    action: affected > 0 ? "store.walk_ins_changed_override" : "store.walk_ins_changed",
    entityType: "store",
    entityId: storeId,
    actorEmail: actor.email,
    note: overrideNote || null,
    details: { from, to: parsed.acceptsWalkIns, asRoot: actor.asRoot, affectedBaskets: affected },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

/** The store confirms it can handle deliveries (for stores set up before the confirmation existed). */
export async function confirmStoreDeliveries(
  storeId: string,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  if (existing.deliveryConfirmedAt) return toAdminDto(existing, deps);
  const now = clock(deps);
  const updated = await repo.update(storeId, { deliveryConfirmedAt: now, updatedAt: now });
  await writeAuditLog(auditOf(deps), {
    action: "store.deliveries_confirmed",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

// ---------------------------------------------------------------------------
// Store WhatsApp verification (same 6-digit code, expiry and attempts as users)
// ---------------------------------------------------------------------------

function storeWhatsAppError(error: unknown): never {
  if (error instanceof WhatsAppVerifyError) {
    throw new StoreServiceError(error.status, error.code, error.message);
  }
  throw error;
}

/** Sends a 6-digit code to the store's WhatsApp number (any setup-access status). */
export async function sendStoreWhatsAppCode(
  storeId: string,
  rawPhone: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<{ pendingPhone: string; deliveryMode: "whatsapp" | "dev_fallback"; devCode?: string }> {
  const checked = parseAndValidatePhone(rawPhone);
  if (!checked.ok) throw new StoreServiceError(400, "INVALID_PHONE", `WhatsApp number: ${checked.message}`);
  const repo = repoOf(deps);
  await requireStore(repo, storeId);
  const now = clock(deps);
  const code = newWhatsAppCode(deps.generateCode);
  await repo.update(storeId, { whatsappVerification: createWhatsAppChallenge(checked.e164, code, now), updatedAt: now });
  try {
    const sent = await deliverWhatsAppCode(deps.whatsapp ?? createMetaWhatsAppSender(), checked.e164, code);
    return { pendingPhone: checked.e164, ...sent };
  } catch (error) {
    storeWhatsAppError(error);
  }
}

/** Confirms the code; the store's WhatsApp number counts as verified from then on. */
export async function verifyStoreWhatsAppCode(
  storeId: string,
  rawCode: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<{ whatsappPhone: string }> {
  const repo = repoOf(deps);
  const store = await requireStore(repo, storeId);
  const now = clock(deps);
  const challenge = store.whatsappVerification;
  if (!challenge) {
    throw new StoreServiceError(400, "NO_ACTIVE_CODE", "Request a WhatsApp verification code first.");
  }
  const result = checkWhatsAppChallenge(challenge, rawCode, now);
  switch (result) {
    case "invalid_format":
      throw new StoreServiceError(400, "INVALID_CODE", "Enter the 6-digit verification code from WhatsApp.");
    case "expired":
      await repo.update(storeId, { whatsappVerification: null, updatedAt: now });
      throw new StoreServiceError(400, "CODE_EXPIRED", "That verification code expired. Request a new code.");
    case "too_many":
      await repo.update(storeId, { whatsappVerification: null, updatedAt: now });
      throw new StoreServiceError(400, "TOO_MANY_ATTEMPTS", "Too many incorrect attempts. Request a fresh code.");
    case "wrong":
      await repo.update(storeId, {
        whatsappVerification: { ...challenge, attempts: challenge.attempts + 1 },
        updatedAt: now,
      });
      throw new StoreServiceError(400, "WRONG_CODE", "That 6-digit code is incorrect.");
    case "ok":
      await repo.update(storeId, {
        whatsappVerifiedPhone: challenge.pendingPhone,
        whatsappVerifiedAt: now,
        whatsappVerification: null,
        updatedAt: now,
      });
      return { whatsappPhone: challenge.pendingPhone };
  }
}

async function createSubaccountFor(
  doc: PartnerStoreDocument,
  bank: { bankCode: string; bankDetailsEncrypted: string },
  deps: PartnerStoreServiceDeps,
): Promise<string> {
  const details = decryptBankDetails(bank.bankDetailsEncrypted, deps.encryptionKey);
  const { subaccountCode } = await providerOf(deps).createSubaccount({
    businessName: doc.name,
    bankCode: bank.bankCode,
    accountNumber: details.accountNumber,
    businessMobile: doc.phone,
    businessEmail: doc.managerEmail,
  });
  return subaccountCode;
}

export const activationSchema = z.object({
  overrideNote: z.string().trim().max(500).optional(),
});

/**
 * Root reviews and activates a store.
 * - Name mismatch without an override note: subaccount `failed` with the reason, store stays inactive.
 * - Match, or override with a note (audit-logged): create the subaccount, set `verified`, store `active`.
 */
export async function activateStore(
  storeId: string,
  rawInput: unknown,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<{ activated: boolean; store: PartnerStoreAdminDto }> {
  const parsed = activationSchema.parse(rawInput ?? {});
  const repo = repoOf(deps);
  const audit = auditOf(deps);
  const existing = await requireStore(repo, storeId);
  const now = clock(deps);

  if (existing.status !== "pending_activation") {
    throw new StoreServiceError(
      409,
      "NOT_PENDING_ACTIVATION",
      existing.status === "invited"
        ? "This store has not finished its setup yet."
        : "Only stores waiting for activation can be activated.",
    );
  }
  if (!existing.bankDetailsEncrypted || !existing.bankCode || !existing.resolvedAccountName) {
    throw new StoreServiceError(409, "BANK_MISSING", "This store has no bank account on file.");
  }
  if (!existing.deliveryConfirmedAt) {
    throw new StoreServiceError(
      409,
      "DELIVERY_NOT_CONFIRMED",
      "This store has not confirmed it can handle deliveries. It confirms this in its setup.",
    );
  }
  if (!hasAcceptedCurrentMerchantAgreement(existing)) {
    throw new StoreServiceError(
      409,
      "MERCHANT_AGREEMENT_REQUIRED",
      "This store has not accepted the current Gumdrup Merchant Agreement yet. It accepts this in its setup.",
    );
  }

  const overrideNote = parsed.overrideNote?.trim() || "";
  const nameMatches = currentNameMatch(existing.name, existing.resolvedAccountName, existing.nameMatch);
  if (!nameMatches && !overrideNote) {
    const reason = `Account name "${existing.resolvedAccountName}" does not match business name "${existing.name}".`;
    const updated = await repo.update(storeId, {
      subaccountStatus: "failed",
      subaccountFailureReason: reason,
      active: false,
      updatedAt: now,
    });
    await writeAuditLog(audit, {
      action: "store.activation_blocked_name_mismatch",
      entityType: "store",
      entityId: storeId,
      actorEmail,
      details: { resolvedAccountName: existing.resolvedAccountName, businessName: existing.name },
      createdAt: now,
    });
    return { activated: false, store: await toAdminDto(updated ?? existing, deps) };
  }

  let subaccountCode: string;
  try {
    subaccountCode = await createSubaccountFor(existing, {
      bankCode: existing.bankCode,
      bankDetailsEncrypted: existing.bankDetailsEncrypted,
    }, deps);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Subaccount creation failed.";
    const updated = await repo.update(storeId, {
      subaccountStatus: "failed",
      subaccountFailureReason: reason,
      active: false,
      updatedAt: now,
    });
    await writeAuditLog(audit, {
      action: "store.subaccount_failed",
      entityType: "store",
      entityId: storeId,
      actorEmail,
      details: { reason },
      createdAt: now,
    });
    return { activated: false, store: await toAdminDto(updated ?? existing, deps) };
  }

  const updated = await repo.update(storeId, {
    subaccountCode,
    subaccountStatus: "verified",
    subaccountFailureReason: null,
    nameMatch: nameMatches,
    nameMatchOverride: !nameMatches ? { note: overrideNote, byEmail: actorEmail.trim().toLowerCase(), at: now } : null,
    status: "active",
    active: true,
    activatedAt: now,
    updatedAt: now,
  });

  if (!nameMatches) {
    await writeAuditLog(audit, {
      action: "store.name_mismatch_override",
      entityType: "store",
      entityId: storeId,
      actorEmail,
      note: overrideNote,
      details: { resolvedAccountName: existing.resolvedAccountName, businessName: existing.name },
      createdAt: now,
    });
  }
  await writeAuditLog(audit, {
    action: "store.activated",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    details: { subaccountStatus: "verified" },
    createdAt: now,
  });

  return { activated: true, store: await toAdminDto(updated ?? existing, deps) };
}

/**
 * Root sets an active store up on the payment provider in use, from the bank account
 * already on file (used after switching providers). The old subaccount is left alone at
 * the old provider; nothing about the store's credit or bank details changes.
 */
export async function recreateStoreSubaccount(
  storeId: string,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  if (existing.status !== "active" && existing.status !== "disabled") {
    throw new StoreServiceError(409, "NOT_ACTIVE", "Only activated stores have a payment subaccount. Activate this store instead.");
  }
  if (!existing.bankDetailsEncrypted || !existing.bankCode) {
    throw new StoreServiceError(409, "BANK_MISSING", "This store has no bank account on file.");
  }
  if (!existing.bankDetailsEncrypted.startsWith("v1:")) {
    // Seeded dev stores carry a placeholder, not real encrypted bank details.
    throw new StoreServiceError(
      409,
      "BANK_PLACEHOLDER",
      "This store has no real bank details on file (it is a seeded test store). Re-run the store seed with the new payment provider's test key, or have the store submit its bank account.",
    );
  }
  const now = clock(deps);
  let subaccountCode: string;
  try {
    subaccountCode = await createSubaccountFor(existing, {
      bankCode: existing.bankCode,
      bankDetailsEncrypted: existing.bankDetailsEncrypted,
    }, deps);
  } catch (error) {
    throw new StoreServiceError(
      502,
      "SUBACCOUNT_FAILED",
      error instanceof Error ? error.message : "Could not set the store up with the payment provider.",
    );
  }
  const updated = await repo.update(storeId, {
    subaccountCode,
    subaccountStatus: "verified",
    subaccountFailureReason: null,
    updatedAt: now,
  });
  await writeAuditLog(auditOf(deps), {
    action: "store.subaccount_recreated",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    details: { provider: providerOf(deps).name, fromSubaccount: existing.subaccountCode, toSubaccount: subaccountCode },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

/**
 * The store submits new bank details. They are saved to `pendingBankChange`; the old
 * verified details and subaccount keep receiving money until Root approves.
 */
export async function requestBankChange(
  storeId: string,
  rawInput: unknown,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = bankAccountSchema.extend({
    confirmedAccountName: z.literal(true, {
      errorMap: () => ({ message: "Confirm the account name before saving." }),
    }),
  }).parse(rawInput);
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  if (existing.status !== "active") {
    throw new StoreServiceError(409, "STORE_NOT_ACTIVE", "Bank changes are only for active stores.");
  }
  const now = clock(deps);
  const bank = await resolveAndEncrypt(parsed, existing.name, deps);
  const updated = await repo.update(storeId, {
    pendingBankChange: {
      bankCode: parsed.bankCode,
      bankName: bank.encrypted.bankName,
      bankDetailsEncrypted: bank.encrypted.ciphertext,
      bankLast4: bank.encrypted.last4,
      resolvedAccountName: bank.accountName,
      nameMatch: bank.nameMatch,
      requestedByEmail: actorEmail.trim().toLowerCase(),
      requestedAt: now,
    },
    updatedAt: now,
  });
  await writeAuditLog(auditOf(deps), {
    action: "store.bank_change_requested",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    details: {
      bankName: bank.encrypted.bankName,
      bankLast4: bank.encrypted.last4,
      resolvedAccountName: bank.accountName,
      nameMatch: bank.nameMatch,
    },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

/**
 * Root approves a pending bank change. Re-runs the name check (override needs a note)
 * and creates the subaccount for the new account, then swaps it in.
 */
export async function approveBankChange(
  storeId: string,
  rawInput: unknown,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = activationSchema.parse(rawInput ?? {});
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  const pending = existing.pendingBankChange;
  if (!pending) throw new StoreServiceError(409, "NO_PENDING_CHANGE", "There is no bank change to approve.");
  const overrideNote = parsed.overrideNote?.trim() || "";
  const pendingMatches = currentNameMatch(existing.name, pending.resolvedAccountName, pending.nameMatch);
  if (!pendingMatches && !overrideNote) {
    throw new StoreServiceError(
      409,
      "NAME_MISMATCH",
      `Account name "${pending.resolvedAccountName}" does not match business name "${existing.name}". Add an override note to approve anyway.`,
    );
  }
  const now = clock(deps);
  let subaccountCode: string;
  try {
    subaccountCode = await createSubaccountFor(existing, pending, deps);
  } catch (error) {
    throw new StoreServiceError(
      502,
      "SUBACCOUNT_FAILED",
      error instanceof Error ? error.message : "Could not create the new subaccount.",
    );
  }

  const updated = await repo.update(storeId, {
    bankDetailsEncrypted: pending.bankDetailsEncrypted,
    bankCode: pending.bankCode,
    bankName: pending.bankName,
    bankLast4: pending.bankLast4,
    resolvedAccountName: pending.resolvedAccountName,
    nameMatch: pendingMatches,
    nameMatchOverride: !pendingMatches ? { note: overrideNote, byEmail: actorEmail.trim().toLowerCase(), at: now } : null,
    subaccountCode,
    subaccountStatus: "verified",
    subaccountFailureReason: null,
    pendingBankChange: null,
    bankChangedAt: now,
    updatedAt: now,
  });
  await writeAuditLog(auditOf(deps), {
    action: "store.bank_change_approved",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    note: overrideNote || null,
    details: {
      fromBankLast4: existing.bankLast4,
      toBankLast4: pending.bankLast4,
      nameMatch: pendingMatches,
    },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

export async function rejectBankChange(
  storeId: string,
  note: string,
  actorEmail: string,
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  if (!existing.pendingBankChange) {
    throw new StoreServiceError(409, "NO_PENDING_CHANGE", "There is no bank change to reject.");
  }
  const now = clock(deps);
  const updated = await repo.update(storeId, { pendingBankChange: null, updatedAt: now });
  await writeAuditLog(auditOf(deps), {
    action: "store.bank_change_rejected",
    entityType: "store",
    entityId: storeId,
    actorEmail,
    note,
    details: { bankLast4: existing.pendingBankChange.bankLast4 },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

/**
 * Address change, by the store itself or by Root for support. Applies immediately
 * (discovery uses it straight away) and is always audit-logged.
 */
export async function updateStoreAddress(
  storeId: string,
  rawInput: unknown,
  actor: { email: string; asRoot: boolean },
  deps: PartnerStoreServiceDeps = {},
): Promise<PartnerStoreAdminDto> {
  const parsed = storeAddressSchema.parse(rawInput);
  const repo = repoOf(deps);
  const existing = await requireStore(repo, storeId);
  const now = clock(deps);
  const updated = await repo.update(storeId, { ...addressPatch(parsed), updatedAt: now });
  await writeAuditLog(auditOf(deps), {
    action: actor.asRoot ? "store.address_changed_by_root" : "store.address_changed",
    entityType: "store",
    entityId: storeId,
    actorEmail: actor.email,
    details: {
      fromPlaceId: existing.placeId ?? null,
      fromAddress: existing.formattedAddress,
      toPlaceId: parsed.placeId,
      toAddress: parsed.formattedAddress,
    },
    createdAt: now,
  });
  return toAdminDto(updated ?? existing, deps);
}

// ---------------------------------------------------------------------------
// Setup reminders (hourly schedule)
// ---------------------------------------------------------------------------

export interface StoreReminderSummary {
  firstSent: number;
  secondSent: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Emails invited stores that have not finished setup: once after the first interval,
 * once after the second, then stops and marks the store stalled. Each slot is claimed
 * atomically before sending, so a store never gets more than one email per interval.
 * Reaching `pending_activation` stops reminders, because only `invited` stores are read.
 */
export async function processStoreSetupReminders(
  deps: PartnerStoreServiceDeps = {},
): Promise<StoreReminderSummary> {
  const repo = repoOf(deps);
  const [settings, invited] = await Promise.all([getSettings(deps.settingsDeps), repo.listInvited()]);
  const now = clock(deps);
  const firstDays = settings.storeSetupReminderFirstDays;
  const secondDays = Math.max(settings.storeSetupReminderSecondDays, firstDays + 1);
  const summary: StoreReminderSummary = { firstSent: 0, secondSent: 0 };
  let channel: Pick<NotificationChannel, "sendStoreSetupEmail"> | null = null;

  for (const doc of invited) {
    if (doc.status !== "invited" || !doc.invitedAt) continue;
    const elapsedDays = (now.getTime() - doc.invitedAt.getTime()) / DAY_MS;
    const reminders = doc.setupReminders ?? { firstSentAt: null, secondSentAt: null };
    let slot: SetupReminderSlot | null = null;
    if (elapsedDays >= secondDays && reminders.firstSentAt && !reminders.secondSentAt) slot = "second";
    else if (elapsedDays >= firstDays && !reminders.firstSentAt) slot = "first";
    if (!slot) continue;

    const id = storeIdOf(doc);
    const won = await repo.claimSetupReminder(id, slot, now, slot === "second");
    if (!won) continue;
    channel ??= await notificationsOf(deps);
    try {
      await channel.sendStoreSetupEmail?.({
        kind: slot === "first" ? "first_reminder" : "second_reminder",
        recipientEmail: doc.managerEmail,
        storeName: doc.name,
        signInUrl: signInUrl(deps),
      });
    } catch {
      // The slot is spent either way: never retry into a second email for the same interval.
    }
    if (slot === "first") summary.firstSent += 1;
    else summary.secondSent += 1;
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Discovery (her side): only selectable stores
// ---------------------------------------------------------------------------

/**
 * Selectable stores (active + verified subaccount), closest first. Stores that accept
 * walk-ins are found within `settings.storeDiscoveryRadiusKm`; delivery-only stores within
 * `settings.deliveryOnlyDiscoveryRadiusKm`. A delivery-only store's address never leaves
 * the server: it comes back blanked.
 */
export async function findNearbyPartnerStores(
  params: { lat: number; lng: number; maxKm?: number },
  deps: PartnerStoreServiceDeps = {},
): Promise<{ radiusKm: number; stores: NearbyPartnerStoreDto[] }> {
  if (
    !Number.isFinite(params.lat) ||
    !Number.isFinite(params.lng) ||
    params.lat < -90 ||
    params.lat > 90 ||
    params.lng < -180 ||
    params.lng > 180
  ) {
    throw new StoreServiceError(400, "INVALID_COORDINATES", "Valid latitude and longitude coordinates are required.");
  }

  const repo = repoOf(deps);
  const [allStores, settings] = await Promise.all([repo.listAll(), getSettings(deps.settingsDeps)]);
  const override =
    typeof params.maxKm === "number" && Number.isFinite(params.maxKm) && params.maxKm > 0 ? params.maxKm : null;
  const radiusKm = override ?? settings.storeDiscoveryRadiusKm;
  const deliveryOnlyRadiusKm = override ?? settings.deliveryOnlyDiscoveryRadiusKm ?? settings.storeDiscoveryRadiusKm;
  const hideDistanceThresholdKm = settings.storeDiscoveryRadiusKm * 5;

  const localNearby: NearbyPartnerStoreDto[] = [];
  const nationwideOutside: NearbyPartnerStoreDto[] = [];
  for (const store of allStores) {
    if (!isStoreSelectable(store)) continue;
    const nationwide = Boolean(store.nationwide);
    if (!store.location && !nationwide) continue;
    const walkIns = storeAcceptsWalkIns(store);
    const storeLng = store.location ? store.location.coordinates[0] : null;
    const storeLat = store.location ? store.location.coordinates[1] : null;
    const distanceKm =
      storeLat !== null && storeLng !== null
        ? haversineDistanceKm(params.lat, params.lng, storeLat, storeLng)
        : 0;
    const effectiveDeliveryRadiusKm =
      typeof store.maxDeliveryRadiusKm === "number" && store.maxDeliveryRadiusKm > 0
        ? store.maxDeliveryRadiusKm
        : settings.storeDiscoveryRadiusKm;
    const withinRadius = store.location !== null && distanceKm <= (walkIns ? radiusKm : deliveryOnlyRadiusKm);
    if (!withinRadius && !nationwide) continue;
    const outsideLocalRadius = store.location === null || distanceKm > effectiveDeliveryRadiusKm;
    const hideDistance = store.location === null || distanceKm > hideDistanceThresholdKm;

    const dto: NearbyPartnerStoreDto = {
      id: storeIdOf(store),
      slug: store.slug,
      name: store.name,
      branchName: store.branchName,
      displayName: formatStoreDisplayName(store.name, store.branchName),
      city: store.city,
      citySlug: store.citySlug,
      cityState: formatStoreCityState(store),
      // Delivery-only: the address prices delivery on the server and is never shown.
      area: walkIns ? store.area : "",
      formattedAddress: walkIns ? store.formattedAddress : "",
      lat: walkIns ? storeLat : null,
      lng: walkIns ? storeLng : null,
      distanceKm,
      hideDistance,
      outsideLocalRadius: nationwide && outsideLocalRadius,
      acceptsWalkIns: walkIns,
      isInternal: Boolean(store.isInternal),
      nationwide,
      interstateDeliveryFeeKobo:
        typeof store.interstateDeliveryFeeKobo === "number" && store.interstateDeliveryFeeKobo > 0
          ? store.interstateDeliveryFeeKobo
          : null,
      offersDelivery: true,
      effectiveDeliveryRadiusKm,
    };

    if (withinRadius) {
      localNearby.push(dto);
    } else {
      nationwideOutside.push(dto);
    }
  }
  localNearby.sort((a, b) => a.distanceKm - b.distanceKm || a.displayName.localeCompare(b.displayName));
  nationwideOutside.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return { radiusKm, stores: [...localNearby, ...nationwideOutside] };
}

/** True when at least one selectable nationwide store is live (so no city needs to be waitlisted). */
export async function hasActiveNationwideStore(
  deps: PartnerStoreServiceDeps = {},
): Promise<boolean> {
  const allStores = await repoOf(deps).listAll();
  return allStores.some((s) => Boolean(s.nationwide) && isStoreSelectable(s));
}

// ---------------------------------------------------------------------------
// Store requests (unchanged)
// ---------------------------------------------------------------------------

export const submitStoreRequestSchema = z.object({
  placeId: z.string().trim().min(2, "Select a store from the search suggestions.").max(200),
  storeName: z.string().trim().min(2, "Enter the beauty store name.").max(120),
  formattedAddress: z.string().trim().max(240).default(""),
  area: z.string().trim().min(2, "Enter the neighbourhood or area.").max(100),
  city: z.string().trim().max(80).default(""),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lng: z.number().finite().min(-180).max(180).nullable().optional(),
});

export async function submitStoreRequest(
  rawInput: unknown,
  userId: string | null = null,
  deps: PartnerStoreServiceDeps = {},
): Promise<{ ok: true }> {
  const parsed = submitStoreRequestSchema.parse(rawInput);
  const now = clock(deps);
  await repoOf(deps).insertStoreRequest({
    placeId: parsed.placeId,
    storeName: parsed.storeName,
    storeNameNormalized: parsed.storeName.replace(/\s+/g, " ").toLowerCase(),
    formattedAddress: parsed.formattedAddress || null,
    area: parsed.area,
    areaNormalized: parsed.area.replace(/\s+/g, " ").toLowerCase(),
    city: parsed.city,
    lat: parsed.lat ?? null,
    lng: parsed.lng ?? null,
    userId,
    status: "open",
    createdAt: now,
    resolvedAt: null,
  });
  return { ok: true };
}

export async function listGroupedStoreRequests(
  deps: PartnerStoreServiceDeps = {},
): Promise<GroupedStoreRequestDto[]> {
  const openDocs = await repoOf(deps).listStoreRequests("open");
  const groups = new Map<string, GroupedStoreRequestDto>();
  for (const doc of openDocs) {
    const key = doc.placeId ? `place:${doc.placeId}` : `legacy:${doc.storeNameNormalized}::${doc.areaNormalized}`;
    const existing = groups.get(key);
    const iso = doc.createdAt.toISOString();
    if (existing) {
      existing.count += 1;
      if (iso > existing.latestAt) existing.latestAt = iso;
    } else {
      groups.set(key, {
        placeId: doc.placeId ?? null,
        storeName: doc.storeName,
        storeNameNormalized: doc.storeNameNormalized,
        formattedAddress: doc.formattedAddress ?? "",
        area: doc.area,
        areaNormalized: doc.areaNormalized,
        city: doc.city,
        lat: doc.lat ?? null,
        lng: doc.lng ?? null,
        count: 1,
        latestAt: iso,
      });
    }
  }
  return Array.from(groups.values()).sort((a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt));
}

export async function resolveStoreRequest(
  target: ResolveStoreRequestTarget,
  status: "onboarded" | "dismissed",
  deps: PartnerStoreServiceDeps = {},
): Promise<number> {
  return repoOf(deps).resolveStoreRequestGroup(
    {
      placeId: target.placeId?.trim() || null,
      storeNameNormalized: target.storeNameNormalized?.trim().toLowerCase(),
      areaNormalized: target.areaNormalized?.trim().toLowerCase(),
    },
    status,
    clock(deps),
  );
}
