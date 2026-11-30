import { getDb } from "@/lib/db/client";
import { getCollections, type AuditLogDocument } from "@/lib/db/collections";

/** Append-only audit trail for store, bank and money actions. Never log bank numbers or secrets. */
export interface AuditLogStore {
  insert(entry: AuditLogDocument): Promise<void>;
  listForEntity(entityType: AuditLogDocument["entityType"], entityId: string, limit?: number): Promise<AuditLogDocument[]>;
}

export function createMongoAuditLogStore(): AuditLogStore {
  return {
    async insert(entry) {
      const db = await getDb();
      await getCollections(db).auditLogs.insertOne(entry);
    },
    async listForEntity(entityType, entityId, limit = 50) {
      const db = await getDb();
      return getCollections(db)
        .auditLogs.find({ entityType, entityId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
    },
  };
}

export function createInMemoryAuditLogStore(): AuditLogStore & { entries: AuditLogDocument[] } {
  const entries: AuditLogDocument[] = [];
  return {
    entries,
    async insert(entry) {
      entries.push({ ...entry });
    },
    async listForEntity(entityType, entityId, limit = 50) {
      return entries
        .filter((e) => e.entityType === entityType && e.entityId === entityId)
        .reverse()
        .slice(0, limit);
    },
  };
}

export async function writeAuditLog(
  store: AuditLogStore,
  entry: Omit<AuditLogDocument, "createdAt" | "note" | "details"> & {
    note?: string | null;
    details?: Record<string, unknown>;
    createdAt: Date;
  },
): Promise<void> {
  await store.insert({
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    actorEmail: entry.actorEmail.trim().toLowerCase(),
    note: entry.note?.trim() || null,
    details: entry.details ?? {},
    createdAt: entry.createdAt,
  });
}
