import type { Collection, Db, ObjectId } from "mongodb";

export const COLLECTION_NAMES = {
  users: "users",
  adminAssignments: "admin_assignments",
  emailLoginCodes: "email_login_codes",
  settings: "settings",
  settingsAuditLogs: "settings_audit_logs",
  cities: "cities",
  recipientProfiles: "recipient_profiles",
  usernameRedirects: "username_redirects",
  cityWaitlist: "city_waitlist",
  catalogueProducts: "catalogue_products",
  wishlists: "wishlists",
  packages: "packages",
} as const;

export interface UserDocument {
  _id?: ObjectId;
  email: string;
  emailNormalized: string;
  name?: string | null;
  lastAuthProvider: "google" | "email-code";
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

export type HeaderImageModerationStatus = "approved" | "pending" | "rejected";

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
  username: string | null;
  usernameNormalized: string | null;
  usernameChangedAt: Date | null;
  lastPeriodStartDate: string | null;
  cycleLengthDays: number | null;
  city: string | null;
  citySlug: string | null;
  zone: string | null;
  address: PrivateAddress | null;
  waitlistedCity: string | null;
  headerImage: HeaderImageRecord | null;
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
  email: string;
  emailNormalized: string;
  countryName?: string;
  city: string;
  cityNormalized: string;
  userId: string | null;
  createdAt: Date;
}

export interface CatalogueProductDocument {
  _id?: ObjectId;
  slug: string;
  name: string;
  description: string;
  photoUrl: string;
  active: boolean;
  /** Map of citySlug -> integer kobo price */
  cityPricesKobo: Record<string, number>;
  createdAt: Date;
  updatedAt: Date;
}

export interface WishlistItemRecord {
  productId: string;
  addedAt: Date;
}

export interface WishlistDocument {
  _id?: ObjectId;
  userId: string;
  items: WishlistItemRecord[];
  updatedAt: Date;
}

export type PackageStatus = "open" | "locked" | "shipped" | "delivered";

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
  totalValueKobo: number;
  createdAt: Date;
  updatedAt: Date;
}

export function getCollections(db: Db): {
  users: Collection<UserDocument>;
  adminAssignments: Collection<AdminAssignmentDocument>;
  emailLoginCodes: Collection<EmailLoginCodeDocument>;
  settings: Collection<SettingDocument>;
  settingsAuditLogs: Collection<SettingsAuditLogDocument>;
  cities: Collection<CityDocument>;
  recipientProfiles: Collection<RecipientProfileDocument>;
  usernameRedirects: Collection<UsernameRedirectDocument>;
  cityWaitlist: Collection<CityWaitlistDocument>;
  catalogueProducts: Collection<CatalogueProductDocument>;
  wishlists: Collection<WishlistDocument>;
  packages: Collection<PackageDocument>;
} {
  return {
    users: db.collection<UserDocument>(COLLECTION_NAMES.users),
    adminAssignments: db.collection<AdminAssignmentDocument>(
      COLLECTION_NAMES.adminAssignments,
    ),
    emailLoginCodes: db.collection<EmailLoginCodeDocument>(
      COLLECTION_NAMES.emailLoginCodes,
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
    wishlists: db.collection<WishlistDocument>(COLLECTION_NAMES.wishlists),
    packages: db.collection<PackageDocument>(COLLECTION_NAMES.packages),
  };
}
