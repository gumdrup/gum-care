import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { clampPageSize, decodeCursor, encodeCursor, pageInMemory, type Page } from "./pagination";

describe("cursor paging", () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({
    _id: new ObjectId(),
    // Two rows share each timestamp, so the _id tiebreak matters.
    at: new Date(Date.UTC(2026, 11, 1, 0, Math.floor(i / 2))),
  }));

  it("walks every row exactly once, newest first, across pages", () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      const page: Page<(typeof rows)[number]> = pageInMemory(rows, cursor, 3, (r) => r.at);
      seen.push(...page.items.map((r) => r._id.toHexString()));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    const times = seen.map((id) => rows.find((r) => r._id.toHexString() === id)!.at.getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it("ignores a malformed cursor and clamps page sizes", () => {
    expect(decodeCursor("not-a-cursor")).toBeNull();
    const id = new ObjectId();
    expect(decodeCursor(encodeCursor(new Date("2026-12-01T00:00:00Z"), id))?.id.toHexString()).toBe(id.toHexString());
    expect(clampPageSize("500")).toBe(100);
    expect(clampPageSize("abc")).toBe(25);
    expect(clampPageSize(10)).toBe(10);
  });
});
