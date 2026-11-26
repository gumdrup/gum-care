import type { Collection, Db, ObjectId } from "mongodb";

export const COLLECTION_NAMES = {
  users: "users",
  adminAssignments: "admin_assignments",
  emailLoginCodes: "email_login_codes",
  settings: "settings",
  settingsAuditLogs: "settings_audit_logs",
  cities: "cities",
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
  isOpen: boolean;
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
  };
}
