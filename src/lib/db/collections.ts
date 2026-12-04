import type { Collection, Db, ObjectId } from "mongodb";

export const COLLECTION_NAMES = {
  users: "users",
  adminAssignments: "admin_assignments",
  emailLoginCodes: "email_login_codes",
  whatsappLoginCodes: "whatsapp_login_codes",
  settings: "settings",
  settingsAuditLogs: "settings_audit_logs",
  cities: "cities",
  recipientProfiles: "recipient_profiles",
  usernameRedirects: "username_redirects",
  cityWaitlist: "city_waitlist",
  catalogueProducts: "catalogue_products",
  brandSuggestions: "brand_suggestions",
  packagingOptions: "packaging_options",
  careCategories: "care_categories",
  partnerStores: "partner_stores",
  storeProducts: "store_products",
  storeProductStatuses: "store_product_statuses",
  storeRequests: "store_requests",
  productRequests: "product_requests",
  wishlists: "wishlists",
  baskets: "baskets",
  packages: "packages",
  giftItems: "gift_items",
  /** Store-bound credit ledger: what each store owes each recipient, per cycle and kind. */
  storeCreditEntries: "store_credit_entries",
  auditLogs: "audit_logs",
  carePasses: "care_passes",
  carePassRedemptions: "care_pass_redemptions",
  personalShopperOrders: "personal_shopper_orders",
  orders: "orders",
  paymentEvents: "payment_events",
  refundDues: "refund_dues",
  reminderConsents: "reminder_consents",
  vendors: "vendors",
  vendorPayables: "vendor_payables",
  addressAccessLogs: "address_access_logs",
  packageAlerts: "package_alerts",
  reminderDeliveries: "reminder_deliveries",
  contactInquiries: "contact_inquiries",
  partnerApplications: "partner_applications",
} as const;

