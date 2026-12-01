/**
 * Catalogue import: pure logic (no I/O), so it is fully testable.
 *
 * 1. `suggestMapping`: match the HEADER ROW only to our fields (saved per-store mapping first,
 *    then a lookup of common names). Rows are never inspected to guess columns.
 * 2. `parseRows`: copy each mapped column straight into our field, row by row, with per-row errors.
 * 3. `planImport`: compare with the store's existing products (SKU first, else name + brand)
 *    and count new / price changes / other changes / unchanged / not in this file.
 */
import { normalizeForMatch, productMatchKey } from "@/lib/stores/products";
import { parseSafeUrl, SafeFetchError } from "@/lib/media/safe-fetch";

export const IMPORT_FIELDS = ["name", "brand", "category", "price", "inStock", "imageUrl", "sku", "description"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
/** Per header: one of our fields, or "ignore". */
export type HeaderMapping = Record<string, ImportField | "ignore">;

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  name: "Product name",
  brand: "Brand",
  category: "Category",
  price: "Price (₦)",
  inStock: "In stock",
  imageUrl: "Image link",
  sku: "SKU / product code",
  description: "Description",
};

export const MAX_IMPORT_ROWS = 5000;

/** Common header names per field, already normalized (see normalizeHeader). */
const HEADER_ALIASES: Record<ImportField, string[]> = {
  name: ["name", "product", "product name", "item", "item name", "title", "product title", "item description", "product description name"],
  brand: ["brand", "brand name", "manufacturer", "make", "vendor", "maker"],
  category: ["category", "product category", "categories", "type", "product type", "department", "group", "collection", "item category"],
  price: [
    "price", "amount", "selling price", "sale price", "retail price", "unit price", "price ngn", "price n",
    "sales price", "sell price", "rrp", "price naira", "naira", "selling price ngn", "price per unit",
    "selling price naira", "retail price naira", "unit price naira", "amount naira", "sale price naira", "price ngn naira",
  ],
  inStock: [
    "in stock", "stock", "stock status", "availability", "available", "instock", "in stock y n",
    "quantity", "qty", "stock qty", "stock quantity", "quantity in stock", "on hand", "inventory", "qty in stock",
  ],
  imageUrl: [
    "image", "image url", "image link", "images", "photo", "photo url", "photo link", "picture", "image src",
    "img", "thumbnail", "main image", "image 1", "featured image", "image src url", "picture url",
  ],
  sku: ["sku", "barcode", "code", "product code", "item code", "upc", "ean", "product id", "item id", "sku code", "variant sku"],
  description: ["description", "details", "product description", "notes", "long description", "short description", "body html"],
};

