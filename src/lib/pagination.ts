import { ObjectId } from "mongodb";

/**
 * Newest-first "Show more" paging. A cursor marks the last row a client has: its sort
 * date and `_id` (the tiebreak), base64url-encoded so it is opaque. Pages fetch one
 * extra row to know whether there is more.
 */

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export interface Page<T> {
  items: T[];
  /** Pass back as `cursor` for the next page; null when there is no more. */
  nextCursor: string | null;
}

export interface DecodedCursor {
  at: Date;
  id: ObjectId;
}

export function encodeCursor(at: Date, id: ObjectId | string): string {
  return Buffer.from(`${at.toISOString()}|${typeof id === "string" ? id : id.toHexString()}`, "utf8").toString("base64url");
}

/** Null for a missing or malformed cursor (treated as the first page). */
export function decodeCursor(raw: string | null | undefined): DecodedCursor | null {
  if (!raw) return null;
  try {
    const [iso, id] = Buffer.from(raw, "base64url").toString("utf8").split("|");
    const at = new Date(iso ?? "");
    if (!id || !ObjectId.isValid(id) || Number.isNaN(at.getTime())) return null;
    return { at, id: new ObjectId(id) };
  } catch {
    return null;
  }
}

/** Mongo filter for rows strictly older than the cursor, sorted `{ [field]: -1, _id: -1 }`. */
export function olderThan(field: string, cursor: DecodedCursor | null): Record<string, unknown> {
  if (!cursor) return {};
  return { $or: [{ [field]: { $lt: cursor.at } }, { [field]: cursor.at, _id: { $lt: cursor.id } }] };
}

export function clampPageSize(raw: number | string | null | undefined, fallback = DEFAULT_PAGE_SIZE): number {
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, MAX_PAGE_SIZE);
}

/** Turns `limit + 1` fetched rows into a page, with the cursor taken from the last row kept. */
export function toPage<T extends { _id?: ObjectId }>(
  rows: T[],
  limit: number,
  dateOf: (row: T) => Date,
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > limit && last?._id ? encodeCursor(dateOf(last), last._id) : null,
  };
}

/** In-memory equivalent for test doubles: newest first, older than the cursor, one page. */
export function pageInMemory<T extends { _id?: ObjectId }>(
  rows: T[],
  cursorRaw: string | null | undefined,
  limit: number,
  dateOf: (row: T) => Date,
): Page<T> {
  const cursor = decodeCursor(cursorRaw);
  const sorted = [...rows].sort(
    (a, b) => dateOf(b).getTime() - dateOf(a).getTime() || (b._id?.toHexString() ?? "").localeCompare(a._id?.toHexString() ?? ""),
  );
  const older = cursor
    ? sorted.filter((r) => {
        const t = dateOf(r).getTime();
        return t < cursor.at.getTime() || (t === cursor.at.getTime() && (r._id?.toHexString() ?? "") < cursor.id.toHexString());
      })
    : sorted;
  return toPage(older.slice(0, limit + 1), limit, dateOf);
}