export interface UserDocument {
  _id?: ObjectId;
  email: string;
  emailNormalized: string;
  name?: string | null;
  lastAuthProvider: "google" | "email-code" | "whatsapp-code";
  /** Updated on sign-in and throttled on authenticated requests for 24h activity metrics. */
  lastActiveAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdminAssignmentDocument {
  _id?: ObjectId;
  email: string;
  emailNormalized: string;
  role: "location_admin";
  cities: string[];
  zones: string[];
  /** Optional flat commission per delivered package in integer kobo. Falls back to settings default. */
  defaultCommissionKobo?: number | null;
  active: boolean;
  invitedByEmail: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface EmailLoginCodeDocument {
  _id?: ObjectId;
  email: string;
  emailNormalized: string;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface WhatsAppLoginCodeDocument {
  _id?: ObjectId;
  userId: string;
  phoneE164: string;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface SettingDocument {
  _id?: ObjectId;
  key: string;
  value: unknown;
  updatedAt: Date;
  updatedByEmail: string | null;
}

export interface SettingsAuditLogDocument {
  _id?: ObjectId;
  settingKey: string;
  actorUserId: string;
  actorEmail: string;
  changedAt: Date;
  oldValue: unknown;
  newValue: unknown;
}

export interface CityDocument {
  _id?: ObjectId;
  name: string;
  slug: string;
  countryCode: string;
  countryName: string;
  isOpen: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PrivateAddress {
  street: string;
  area: string;
  landmark?: string;
  deliveryNote?: string;
}

export interface RecipientLocationRecord {
  formattedAddress: string;
  area: string;
  city: string;
  citySlug: string;
  countryCode: string;
  lat: number;
  lng: number;
}

export type HeaderImageModerationStatus = "approved" | "pending" | "rejected";

export type BasketFundingMode = "me" | "friends_family" | "both";
/** Restock every 1 or 2 months. Stored 3s from before the limit are read as 2. */
export type RestockIntervalCycles = 1 | 2;
/**
 * Recipient account lifecycle status:
 * - active: normal operation
 * - paused_dormant: auto-paused after consecutive unredeemed funded cycles + inactivity (self-resumable)
 * - frozen: paused by Gumdrup admin (e.g. account recovery / dispute)
 * - closed: permanently closed / memorialized by Gumdrup admin
 */
export type AccountLifecycleStatus = "active" | "paused_dormant" | "frozen" | "closed";

export interface WhatsAppVerificationChallenge {
  pendingPhone: string;
  codeHash: string;
  salt: string;
  expiresAt: Date;
  attempts: number;
}

export interface HeaderImageRecord {
  key: string;
  url: string;
  contentType: string;
  sizeBytes: number;
  moderationStatus: HeaderImageModerationStatus;
  uploadedAt: Date;
  moderatedAt: Date | null;
}

export interface RecipientProfileDocument {
  _id?: ObjectId;
  userId: string;
  name: string;
  phone: string;
  /** Optional WhatsApp number (may differ from phone). Verified via 6-digit code. */
  whatsappPhone?: string | null;
  whatsappVerified?: boolean;
  whatsappVerifiedAt?: Date | null;
  /** Explicitly confirmed "I don't have WhatsApp" so email-only notifications are used. */
  noWhatsappConfirmed?: boolean;
  /** Active single-use WhatsApp OTP verification challenge (cleared once verified). */
  whatsappVerification?: WhatsAppVerificationChallenge | null;
  username: string | null;
  usernameNormalized: string | null;
  usernameChangedAt: Date | null;
  /**
   * Her restock day (YYYY-MM-DD): a date she picks and can change at any time. It repeats
   * every `restockIntervalCycles` months on the same day. Each cycle ends on a restock day.
   */
  restockDate: string | null;
  /** Restock every 1 (default) or 2 months, counted from `restockDate`. */
  restockIntervalCycles?: RestockIntervalCycles;
  /** Optional monthly goal in integer kobo. Her public page shows progress toward it. */
  monthlyGoalKobo?: number | null;
  city: string | null;
  citySlug: string | null;
  zone: string | null;
  address: PrivateAddress | null;
  /** Structured Places Autocomplete location (private; used for nearby store discovery & Personal Shopper confirmation). */
  location?: RecipientLocationRecord | null;
  waitlistedCity: string | null;
  headerImage: HeaderImageRecord | null;
  /** Private by default. When true, shows Top Carer badge on her public /[username] page. */
  showTopCarerPublicly?: boolean;
  /** Who pays for her basket. Defaults to "friends_family" when unset. */
  basketFundingMode?: BasketFundingMode;
  /** Opt-in (off by default) for "Set aside for myself" cycle reminders (email + optional WhatsApp). */
  selfBuyReminderConsent?: {
    optedIn: boolean;
    /** Defaults to true when optedIn is true and phone is saved; can be disabled independently. */
    whatsappOptedIn?: boolean;
    textVersion: string;
    consentedAt: Date;
    cancelledAt: Date | null;
  } | null;
  /** Account lifecycle state. Missing = "active". */
  accountStatus?: AccountLifecycleStatus;
  accountStatusReason?: string | null;
  accountStatusChangedAt?: Date | null;
  accountStatusChangedBy?: string | null;
  /** Timestamp of the most recent dormancy heads-up nudge sent before auto-pause. */
  dormancyNudgedAt?: Date | null;
  /** Last time she explicitly confirmed activity, resumed her basket, redeemed, or dispatched delivery. */
  lastConfirmedActiveAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UsernameRedirectDocument {
  _id?: ObjectId;
  oldUsernameNormalized: string;
  userId: string;
  targetUsernameNormalized: string;
  createdAt: Date;
}

export interface CityWaitlistDocument {
  _id?: ObjectId;
  name?: string;
  email: string;
  emailNormalized: string;
  countryName?: string;
  city: string;
  cityNormalized: string;
  userId: string | null;
  createdAt: Date;
}

export interface ProductBrandOption {
  id: string;
  name: string;
  active: boolean;
  /** Map of citySlug -> integer kobo selling price for this brand */
  cityPricesKobo: Record<string, number>;
}

export interface CatalogueProductDocument {
  _id?: ObjectId;
  slug: string;
  name: string;
  description: string;
  photoUrl: string;
  active: boolean;
  /** Map of citySlug -> integer kobo price (used for unbranded items; min fallback for branded items) */
  cityPricesKobo: Record<string, number>;
  /** Optional brand variants for items like pads, tampons, teas, chocolate. */
  brands?: ProductBrandOption[];
  createdAt: Date;
  updatedAt: Date;
}

export type BrandSuggestionStatus = "open" | "added" | "dismissed";

export interface BrandSuggestionDocument {
  _id?: ObjectId;
  productId: string;
  productName: string;
  citySlug: string;
  cityName: string;
  suggestedBrand: string;
  suggestedBrandNormalized: string;
  userId: string | null;
  status: BrandSuggestionStatus;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface PackagingOptionDocument {
  _id?: ObjectId;
  slug: string;
  name: string;
  description: string;
  /** Integer kobo price (>= 0). */
  priceKobo: number;
  /** Static image path (/images/packaging/...) or uploaded R2 public URL. */
  imageUrl: string;
  active: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CareCategoryDocument {
  _id?: ObjectId;
  slug: string;
  name: string;
  description: string;
  sortOrder: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface GeoPoint {
  type: "Point";
  /** [longitude, latitude] per GeoJSON / MongoDB 2dsphere spec. */
  coordinates: [number, number];
}

/** Store lifecycle. Admins create `invited`; the store completes setup to reach `pending_activation`; Root activates. */
export type PartnerStoreStatus =
  | "invited"
  | "pending_activation"
  | "active"
  | "disabled";

/** Payment-provider subaccount state. A store is selectable only when `active` AND `verified`. */
export type SubaccountStatus = "pending" | "verified" | "failed" | "disabled";

/** A bank change the store submitted. The old verified details stay live until Root approves this. */
export interface PendingBankChange {
  bankCode: string;
  bankName: string;
  /** AES-256-GCM ciphertext of VendorBankDetails. */
  bankDetailsEncrypted: string;
  bankLast4: string;
  resolvedAccountName: string;
  nameMatch: boolean;
  requestedByEmail: string;
  requestedAt: Date;
}

export interface StoreSetupReminderState {
  firstSentAt: Date | null;
  secondSentAt: Date | null;
}

/** Recorded electronic acceptance of the Gumdrup Partner Store Merchant Agreement. */
export interface MerchantAgreementAcceptance {
  version: string;
  acceptedAt: Date;
  acceptedByEmail: string;
  signatoryName: string;
  signatoryRole: string;
  acceptedIp?: string | null;
  userAgent?: string | null;
}

export interface PartnerStoreDocument {
  _id?: ObjectId;
  slug: string;
  /** Google Place ID of the store address (set by the store during setup). */
  placeId?: string | null;
  /** Registered business name. Compared against the resolved bank account name on activation. */
  name: string;
  branchName: string;
  city: string;
  citySlug: string;
  area: string;
  countryCode: string;
  formattedAddress: string;
  /** Null until the store completes setup with Places Autocomplete. */
  location: GeoPoint | null;
  phone: string;
  whatsappPhone: string;
  /** The WhatsApp number the store confirmed with a 6-digit code (E.164). Setup requires it. */
  whatsappVerifiedPhone?: string | null;
  whatsappVerifiedAt?: Date | null;
  /** Pending 6-digit WhatsApp code, same rules as a user's. */
  whatsappVerification?: WhatsAppVerificationChallenge | null;
  managerEmail: string;
  /** Normalized lowercase emails allowed to operate /partner for this store. */
  staffEmails: string[];
  /** AES-256-GCM encrypted VendorBankDetails. Used only to create the payment subaccount. */
  bankDetailsEncrypted: string;
  /** Provider bank code (e.g. "044"). Empty until the store completes setup. */
  bankCode?: string;
  bankName: string;
  bankLast4: string;
  /** Whether this partner store offers store-dispatched delivery (own rider / Bolt / inDrive). Defaults to true. */
  offersDelivery?: boolean;
  /** Optional per-store max delivery radius in km; falls back to settings.storeDiscoveryRadiusKm. */
  maxDeliveryRadiusKm?: number | null;
  /**
   * True for a Gumdrup-operated internal store: no Paystack subaccount is required
   * (100% of checkout settles directly into Gumdrup's main Paystack account).
   */
  isInternal?: boolean;
  /**
   * True when this store delivers nationwide regardless of distance or city,
   * appearing for every user across all cities (using `interstateDeliveryFeeKobo`
   * outside its local radius).
   */
  nationwide?: boolean;
  /** Flat delivery fee (integer kobo) charged when drop-off is outside this store's local radius. */
  interstateDeliveryFeeKobo?: number | null;
  /**
   * The store's choice: does it serve walk-in customers at the counter? Missing = true.
   * A store that does not is "delivery only": no counter redemption, address never shown.
   */
  acceptsWalkIns?: boolean;
  /**
   * Catalogue import: the store's last confirmed header mapping (normalized header -> field or
   * "ignore"), so the next upload skips the mapping step.
   */
  catalogueImportMapping?: Record<string, string>;
  /** Catalogue import: sheet category value (normalized) -> Gumdrup category ID, remembered per store. */
  catalogueCategoryChoices?: Record<string, string>;
  /** Catalogue import: the category for products with no category, remembered per store. */
  catalogueDefaultCategoryId?: string | null;
  /** Admin hide switch for the public shop page (gumdrup.com/s/<slug>). */
  shopPageHiddenAt?: Date | null;
  shopPageHiddenByEmail?: string | null;
  /** When the store confirmed it can handle deliveries. Required before activation. */
  deliveryConfirmedAt?: Date | null;
  /** Recorded acceptance of the Gumdrup Partner Store Merchant Agreement. Required before setup completion & activation. */
  merchantAgreement?: MerchantAgreementAcceptance | null;
  /** Africa/Lagos date (YYYY-MM-DD) the daily Purchases digest was last claimed for. */
  purchasesDigestSentOn?: string | null;
  status: PartnerStoreStatus;
  /** Kept in sync with `status === "active"` so existing `active: true` filters stay correct. */
  active: boolean;
  subaccountCode: string | null;
  subaccountStatus: SubaccountStatus;
  subaccountFailureReason?: string | null;
  /** Account name returned by the provider's account-resolve call. */
  resolvedAccountName?: string | null;
  /** Whether `resolvedAccountName` matches `name` (case-insensitive, punctuation and "Ltd" ignored). */
  nameMatch?: boolean;
  /** Root override of a name mismatch, with the note that justified it. */
  nameMatchOverride?: { note: string; byEmail: string; at: Date } | null;
  pendingBankChange?: PendingBankChange | null;
  bankChangedAt?: Date | null;
  invitedByEmail?: string | null;
  invitedAt?: Date | null;
  setupCompletedAt?: Date | null;
  activatedAt?: Date | null;
  setupReminders?: StoreSetupReminderState;
  /** Set after the final setup reminder so the inviting admin can follow up. */
  setupStalledAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type StoreProductApprovalStatus = "pending" | "approved" | "rejected";

export interface StoreProductDocument {
  _id?: ObjectId;
  storeId: string;
  categoryId: string;
  name: string;
  description: string;
  brandName?: string | null;
  photoUrl: string;
  /** Integer kobo shelf price (store can update freely once approved). */
  priceKobo: number;
  /** In stock / out of stock flag (not a count). Missing = in stock. */
  inStock?: boolean;
  /** Store's own product code, when its catalogue export has one. Matches re-uploads first. */
  sku?: string | null;
  /** normalize(name) + "|" + normalize(brand): matches re-uploads when there is no SKU. */
  matchKey?: string;
  /** SHA-256 (16 hex) of the image link the photo was imported from; never the link itself. */
  photoSourceHash?: string | null;
  /**
   * Automatic photo check (OpenAI moderation). `flagged`: the photo is hidden (photoUrl cleared)
   * and the store is told. `pending`: the check couldn't run yet. Missing = not checked (older photos).
   */
  photoModeration?: {
    status: "approved" | "pending" | "flagged";
    checkedAt: Date | null;
    flaggedPhotoUrl?: string | null;
    /** Set when an admin confirmed the automatic check: it leaves the moderation queue. */
    reviewedByEmail?: string | null;
  } | null;
  /** Admin hide switch (root / location admin): who hid it and why. Hidden = approvalStatus "rejected". */
  hiddenByEmail?: string | null;
  hiddenAt?: Date | null;
  approvalStatus: StoreProductApprovalStatus;
  rejectionReason?: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** What the store says about sourcing a paid-for product. Advisory only: never blocks redemption. */
export type StoreFulfilmentStatus = "unmarked" | "ready" | "sourcing" | "cannot_source";

/**
 * The store's per-product note for its Purchases tab. Paid purchases themselves are
 * computed from paid gift lines and never stored. Nothing in credit, redemption or
 * payments reads this record.
 */
export interface StoreProductStatusDocument {
  _id?: ObjectId;
  storeId: string;
  productId: string;
  fulfilmentStatus: StoreFulfilmentStatus;
  updatedAt: Date;
  /** Store user who made the last change. */
  updatedBy: string;
  /** Optional units on hand, entered by the store. Null when not tracked. */
  onHandQty?: number | null;
  onHandUpdatedAt?: Date | null;
  /** Women already emailed that this product cannot be sourced (each is emailed once). */
  cannotSourceNotifiedRecipientIds?: string[];
}

export type StoreRequestStatus = "open" | "onboarded" | "dismissed";

export type ProductRequestStatus = "open" | "added" | "declined";

export interface ProductRequestDocument {
  _id?: ObjectId;
  storeId: string;
  storeName: string;
  requesterUserId: string;
  requesterName: string;
  requesterEmail: string;
  productName: string;
  brandName?: string | null;
  notes?: string | null;
  referenceUrl?: string | null;
  photoUrl?: string | null;
  status: ProductRequestStatus;
  /** Set when an admin sources and adds this product to the store's catalogue. */
  addedProductId?: string | null;
  adminNote?: string | null;
  resolvedByEmail?: string | null;
  resolvedAt?: Date | null;
  notifiedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoreRequestDocument {
  _id?: ObjectId;
  /** Canonical Places API placeId used to consolidate duplicate requests. */
  placeId?: string | null;
  storeName: string;
  storeNameNormalized: string;
  formattedAddress?: string | null;
  area: string;
  areaNormalized: string;
  city: string;
  lat?: number | null;
  lng?: number | null;
  userId?: string | null;
  status: StoreRequestStatus;
  createdAt: Date;
  resolvedAt?: Date | null;
}

export interface WishlistItemRecord {
  /** The basket this item belongs to (exactly one). */
  basketId: string;
  productId: string;
  quantity?: number;
  storeId?: string | null;
  storeName?: string | null;
  brandId?: string | null;
  brandName?: string | null;
  addedAt: Date;
}

export interface WishlistDocument {
  _id?: ObjectId;
  userId: string;
  items: WishlistItemRecord[];
  updatedAt: Date;
}

export type BasketStatus = "draft" | "open" | "funded" | "closed";

/**
 * A basket on her list ("Period care", "Skincare"), pinned to ONE store. Baskets carry
 * over between cycles; the store lock is per cycle (`lockedCycleId`), so the next cycle
 * starts unlocked. A store appears in at most one of her baskets.
 */
export interface BasketDocument {
  _id?: ObjectId;
  recipientId: string;
  /** Max 40 characters. */
  name: string;
  /** Unique per recipient; used in /[username]/[slug]. Fixed after the first paid gift. */
  slug: string;
  /** 1 is first. Display order and default selection only; never moves money. */
  priority: number;
  storeId: string | null;
  storeName: string | null;
  /** Cycle (package id) the current store lock applies to. */
  lockedCycleId: string | null;
  storeLockedAt: Date | null;
  /** Set by the very first paid gift ever; after that the slug never changes. */
  slugLockedAt: Date | null;
  /** True once any gift has been paid to this basket. Such a basket can be closed, not deleted. */
  hasPaidGifts: boolean;
  /**
   * Her choice: may this basket be fulfilled by a Personal Shopper delivery? Missing = true.
   * Off hides delivery gifting and refuses dispatch. Never off at a delivery-only store.
   */
  allowShopper?: boolean;
  status: BasketStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type PackageStatus = "open" | "locked" | "shipped" | "delivered";

export type FulfilmentStatus =
  | "collecting"
  | "open"
  | "claimed"
  | "vendor_assigned"
  | "vendor_paid"
  | "packed"
  | "out_for_delivery"
  | "delivered"
  | "failed";

export interface PackageDocument {
  _id?: ObjectId;
  userId: string;
  cycleStartDate: string;
  shipDate: string;
  giftingCutoffDate: string;
  city: string;
  citySlug: string;
  zone: string;
  status: PackageStatus;
  /** Phase 4 fulfilment workflow status. Starts as "collecting" until basket full or cutoff passes with >=1 paid item. */
  fulfilmentStatus?: FulfilmentStatus;
  openedAt?: Date | null;
  claimedByEmail?: string | null;
  claimedAt?: Date | null;
  vendorId?: string | null;
  vendorName?: string | null;
  vendorAssignedAt?: Date | null;
  vendorPaidAt?: Date | null;
  packedAt?: Date | null;
  outForDeliveryAt?: Date | null;
  deliveredAt?: Date | null;
  failedAt?: Date | null;
  failureReason?: string | null;
  /** Projected/earned flat commission in integer kobo. */
  commissionKobo?: number | null;
  /** Optional root override for this specific package (integer kobo). */
  commissionOverrideKobo?: number | null;
  commissionEarnedAt?: Date | null;
  vendorCostKobo?: number | null;
  totalValueKobo: number;
  /** Order whose payment covered this package's delivery fee (charged once per package). */
  deliveryCoveredByOrderId?: string | null;
  /** Order whose payment covered this package's packaging fee (charged once per package). */
  packagingCoveredByOrderId?: string | null;
  /**
   * Baskets she has already used this cycle (Personal Shopper sent, or shopped in store).
   * They take no more gifts until every basket is closed and the cycle rolls over.
   */
  closedBasketIds?: string[];
  /** basketId -> order that claimed Personal Shopper & Delivery for that basket this cycle. */
  personalShopperCoverage?: Record<string, string>;
  /** Timestamp when recipient was emailed/WhatsApp'd that this cycle's basket is ready (idempotent). */
  recipientReadyNotifiedAt?: Date | null;
  /** Locked packaging selection once the first contributor's payment settles. */
  packagingOptionId?: string | null;
  packagingOptionName?: string | null;
  packagingPriceKobo?: number | null;
  packagingImageUrl?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type GiftItemStatus = "free" | "held" | "gifted";

/** One lockable slot per (package, product). Locks are taken with atomic conditional updates. */
export interface GiftItemDocument {
  _id?: ObjectId;
  packageId: string;
  productId: string;
  status: GiftItemStatus;
  holdToken: string | null;
  holdExpiresAt: Date | null;
  orderId: string | null;
  giftedAt: Date | null;
  updatedAt: Date;
}

export type StoreCreditEntryType = "credit" | "debit" | "rollover" | "adjustment";

/** Goods credit pays only for goods; delivery credit pays only delivery fees (concierge + trip). */
export type StoreCreditKind = "goods" | "delivery";

/**
 * One line in the store-bound credit ledger. The store already holds the money;
 * an entry records how much that store owes the recipient. Balance is the sum of
 * `amountKobo` over entries. There is deliberately no mutable balance field anywhere.
 */
export interface StoreCreditEntryDocument {
  _id?: ObjectId;
  /** Unique key so replayed webhooks, retries and concurrent rollovers never double-post. */
  idempotencyKey: string;
  recipientId: string;
  storeId: string;
  /** The cycle (package id) this entry belongs to. */
  cycleId: string;
  /** Basket the money was gifted to. Tracing only: balances are per store, not per basket. */
  basketId?: string | null;
  kind: StoreCreditKind;
  type: StoreCreditEntryType;
  /** Signed integer kobo: positive adds to her balance at this store, negative spends it. */
  amountKobo: number;
  orderId?: string | null;
  redemptionId?: string | null;
  note?: string | null;
  actorEmail?: string | null;
  createdAt: Date;
}

/** General audit trail for store, bank and money actions (settings keep their own log). */
export interface AuditLogDocument {
  _id?: ObjectId;
  action: string;
  entityType: "store" | "credit" | "order" | "basket" | "store_product" | "recipient";
  entityId: string;
  actorEmail: string;
  note: string | null;
  details: Record<string, unknown>;
  createdAt: Date;
}

export interface CarePassDocument {
  _id?: ObjectId;
  userId: string;
  /** Unambiguous 6-character capitalize backup code (e.g. GD4K9P). */
  code: string;
  /** Per-pass random hex secret used to sign the QR payload (non-PII). */
  tokenSecret: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CarePassRedemptionStatus =
  | "awaiting_pin"
  | "insufficient_credits"
  | "completed"
  | "cancelled"
  | "expired"
  | "locked";

export interface CarePassRedemptionDocument {
  _id?: ObjectId;
  ownerUserId: string;
  recipientFirstName: string;
  packageId: string;
  cycleStartDate: string;
  storeId: string;
  storeName: string;
  cashierEmail: string;
  /** Till total the cashier entered (integer kobo). */
  tillAmountKobo: number;
  /** Amount this redemption spends from her goods credit at this store: min(till, balance). */
  requestedAmountKobo: number;
  /** Part of the till total she pays at the counter herself: till - requested. */
  counterShortfallKobo: number;
  /** Snapshot of her goods credit at this store at request time (never shown to cashier). */
  availableAtRequestKobo: number;
  covered: boolean;
  /** Kept for the existing DTO shape; always false now that credit is store-bound. */
  crossStoreNotice: boolean;
  /** True when completing this walk-in will close an unfilled collecting basket early. */
  closesBasketEarly?: boolean;
  earlyCloseBasketName?: string | null;
  earlyCloseGiftedCount?: number;
  earlyCloseListedCount?: number;
  earlyCloseCutoffDate?: string | null;
  /** True when completing this walk-in spends her remaining goods credit while she holds delivery credit here. */
  willStrandDeliveryCredit?: boolean;
  strandedDeliveryCreditKobo?: number;
  pinHash: string | null;
  pinSalt: string | null;
  /** Cleared immediately once status leaves awaiting_pin. Never returned to partner/cashier APIs. */
  pinCode: string | null;
  attempts: number;
  maxAttempts: number;
  status: CarePassRedemptionStatus;
  receiptCode: string | null;
  expiresAt: Date;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type PersonalShopperOrderStatus =
  | "awaiting_recipient"
  | "open"
  | "claimed"
  | "shopping"
  | "out_for_delivery"
  | "delivered";

/**
 * What the store spent from her goods credit for a Personal Shopper delivery,
 * backed by a till receipt photo. She approves it in the app (no live PIN);
 * approving debits her credit at the store, exactly like a till redemption.
 */
export type TillSpendStatus = "pending" | "approved" | "declined";

export interface TillSpendRecord {
  amountKobo: number;
  receiptPhotoUrl: string;
  status: TillSpendStatus;
  submittedByEmail: string;
  submittedAt: Date;
  /** Channels her approval request went out on ("whatsapp", "email"). */
  notifiedChannels: string[];
  decidedAt: Date | null;
  declineReason: string | null;
  /** Care Pass redemption written when she approves. */
  redemptionId: string | null;
  receiptCode: string | null;
  /** Set when still pending 48h after delivery and handed to Gumdrup support. */
  escalatedAt: Date | null;
}

export interface PersonalShopperOrderDocument {
  _id?: ObjectId;
  /** Unique per (package, basket): one Personal Shopper booking per basket per cycle. */
  packageId: string;
  basketId: string;
  basketName: string;
  cycleStartDate: string;
  ownerUserId: string;
  recipientName: string;
  recipientPhone: string;
  /** Verified WhatsApp phone (null when opted out). */
  recipientWhatsappPhone?: string | null;
  deliveryAddress: string;
  deliveryArea: string;
  deliveryCity: string;
  storeId: string;
  storeName: string;
  distanceKm: number;
  paidOrderReference: string;
  payerType: OrderPayerType;
  /** Delivery credit written at payment: store concierge share + quoted delivery cost (integer kobo). */
  feePaidKobo: number;
  /** Concierge fee locked at payment from her list total at that time. Never recomputed. */
  conciergeFeeKobo: number;
  /** Store's 75% of the concierge fee (integer kobo). */
  storeConciergeShareKobo: number;
  /** Delivery cost quoted at payment (integer kobo). */
  quotedDeliveryCostKobo: number;
  /** Delivery cost recomputed at dispatch from the real distance (integer kobo, null until dispatch). */
  dispatchDeliveryCostKobo: number | null;
  /** Delivery credit spent at dispatch: up to store concierge share + dispatch delivery cost (integer kobo). */
  deliveryCreditSpentKobo: number;
  /**
   * Concierge share + dispatch delivery cost NOT covered by her delivery credit (integer kobo).
   * The store calls her and collects it before dispatching. Missing on older orders = 0.
   */
  balanceDueKobo?: number;
  /** Optional rider tracking link / note the store adds when it marks the order dispatched. */
  trackingUrl?: string | null;
  trackingNote?: string | null;
  /** True when recipient chose a one-off drop-off address different from her saved home address. */
  customLocationUsed?: boolean;
  /** Timestamp when recipient initiated dispatch to the partner store (starts 20-min timer). */
  dispatchedAt?: Date | null;
  status: PersonalShopperOrderStatus;
  claimedByEmail: string | null;
  claimedAt: Date | null;
  shoppingStartedAt: Date | null;
  /** Linked Care Pass redemption ID once till total is verified with the customer's 4-digit PIN. */
  redemptionId: string | null;
  tillAmountKobo: number | null;
  tillReceiptPhotoUrl: string | null;
  /** Receipt-backed till spend she approves in the app (replaces the live PIN for deliveries). */
  tillSpend?: TillSpendRecord | null;
  outForDeliveryAt: Date | null;
  deliveredAt: Date | null;
  alertSentAt: Date | null;
  alertChannels: string[];
  /** Set when Layer 3 cron escalates an order unclaimed past 20 minutes. */
  escalatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type OrderStatus = "pending" | "paid" | "failed" | "needs_review";
/** `credited`: the slot went to another giver, but the money still became credit at the store. */
export type OrderLineStatus = "pending" | "gifted" | "credited";
export type OrderPayerType = "giver" | "owner";

/** What the order pays for. Every kind is a split payment to the pinned store's subaccount. */
/**
 * `delivery_shortfall` and `rider_topup` are legacy (no longer created: the store now collects
 * any delivery balance by phone). Kept so older orders still read and settle as delivery credit.
 */
export type OrderKind = "gift" | "delivery_shortfall" | "rider_topup";

export interface OrderLine {
  productId: string;
  quantity?: number;
  brandId?: string | null;
  brandName?: string | null;
  name: string;
  priceKobo: number;
  status: OrderLineStatus;
  packageId: string;
}

/** Line breakdown computed on the server and frozen on the order. */
export interface OrderLineBreakdown {
  goodsKobo: number;
  conciergeFeeKobo: number;
  conciergeStoreShareKobo: number;
  deliveryCostKobo: number;
  /** VAT-inclusive: Gumdrup's fee lines plus `vatKobo`. */
  serviceChargeKobo: number;
  /** Output VAT Gumdrup charged (on its service fee + concierge cut). Absent on orders before VAT. */
  vatKobo?: number;
  totalKobo: number;
  storeShareKobo: number;
  gumdrupShareKobo: number;
}

export type FeeBearer = "gumdrup" | "giver";

/** Exactly what the provider was told: one flat split to one subaccount. */
export interface OrderSplitSnapshot {
  /** Null for a Gumdrup internal store whose checkout settles directly into Gumdrup's main Paystack account. */
  subaccountCode: string | null;
  storeShareKobo: number;
  feeBearer: FeeBearer;
}

/** Settings values the order was charged under, so later setting changes never alter it. */
export interface OrderFeeSnapshot {
  serviceFeePercent: number;
  serviceFeeMinKobo: number;
  /** Goods service charge cap before VAT (absent on orders before the cap; 0 = uncapped). */
  serviceFeeMaxKobo?: number;
  conciergePercent: number;
  conciergeStoreSharePercent: number;
  conciergeMinKobo: number;
  conciergeMaxKobo: number;
  deliveryBaseKobo: number;
  deliveryPerStepKobo: number;
  deliveryStepKm: number;
  /** Fee settings the split safety check ran under. */
  providerFeePercent: number;
  providerFeeCapKobo: number;
  providerFeeFlatKobo: number;
  stampDutyKobo: number;
  stampDutyThresholdKobo: number;
  feeSafetyMarginKobo: number;
  /** VAT rate charged (absent on orders before VAT). */
  vatPercent?: number;
  itemsPerBasket: number;
  holdMinutes: number;
  paymentHoldMinutes: number;
}

export interface OrderDocument {
  _id?: ObjectId;
  reference: string;
  kind: OrderKind;
  packageId: string;
  /** Every gift targets exactly one basket. */
  basketId: string;
  basketName: string;
  ownerUserId: string;
  /** The store whose subaccount receives `storeShareKobo`, and where her credit is redeemable. */
  storeId: string;
  storeName: string;
  payerType: OrderPayerType;
  status: OrderStatus;
  holdToken: string;
  giver: {
    displayName: string | null;
    anonymous: boolean;
    /** Anonymous givers are excluded from Top Carer unless they explicitly opt in. */
    topCarerOptIn?: boolean;
    note: string | null;
    /** Private. Used for the receipt and (only with consent) reminders. */
    email: string;
  };
  lines: OrderLine[];
  itemSubtotalKobo: number;
  serviceChargeKobo: number;
  storeShareKobo: number;
  totalKobo: number;
  /** True when concierge + delivery lines were bought in this checkout. */
  deliveryIncluded: boolean;
  lineBreakdown: OrderLineBreakdown;
  splitSnapshot: OrderSplitSnapshot;
  /** Linked Personal Shopper order for delivery_shortfall / rider_topup orders. */
  personalShopperOrderId?: string | null;
  /** Provider fees + stamp duty estimated by the split safety check at checkout (integer kobo). */
  estimatedProviderFeesKobo: number;
  /** Output VAT Gumdrup charged on this order (owed to FIRS, not revenue). */
  vatKobo?: number;
  /** Input VAT inside the estimated provider fee (estimate × VAT / (100 + VAT)). */
  estimatedProviderVatKobo?: number;
  /** Input VAT inside the processor charge the provider reported at payment. */
  providerVatKobo?: number | null;
  /** Gumdrup's revenue from this order (service charge + its concierge share), recorded on settlement. */
  gumdrupRevenueKobo: number | null;
  /** Exact gross amount confirmed paid by the payment provider (integer kobo). */
  paidAmountKobo: number | null;
  /** Processor fee reported by the provider (integer kobo). */
  processorChargeKobo: number | null;
  /** Provider's transaction identifier recorded at settlement (used for refunds/reconciliation). */
  providerReference: string | null;
  snapshot: OrderFeeSnapshot;
  reminderConsent: {
    given: boolean;
    textVersion: string;
    at: Date;
    whatsappPhone?: string | null;
  } | null;
  provider: string;
  providerSessionId: string | null;
  createdAt: Date;
  paidAt: Date | null;
}

export interface PaymentEventDocument {
  _id?: ObjectId;
  eventId: string;
  reference: string;
  type: string;
  receivedAt: Date;
}

/** Payments Root must review: wrong amount, or the provider did not confirm the store split. */
export type RefundDueKind = "amount_mismatch" | "split_not_applied";
export type RefundDueStatus = "due" | "refunded";

export interface RefundDueDocument {
  _id?: ObjectId;
  orderId: string;
  reference: string;
  /** Empty string for non-item refunds (delivery, amount mismatch). */
  productId: string;
  productName: string;
  kind: RefundDueKind;
  amountKobo: number;
  giverEmail: string;
  status: RefundDueStatus;
  note: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface ReminderConsentDocument {
  _id?: ObjectId;
  orderId: string;
  email: string;
  emailNormalized?: string;
  /** Optional WhatsApp phone captured when giver opts into WhatsApp cycle reminders (private). */
  whatsappPhone?: string | null;
  ownerUserId: string;
  /** Product IDs the giver paid for last time, used for one-tap "Fill basket". */
  lastProductIds?: string[];
  /** The basket the giver last funded; the "Fill basket" link points to it. */
  lastBasketId?: string | null;
  textVersion: string;
  consentedAt: Date;
  cancelledAt?: Date | null;
}

export type ReminderDeliveryKind = "giver" | "owner";

export interface ReminderDeliveryDocument {
  _id?: ObjectId;
  packageId: string;
  kind: ReminderDeliveryKind;
  recipientEmailNormalized: string;
  channel: string;
  sentAt: Date;
}

export interface VendorDocument {
  _id?: ObjectId;
  ownerAdminEmail: string;
  city: string;
  citySlug: string;
  name: string;
  address: string;
  phone: string;
  /** AES-256-GCM ciphertext of VendorBankDetails. Never sent to non-root sessions. */
  bankDetailsEncrypted: string;
  bankName: string;
  bankLast4: string;
  /** Map of catalogue productId -> agreed vendor unit cost in integer kobo. */
  itemPricesKobo: Record<string, number>;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface VendorPayableLine {
  productId: string;
  name: string;
  quantity: number;
  unitCostKobo: number;
  lineTotalKobo: number;
}

export type VendorPayableStatus = "unpaid" | "paid";

export interface VendorPayableDocument {
  _id?: ObjectId;
  packageId: string;
  vendorId: string;
  vendorName: string;
  city: string;
  citySlug: string;
  ownerAdminEmail: string;
  lines: VendorPayableLine[];
  totalCostKobo: number;
  status: VendorPayableStatus;
  paymentReference: string | null;
  paidByEmail: string | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AddressAccessLogDocument {
  _id?: ObjectId;
  packageId: string;
  adminEmail: string;
  adminRole: "root" | "location_admin";
  viewedAt: Date;
}

export interface PackageAlertDocument {
  _id?: ObjectId;
  packageId: string;
  recipientEmail: string;
  recipientRole: "root" | "location_admin";
  channel: string;
  sentAt: Date;
}

export type ContactInquiryTopic =
  | "general"
  | "support"
  | "refund"
  | "privacy"
  | "press";

export interface ContactInquiryDocument {
  _id?: ObjectId;
  name: string;
  email: string;
  topic: ContactInquiryTopic;
  orderReference?: string | null;
  message: string;
  status: "open" | "resolved";
  createdAt: Date;
}

export type PartnerStoreType =
  | "pharmacy"
  | "supermarket"
  | "health_beauty"
  | "other";

export type PartnerApplicationStatus =
  | "new"
  | "reviewed"
  | "onboarded"
  | "dismissed";

export interface PartnerApplicationDocument {
  _id?: ObjectId;
  storeName: string;
  branchName: string;
  storeType: PartnerStoreType;
  city: string;
  area: string;
  contactName: string;
  email: string;
  phone: string;
  whatsappPhone: string;
  estimatedSkus?: string | null;
  notes?: string | null;
  status: PartnerApplicationStatus;
  createdAt: Date;
  updatedAt: Date;
}

export function getCollections(db: Db): {
  users: Collection<UserDocument>;
  adminAssignments: Collection<AdminAssignmentDocument>;
  emailLoginCodes: Collection<EmailLoginCodeDocument>;
  whatsappLoginCodes: Collection<WhatsAppLoginCodeDocument>;
  settings: Collection<SettingDocument>;
  settingsAuditLogs: Collection<SettingsAuditLogDocument>;
  cities: Collection<CityDocument>;
  recipientProfiles: Collection<RecipientProfileDocument>;
  usernameRedirects: Collection<UsernameRedirectDocument>;
  cityWaitlist: Collection<CityWaitlistDocument>;
  catalogueProducts: Collection<CatalogueProductDocument>;
  brandSuggestions: Collection<BrandSuggestionDocument>;
  packagingOptions: Collection<PackagingOptionDocument>;
  careCategories: Collection<CareCategoryDocument>;
  partnerStores: Collection<PartnerStoreDocument>;
  storeProducts: Collection<StoreProductDocument>;
  storeProductStatuses: Collection<StoreProductStatusDocument>;
  storeRequests: Collection<StoreRequestDocument>;
  productRequests: Collection<ProductRequestDocument>;
  wishlists: Collection<WishlistDocument>;
  baskets: Collection<BasketDocument>;
  packages: Collection<PackageDocument>;
  giftItems: Collection<GiftItemDocument>;
  storeCreditEntries: Collection<StoreCreditEntryDocument>;
  auditLogs: Collection<AuditLogDocument>;
  carePasses: Collection<CarePassDocument>;
  carePassRedemptions: Collection<CarePassRedemptionDocument>;
  personalShopperOrders: Collection<PersonalShopperOrderDocument>;
  orders: Collection<OrderDocument>;
  paymentEvents: Collection<PaymentEventDocument>;
  refundDues: Collection<RefundDueDocument>;
  reminderConsents: Collection<ReminderConsentDocument>;
  vendors: Collection<VendorDocument>;
  vendorPayables: Collection<VendorPayableDocument>;
  addressAccessLogs: Collection<AddressAccessLogDocument>;
  packageAlerts: Collection<PackageAlertDocument>;
  reminderDeliveries: Collection<ReminderDeliveryDocument>;
  contactInquiries: Collection<ContactInquiryDocument>;
  partnerApplications: Collection<PartnerApplicationDocument>;
} {
  return {
    users: db.collection<UserDocument>(COLLECTION_NAMES.users),
    adminAssignments: db.collection<AdminAssignmentDocument>(
      COLLECTION_NAMES.adminAssignments,
    ),
    emailLoginCodes: db.collection<EmailLoginCodeDocument>(
      COLLECTION_NAMES.emailLoginCodes,
    ),
    whatsappLoginCodes: db.collection<WhatsAppLoginCodeDocument>(
      COLLECTION_NAMES.whatsappLoginCodes,
    ),
    settings: db.collection<SettingDocument>(COLLECTION_NAMES.settings),
    settingsAuditLogs: db.collection<SettingsAuditLogDocument>(
      COLLECTION_NAMES.settingsAuditLogs,
    ),
    cities: db.collection<CityDocument>(COLLECTION_NAMES.cities),
    recipientProfiles: db.collection<RecipientProfileDocument>(
      COLLECTION_NAMES.recipientProfiles,
    ),
    usernameRedirects: db.collection<UsernameRedirectDocument>(
      COLLECTION_NAMES.usernameRedirects,
    ),
    cityWaitlist: db.collection<CityWaitlistDocument>(
      COLLECTION_NAMES.cityWaitlist,
    ),
    catalogueProducts: db.collection<CatalogueProductDocument>(
      COLLECTION_NAMES.catalogueProducts,
    ),
    brandSuggestions: db.collection<BrandSuggestionDocument>(
      COLLECTION_NAMES.brandSuggestions,
    ),
    packagingOptions: db.collection<PackagingOptionDocument>(
      COLLECTION_NAMES.packagingOptions,
    ),
    careCategories: db.collection<CareCategoryDocument>(
      COLLECTION_NAMES.careCategories,
    ),
    partnerStores: db.collection<PartnerStoreDocument>(
      COLLECTION_NAMES.partnerStores,
    ),
    storeProducts: db.collection<StoreProductDocument>(
      COLLECTION_NAMES.storeProducts,
    ),
    storeProductStatuses: db.collection<StoreProductStatusDocument>(
      COLLECTION_NAMES.storeProductStatuses,
    ),
    storeRequests: db.collection<StoreRequestDocument>(
      COLLECTION_NAMES.storeRequests,
    ),
    productRequests: db.collection<ProductRequestDocument>(
      COLLECTION_NAMES.productRequests,
    ),
    wishlists: db.collection<WishlistDocument>(COLLECTION_NAMES.wishlists),
    baskets: db.collection<BasketDocument>(COLLECTION_NAMES.baskets),
    packages: db.collection<PackageDocument>(COLLECTION_NAMES.packages),
    giftItems: db.collection<GiftItemDocument>(COLLECTION_NAMES.giftItems),
    storeCreditEntries: db.collection<StoreCreditEntryDocument>(
      COLLECTION_NAMES.storeCreditEntries,
    ),
    auditLogs: db.collection<AuditLogDocument>(COLLECTION_NAMES.auditLogs),
    carePasses: db.collection<CarePassDocument>(COLLECTION_NAMES.carePasses),
    carePassRedemptions: db.collection<CarePassRedemptionDocument>(
      COLLECTION_NAMES.carePassRedemptions,
    ),
    personalShopperOrders: db.collection<PersonalShopperOrderDocument>(
      COLLECTION_NAMES.personalShopperOrders,
    ),
    orders: db.collection<OrderDocument>(COLLECTION_NAMES.orders),
    paymentEvents: db.collection<PaymentEventDocument>(
      COLLECTION_NAMES.paymentEvents,
    ),
    refundDues: db.collection<RefundDueDocument>(COLLECTION_NAMES.refundDues),
    reminderConsents: db.collection<ReminderConsentDocument>(
      COLLECTION_NAMES.reminderConsents,
    ),
    vendors: db.collection<VendorDocument>(COLLECTION_NAMES.vendors),
    vendorPayables: db.collection<VendorPayableDocument>(
      COLLECTION_NAMES.vendorPayables,
    ),
    addressAccessLogs: db.collection<AddressAccessLogDocument>(
      COLLECTION_NAMES.addressAccessLogs,
    ),
    packageAlerts: db.collection<PackageAlertDocument>(
      COLLECTION_NAMES.packageAlerts,
    ),
    reminderDeliveries: db.collection<ReminderDeliveryDocument>(
      COLLECTION_NAMES.reminderDeliveries,
    ),
    contactInquiries: db.collection<ContactInquiryDocument>(
      COLLECTION_NAMES.contactInquiries,
    ),
    partnerApplications: db.collection<PartnerApplicationDocument>(
      COLLECTION_NAMES.partnerApplications,
    ),
  };
}