export function normalizeHeader(header: string): string {
  return header
    .replace(/₦/g, " naira ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Suggests a field for each header. Saved mapping (by normalized header) wins; then the lookup.
 * A field is used at most once (first matching header wins); the rest default to "ignore".
 */
export function suggestMapping(headers: string[], saved: Record<string, ImportField | "ignore"> = {}): HeaderMapping {
  const mapping: HeaderMapping = {};
  const used = new Set<ImportField>();
  for (const header of headers) {
    const fromSaved = saved[normalizeHeader(header)];
    if (fromSaved && (fromSaved === "ignore" || !used.has(fromSaved))) {
      mapping[header] = fromSaved;
      if (fromSaved !== "ignore") used.add(fromSaved);
    }
  }
  for (const header of headers) {
    if (mapping[header]) continue;
    const norm = normalizeHeader(header);
    const field = IMPORT_FIELDS.find((f) => !used.has(f) && HEADER_ALIASES[f].includes(norm));
    mapping[header] = field ?? "ignore";
    if (field) used.add(field);
  }
  return mapping;
}

/** Name and price must be mapped. Returns the missing ones (empty when OK). */
export function missingRequiredFields(mapping: HeaderMapping): ImportField[] {
  const mapped = new Set(Object.values(mapping));
  return (["name", "price"] as const).filter((f) => !mapped.has(f));
}

/** A field mapped from two headers is ambiguous: returns those fields. */
export function duplicateFields(mapping: HeaderMapping): ImportField[] {
  const seen = new Map<ImportField, number>();
  for (const v of Object.values(mapping)) if (v !== "ignore") seen.set(v, (seen.get(v) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([f]) => f);
}

/* ------------------------------------------------------------------------------------------- */
/* Values                                                                                      */
/* ------------------------------------------------------------------------------------------- */

/** "₦12,500.50", "NGN 12500", "12 500" -> 1_250_050 kobo. Null when not a price. */
export function parsePriceKobo(raw: string): number | null {
  const cleaned = raw.replace(/₦|ngn|naira|n(?=\s*\d)/gi, "").replace(/[,\s]/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const kobo = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(kobo) ? kobo : null;
}

const YES = new Set(["yes", "y", "true", "1", "in stock", "instock", "available", "in", "active", "t"]);
const NO = new Set(["no", "n", "false", "0", "out of stock", "outofstock", "sold out", "unavailable", "out", "inactive", "f", "none"]);

/** Yes/no words or a quantity (> 0 = in stock). Empty = in stock. Null when unreadable. */
export function parseInStock(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (!v) return true;
  if (YES.has(v)) return true;
  if (NO.has(v)) return false;
  const qty = Number(v.replace(/,/g, ""));
  if (Number.isFinite(qty)) return qty > 0;
  return null;
}

/* ------------------------------------------------------------------------------------------- */
/* Rows                                                                                        */
/* ------------------------------------------------------------------------------------------- */

export interface ImportCategory {
  id: string;
  slug: string;
  name: string;
}

export interface ParsedImportRow {
  /** 1-based row number as the store sees it in the sheet (header = row 1). */
  row: number;
  name: string;
  brandName: string | null;
  categoryId: string;
  priceKobo: number;
  inStock: boolean;
  sku: string | null;
  description: string;
  /** Valid public http(s) image link, or null. Never stored on the product. */
  imageUrl: string | null;
  matchKey: string;
}

export interface RowProblem {
  row: number;
  name: string | null;
  reason: string;
}

export interface ParseResult {
  rows: ParsedImportRow[];
  errors: RowProblem[];
  /** Rows that import fine but whose image link was refused. */
  imageProblems: RowProblem[];
  /** Category values in the sheet that match none of ours (and have no choice yet). */
  unmatchedCategories: string[];
}

/** Matches a sheet's category value to ours by name or slug, ignoring case and punctuation. */
export function autoMatchCategory(value: string, categories: ImportCategory[]): string | null {
  const v = normalizeForMatch(value);
  if (!v) return null;
  const exact = categories.find((c) => normalizeForMatch(c.name) === v || normalizeForMatch(c.slug) === v);
  if (exact) return exact.id;
  const partial = categories.filter((c) => {
    const n = normalizeForMatch(c.name);
    return n.includes(v) || v.includes(n);
  });
  return partial.length === 1 ? partial[0]!.id : null;
}

export function parseRows(params: {
  headers: string[];
  rows: string[][];
  mapping: HeaderMapping;
  categories: ImportCategory[];
  /** Store's choices for unmatched sheet categories (normalized value -> category ID). */
  categoryChoices?: Record<string, string>;
  /** Used when a row has no category, or its value isn't matched or chosen. */
  defaultCategoryId?: string | null;
}): ParseResult {
  const { headers, mapping, categories } = params;
  const indexOf = (field: ImportField) => headers.findIndex((h) => mapping[h] === field);
  const col = Object.fromEntries(IMPORT_FIELDS.map((f) => [f, indexOf(f)])) as Record<ImportField, number>;
  const validCategoryIds = new Set(categories.map((c) => c.id));
  const choices = params.categoryChoices ?? {};
  const defaultCategoryId = params.defaultCategoryId && validCategoryIds.has(params.defaultCategoryId) ? params.defaultCategoryId : null;

  const rows: ParsedImportRow[] = [];
  const errors: RowProblem[] = [];
  const imageProblems: RowProblem[] = [];
  const unmatched = new Map<string, string>();
  const seenKeys = new Map<string, number>();

  params.rows.forEach((cells, index) => {
    const rowNumber = index + 2;
    const cell = (field: ImportField) => (col[field] >= 0 ? String(cells[col[field]] ?? "").trim() : "");
    if (cells.every((c) => !String(c ?? "").trim())) return; // blank line

    const name = cell("name").replace(/\s+/g, " ").slice(0, 100);
    if (name.length < 2) {
      errors.push({ row: rowNumber, name: name || null, reason: "No product name." });
      return;
    }
    const rawPrice = cell("price");
    const priceKobo = parsePriceKobo(rawPrice);
    if (priceKobo === null || priceKobo < 100 || priceKobo > 50_000_000) {
      errors.push({
        row: rowNumber,
        name,
        reason: rawPrice ? `Price "${rawPrice.slice(0, 20)}" isn't a valid amount (₦1 to ₦500,000).` : "No price.",
      });
      return;
    }
    const inStock = col.inStock >= 0 ? parseInStock(cell("inStock")) : true;
    if (inStock === null) {
      errors.push({ row: rowNumber, name, reason: `Can't tell if "${cell("inStock").slice(0, 20)}" means in stock. Use yes or no.` });
      return;
    }

    const rawCategory = cell("category");
    let categoryId: string | null = null;
    if (rawCategory) {
      categoryId = choices[normalizeForMatch(rawCategory)] ?? autoMatchCategory(rawCategory, categories);
      if (categoryId && !validCategoryIds.has(categoryId)) categoryId = null;
      if (!categoryId && !defaultCategoryId) unmatched.set(normalizeForMatch(rawCategory), rawCategory);
    }
    categoryId ??= defaultCategoryId;
    if (!categoryId) {
      // Reported once per value through `unmatchedCategories`; only empty categories land here.
      if (!rawCategory) errors.push({ row: rowNumber, name, reason: "No category: pick a default category." });
      return;
    }

    const brandName = cell("brand").slice(0, 60) || null;
    const sku = cell("sku").slice(0, 64) || null;
    const matchKey = productMatchKey(name, brandName);
    const dedupeKey = sku ? `sku:${sku.toLowerCase()}` : `key:${matchKey}`;
    const firstRow = seenKeys.get(dedupeKey);
    if (firstRow !== undefined) {
      errors.push({ row: rowNumber, name, reason: `Same product as row ${firstRow}; only the first is used.` });
      return;
    }
    seenKeys.set(dedupeKey, rowNumber);

    let imageUrl: string | null = null;
    const rawImage = cell("imageUrl").split(/[\s,|]+/)[0] ?? ""; // first link when a cell lists several
    if (rawImage) {
      try {
        imageUrl = parseSafeUrl(rawImage).toString();
      } catch (error) {
        imageProblems.push({ row: rowNumber, name, reason: error instanceof SafeFetchError ? error.message : "Invalid image link." });
      }
    }

    rows.push({
      row: rowNumber,
      name,
      brandName,
      categoryId,
      priceKobo,
      inStock,
      sku,
      description: cell("description").replace(/\s+/g, " ").slice(0, 240),
      imageUrl,
      matchKey,
    });
  });

  return { rows, errors, imageProblems, unmatchedCategories: [...unmatched.values()] };
}

/* ------------------------------------------------------------------------------------------- */
/* Plan                                                                                        */
/* ------------------------------------------------------------------------------------------- */

export interface ExistingProduct {
  id: string;
  name: string;
  brandName: string | null;
  categoryId: string;
  priceKobo: number;
  inStock: boolean;
  sku: string | null;
  description: string;
  active: boolean;
  hasPhoto: boolean;
  /** Hash of the image link this product's photo was imported from (never the link itself). */
  photoSourceHash: string | null;
}

export type PlannedChange =
  | { kind: "create"; row: ParsedImportRow }
  | { kind: "update"; row: ParsedImportRow; productId: string; priceChanged: boolean; restored: boolean };

export interface ImportPlan {
  changes: PlannedChange[];
  /** Products on Gumdrup (live) that this file doesn't list. */
  notInFile: Array<{ id: string; name: string }>;
  counts: {
    new: number;
    priceChanges: number;
    otherChanges: number;
    unchanged: number;
    restored: number;
    notInFile: number;
  };
}

function differs(row: ParsedImportRow, p: ExistingProduct): { price: boolean; other: boolean } {
  return {
    price: row.priceKobo !== p.priceKobo,
    other:
      row.name !== p.name ||
      (row.brandName ?? null) !== (p.brandName ?? null) ||
      row.categoryId !== p.categoryId ||
      row.inStock !== p.inStock ||
      (row.sku !== null && row.sku !== p.sku) ||
      (row.description !== "" && row.description !== p.description),
  };
}

export function planImport(rows: ParsedImportRow[], existing: ExistingProduct[]): ImportPlan {
  const bySku = new Map<string, ExistingProduct>();
  const byKey = new Map<string, ExistingProduct>();
  // Prefer live products when two share a key (e.g. an old hidden duplicate).
  const ordered = [...existing].sort((a, b) => Number(b.active) - Number(a.active));
  for (const p of ordered) {
    if (p.sku && !bySku.has(p.sku.toLowerCase())) bySku.set(p.sku.toLowerCase(), p);
    const key = productMatchKey(p.name, p.brandName);
    if (!byKey.has(key)) byKey.set(key, p);
  }

  const matched = new Set<string>();
  const changes: PlannedChange[] = [];
  const counts = { new: 0, priceChanges: 0, otherChanges: 0, unchanged: 0, restored: 0, notInFile: 0 };

  for (const row of rows) {
    let product = row.sku ? bySku.get(row.sku.toLowerCase()) : undefined;
    product ??= byKey.get(row.matchKey);
    if (product && matched.has(product.id)) product = undefined; // two rows -> one product: second is new
    if (!product) {
      changes.push({ kind: "create", row });
      counts.new += 1;
      continue;
    }
    matched.add(product.id);
    const d = differs(row, product);
    const restored = !product.active;
    changes.push({ kind: "update", row, productId: product.id, priceChanged: d.price, restored });
    if (restored) counts.restored += 1;
    else if (d.price) counts.priceChanges += 1;
    else if (d.other) counts.otherChanges += 1;
    else counts.unchanged += 1;
  }

  const notInFile = existing.filter((p) => p.active && !matched.has(p.id)).map((p) => ({ id: p.id, name: p.name }));
  counts.notInFile = notInFile.length;
  return { changes, notInFile, counts };
}
