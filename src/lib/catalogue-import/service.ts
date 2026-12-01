/**
 * Catalogue import: preview and apply against Mongo, plus the image job the worker runs.
 *
 * The store app parses the CSV/Excel file in the browser and sends `{ headers, rows }`.
 * Nothing here trusts that: every value goes through `parseRows` again on apply.
 */
import crypto from "node:crypto";
import { ObjectId, type AnyBulkWriteOperation, type Collection, type Db } from "mongodb";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { getCollections, type StoreProductDocument } from "@/lib/db/collections";
import { createOpenAiImageModerator, type ImageModerator } from "@/lib/media/header-image";
import { PRODUCT_IMAGE_MAX_BYTES, uploadProductImageBuffer, type ProductImageDeps } from "@/lib/media/product-image";
import { safeFetchImage, SafeFetchError } from "@/lib/media/safe-fetch";
import { listActiveCareCategories, type CareCategoryServiceDeps } from "@/lib/stores/categories";
import { normalizeForMatch } from "@/lib/stores/products";
import { StoreServiceError } from "@/lib/stores/service";
import { enqueueJob, type WorkerClientDeps } from "@/lib/worker/client";
import {
  duplicateFields,
  IMPORT_FIELDS,
  MAX_IMPORT_ROWS,
  missingRequiredFields,
  normalizeHeader,
  parseRows,
  planImport,
  suggestMapping,
  type ExistingProduct,
  type HeaderMapping,
  type ImportField,
  type RowProblem,
} from "./plan";

export const CATALOGUE_IMPORTS_COLLECTION = "catalogue_imports";
const MAX_LISTED_PROBLEMS = 200;

export interface CatalogueImportDocument {
  _id?: ObjectId;
  storeId: string;
  createdByEmail: string;
  createdAt: Date;
  counts: ReturnType<typeof planImport>["counts"] & { hidden: number; rowErrors: number };
  images: { total: number; done: number; failed: number; processed: string[] };
  /** Rows the store should look at: bad rows at upload, image links that failed later. */
  failures: RowProblem[];
  finishedAt: Date | null;
}

const cell = z.string().max(2000);
export const importInputSchema = z.object({
  headers: z.array(z.string().trim().max(120)).min(1, "The file has no header row.").max(60, "Too many columns (60 max)."),
  rows: z.array(z.array(cell).max(60)).max(MAX_IMPORT_ROWS, `Up to ${MAX_IMPORT_ROWS} products per upload.`),
  mapping: z.record(z.enum([...IMPORT_FIELDS, "ignore"])).optional(),
  /** Normalized sheet category value -> our category ID. */
  categoryChoices: z.record(z.string().max(64)).optional(),
  defaultCategoryId: z.string().max(64).nullable().optional(),
  /** Apply only: hide live products this file doesn't list (default true). */
  hideMissing: z.boolean().optional(),
});
export type ImportInput = z.infer<typeof importInputSchema>;

export interface ImportPreviewDto {
  mapping: HeaderMapping;
  /** True when the mapping came entirely from the store's saved mapping. */
  usedSavedMapping: boolean;
  missingFields: ImportField[];
  duplicateFields: ImportField[];
  unmatchedCategories: string[];
  needsDefaultCategory: boolean;
  /** Sheet categories matched by the store's saved choices (shown so they can be changed). */
  savedCategories: Array<{ value: string; categoryId: string }>;
  /** The category for products with no category: the one sent, else the saved one. */
  defaultCategoryId: string | null;
  totalRows: number;
  counts: ReturnType<typeof planImport>["counts"] | null;
  /** Products this file doesn't list (first 20 names). */
  notInFileSample: string[];
  imagesToFetch: number;
  rowErrors: RowProblem[];
  imageProblems: RowProblem[];
}

export interface CatalogueImportDeps {
  db?: () => Promise<Db>;
  categoryDeps?: CareCategoryServiceDeps;
  workerDeps?: WorkerClientDeps;
  now?: () => Date;
}

export function sourceHashOf(url: string): string {
  return crypto.createHash("sha256").update(url).digest("hex").slice(0, 16);
}

async function dbOf(deps: CatalogueImportDeps): Promise<Db> {
  return (deps.db ?? getDb)();
}

function importsOf(db: Db): Collection<CatalogueImportDocument> {
  return db.collection<CatalogueImportDocument>(CATALOGUE_IMPORTS_COLLECTION);
}

function toExisting(doc: StoreProductDocument): ExistingProduct {
  return {
    id: doc._id!.toHexString(),
    name: doc.name,
    brandName: doc.brandName ?? null,
    categoryId: doc.categoryId,
    priceKobo: doc.priceKobo,
    inStock: doc.inStock !== false,
    sku: doc.sku ?? null,
    description: doc.description ?? "",
    // Hidden by a Gumdrup admin stays hidden: a re-upload updates it but never brings it back.
    active: doc.active,
    // A flagged photo counts as handled: re-uploading the same link won't fetch it again.
    hasPhoto: Boolean(doc.photoUrl) || doc.photoModeration?.status === "flagged",
    photoSourceHash: doc.photoSourceHash ?? null,
  };
}

async function analyse(storeId: string, input: ImportInput, deps: CatalogueImportDeps) {
  const db = await dbOf(deps);
  const { partnerStores, storeProducts } = getCollections(db);
  if (!ObjectId.isValid(storeId)) throw new StoreServiceError(404, "STORE_NOT_FOUND", "Partner store was not found.");
  const [store, categories, existingDocs] = await Promise.all([
    partnerStores.findOne({ _id: new ObjectId(storeId) }),
    listActiveCareCategories(deps.categoryDeps),
    storeProducts.find({ storeId }).toArray(),
  ]);
  if (!store) throw new StoreServiceError(404, "STORE_NOT_FOUND", "Partner store was not found.");

  const saved = (store.catalogueImportMapping ?? {}) as Record<string, ImportField | "ignore">;
  const mapping = input.mapping ?? suggestMapping(input.headers, saved);
  const usedSavedMapping = !input.mapping && input.headers.every((h) => saved[normalizeHeader(h)] !== undefined);
  const missing = missingRequiredFields(mapping);
  const dupes = duplicateFields(mapping);
  const hasCategoryColumn = Object.values(mapping).includes("category");

  // The store's saved category choices apply unless this upload sends its own for the same value.
  const validCategoryIds = new Set(categories.map((c) => c.id));
  const savedChoices = Object.fromEntries(
    Object.entries(store.catalogueCategoryChoices ?? {}).filter(([, id]) => validCategoryIds.has(id)),
  );
  const effectiveChoices = { ...savedChoices, ...(input.categoryChoices ?? {}) };
  const savedDefault =
    store.catalogueDefaultCategoryId && validCategoryIds.has(store.catalogueDefaultCategoryId)
      ? store.catalogueDefaultCategoryId
      : null;
  const defaultCategoryId = input.defaultCategoryId || savedDefault;

  const parsed =
    missing.length === 0 && dupes.length === 0
      ? parseRows({
          headers: input.headers,
          rows: input.rows,
          mapping,
          categories: categories.map((c) => ({ id: c.id, slug: c.slug, name: c.name })),
          categoryChoices: effectiveChoices,
          defaultCategoryId,
        })
      : null;
  const needsDefaultCategory =
    parsed !== null && !defaultCategoryId && (!hasCategoryColumn || parsed.errors.some((e) => e.reason.startsWith("No category")));

  // Which sheet values the saved choices handled (so the store can see and change them).
  const savedCategories: Array<{ value: string; categoryId: string }> = [];
  const categoryIndex = input.headers.findIndex((h) => mapping[h] === "category");
  if (parsed && categoryIndex >= 0) {
    const seen = new Set<string>();
    for (const row of input.rows) {
      const raw = (row[categoryIndex] ?? "").trim();
      const key = normalizeForMatch(raw);
      if (!raw || seen.has(key)) continue;
      seen.add(key);
      if (savedChoices[key] && !(input.categoryChoices && key in input.categoryChoices)) {
        savedCategories.push({ value: raw, categoryId: savedChoices[key]! });
      }
    }
  }
  const existing = existingDocs.filter((d) => d._id).map(toExisting);
  const plan = parsed && parsed.unmatchedCategories.length === 0 && !needsDefaultCategory ? planImport(parsed.rows, existing) : null;
  return {
    db, store, categories, mapping, usedSavedMapping, missing, dupes, parsed, plan, existing, needsDefaultCategory,
    savedChoices, effectiveChoices, savedCategories, defaultCategoryId,
  };
}

function imagesNeeded(plan: NonNullable<Awaited<ReturnType<typeof analyse>>["plan"]>, existing: ExistingProduct[]) {
  const byId = new Map(existing.map((p) => [p.id, p]));
  return plan.changes.filter((c) => {
    if (!c.row.imageUrl) return false;
    if (c.kind === "create") return true;
    const p = byId.get(c.productId);
    // Skip when this exact link already gave the product its photo.
    return !(p?.hasPhoto && p.photoSourceHash === sourceHashOf(c.row.imageUrl));
  });
}

/** Header mapping + counts. Changes nothing. */
export async function previewCatalogueImport(
  storeId: string,
  rawInput: unknown,
  deps: CatalogueImportDeps = {},
): Promise<ImportPreviewDto> {
  const input = importInputSchema.parse(rawInput);
  const a = await analyse(storeId, input, deps);
  return {
    mapping: a.mapping,
    usedSavedMapping: a.usedSavedMapping,
    missingFields: a.missing,
    duplicateFields: a.dupes,
    unmatchedCategories: a.parsed?.unmatchedCategories ?? [],
    needsDefaultCategory: a.needsDefaultCategory,
    savedCategories: a.savedCategories,
    defaultCategoryId: a.defaultCategoryId ?? null,
    totalRows: input.rows.length,
    counts: a.plan?.counts ?? null,
    notInFileSample: (a.plan?.notInFile ?? []).slice(0, 20).map((p) => p.name),
    imagesToFetch: a.plan ? imagesNeeded(a.plan, a.existing).length : 0,
    rowErrors: (a.parsed?.errors ?? []).slice(0, MAX_LISTED_PROBLEMS),
    imageProblems: (a.parsed?.imageProblems ?? []).slice(0, MAX_LISTED_PROBLEMS),
  };
}

export interface ImportApplyResult {
  importId: string;
  counts: CatalogueImportDocument["counts"];
  imagesQueued: number;
}

/**
 * Goes live on confirm (no approval step): creates and updates products, optionally hides the
 * ones not in the file, saves the mapping, and queues one image job per new image link.
 */
export async function applyCatalogueImport(
  storeId: string,
  rawInput: unknown,
  actorEmail: string,
  deps: CatalogueImportDeps = {},
): Promise<ImportApplyResult> {
  const input = importInputSchema.parse(rawInput);
  const a = await analyse(storeId, input, deps);
  if (a.missing.length > 0) {
    throw new StoreServiceError(400, "MAPPING_INCOMPLETE", `Pick which column holds the ${a.missing.join(" and ")}.`);
  }
  if (a.dupes.length > 0) {
    throw new StoreServiceError(400, "MAPPING_DUPLICATE", `Two columns are set to ${a.dupes.join(", ")}. Pick one.`);
  }
  if (!a.parsed || !a.plan) {
    throw new StoreServiceError(400, "CATEGORIES_INCOMPLETE", "Choose a category for every category in your file first.");
  }
  if (a.parsed.rows.length === 0) {
    throw new StoreServiceError(400, "NOTHING_TO_IMPORT", "No rows could be imported. Check the problems listed.");
  }

  const now = (deps.now ?? (() => new Date()))();
  const { storeProducts, partnerStores } = getCollections(a.db);
  const hideMissing = input.hideMissing !== false;
  const createdIds = new Map<number, ObjectId>();

  const ops: AnyBulkWriteOperation<StoreProductDocument>[] = [];
  for (const change of a.plan.changes) {
    const r = change.row;
    const fields = {
      name: r.name,
      brandName: r.brandName,
      categoryId: r.categoryId,
      priceKobo: r.priceKobo,
      inStock: r.inStock,
      matchKey: r.matchKey,
      active: true,
      updatedAt: now,
    };
    if (change.kind === "create") {
      const _id = new ObjectId();
      createdIds.set(r.row, _id);
      ops.push({
        insertOne: {
          document: {
            _id,
            storeId,
            ...fields,
            description: r.description,
            sku: r.sku,
            photoUrl: "",
            approvalStatus: "approved",
            rejectionReason: null,
            createdAt: now,
          },
        },
      });
    } else {
      ops.push({
        updateOne: {
          filter: { _id: new ObjectId(change.productId), storeId },
          update: {
            $set: {
              ...fields,
              ...(r.description ? { description: r.description } : {}),
              ...(r.sku ? { sku: r.sku } : {}),
            },
          },
        },
      });
    }
  }
  if (hideMissing) {
    for (const p of a.plan.notInFile) {
      ops.push({ updateOne: { filter: { _id: new ObjectId(p.id), storeId }, update: { $set: { active: false, updatedAt: now } } } });
    }
  }
  if (ops.length > 0) await storeProducts.bulkWrite(ops, { ordered: false });

  // Remember the mapping (by normalized header) so the next upload skips this step.
  const savedMapping: Record<string, string> = { ...(a.store.catalogueImportMapping ?? {}) };
  for (const [header, field] of Object.entries(a.mapping)) savedMapping[normalizeHeader(header)] = field;
  // Remember category choices too (only ones for categories that exist), so the next upload skips them.
  const validIds = new Set(a.categories.map((c) => c.id));
  const choicesToSave = Object.fromEntries(
    Object.entries({ ...a.savedChoices, ...(input.categoryChoices ?? {}) })
      .filter(([, id]) => validIds.has(id))
      .slice(-200),
  );
  await partnerStores.updateOne(
    { _id: a.store._id },
    {
      $set: {
        catalogueImportMapping: savedMapping,
        catalogueCategoryChoices: choicesToSave,
        ...(input.defaultCategoryId && validIds.has(input.defaultCategoryId) ? { catalogueDefaultCategoryId: input.defaultCategoryId } : {}),
        updatedAt: now,
      },
    },
  );

  const imageChanges = imagesNeeded(a.plan, a.existing);
  const counts = { ...a.plan.counts, hidden: hideMissing ? a.plan.notInFile.length : 0, rowErrors: a.parsed.errors.length };
  const importDoc: CatalogueImportDocument = {
    storeId,
    createdByEmail: actorEmail,
    createdAt: now,
    counts,
    images: { total: imageChanges.length, done: 0, failed: 0, processed: [] },
    failures: [...a.parsed.errors, ...a.parsed.imageProblems].slice(0, MAX_LISTED_PROBLEMS),
    finishedAt: imageChanges.length === 0 ? now : null,
  };
  const { insertedId } = await importsOf(a.db).insertOne(importDoc);
  const importId = insertedId.toHexString();

  for (const change of imageChanges) {
    const productId = change.kind === "create" ? createdIds.get(change.row.row)!.toHexString() : change.productId;
    const sourceHash = sourceHashOf(change.row.imageUrl!);
    await enqueueJob(
      "import-product-image",
      { importId, storeId, productId, row: change.row.row, url: change.row.imageUrl!, sourceHash },
      { jobId: `img_${productId}_${sourceHash}` },
      deps.workerDeps,
    );
  }

  return { importId, counts, imagesQueued: imageChanges.length };
}

export interface CatalogueImportStatusDto {
  id: string;
  createdAt: string;
  counts: CatalogueImportDocument["counts"];
  images: { total: number; done: number; failed: number };
  failures: RowProblem[];
  finished: boolean;
}

export async function getCatalogueImport(
  storeId: string,
  importId: string,
  deps: CatalogueImportDeps = {},
): Promise<CatalogueImportStatusDto | null> {
  if (!ObjectId.isValid(importId)) return null;
  const doc = await importsOf(await dbOf(deps)).findOne({ _id: new ObjectId(importId), storeId });
  if (!doc) return null;
  return {
    id: importId,
    createdAt: doc.createdAt.toISOString(),
    counts: doc.counts,
    images: { total: doc.images.total, done: doc.images.done, failed: doc.images.failed },
    failures: doc.failures,
    finished: Boolean(doc.finishedAt) || doc.images.done + doc.images.failed >= doc.images.total,
  };
}

/* ------------------------------------------------------------------------------------------- */
/* Worker side                                                                                 */
/* ------------------------------------------------------------------------------------------- */

export interface ImageJobDeps {
  db?: () => Promise<Db>;
  moderator?: ImageModerator | null;
  productImageDeps?: ProductImageDeps;
  fetchImage?: typeof safeFetchImage;
  now?: () => Date;
}

/** Retry-worthy: the check service failed, so BullMQ should try again later. */
export class ModerationUnavailableError extends Error {
  constructor() {
    super("Photo check is unavailable right now.");
    this.name = "ModerationUnavailableError";
  }
}

/** The automatic photo check. No OPENAI_API_KEY: not configured, so photos are allowed. */
async function checkPhoto(buffer: Buffer, contentType: string, deps: ImageJobDeps): Promise<"approved" | "flagged"> {
  if (deps.moderator === null || (!deps.moderator && !process.env.OPENAI_API_KEY?.trim())) return "approved";
  const moderator = deps.moderator ?? createOpenAiImageModerator();
  const result = await moderator.moderateImage({ buffer, contentType });
  if (result === "pending") throw new ModerationUnavailableError();
  return result === "rejected" ? "flagged" : "approved";
}

async function recordImageResult(
  db: Db,
  importId: string,
  productId: string,
  failure: RowProblem | null,
  now: Date,
): Promise<{ done: number; failed: number; total: number; finished: boolean } | null> {
  if (!ObjectId.isValid(importId)) return null;
  const imports = importsOf(db);
  // `processed` makes this idempotent: a retried job never counts twice.
  await imports.updateOne(
    { _id: new ObjectId(importId), "images.processed": { $ne: productId } },
    {
      $addToSet: { "images.processed": productId },
      $inc: failure ? { "images.failed": 1 } : { "images.done": 1 },
      ...(failure ? { $push: { failures: { $each: [failure], $slice: -MAX_LISTED_PROBLEMS } } } : {}),
    },
  );
  const doc = await imports.findOne({ _id: new ObjectId(importId) }, { projection: { images: 1, finishedAt: 1 } });
  if (!doc) return null;
  const finished = doc.images.done + doc.images.failed >= doc.images.total;
  if (finished && !doc.finishedAt) await imports.updateOne({ _id: doc._id }, { $set: { finishedAt: now } });
  return { done: doc.images.done, failed: doc.images.failed, total: doc.images.total, finished };
}

/**
 * Job "import-product-image". A bad link only affects its own row: the failure is recorded and the
 * job succeeds (no retry). Storage, database or photo-check outages throw, so the job retries.
 */
export async function processImportProductImage(
  payload: { importId: string; storeId: string; productId: string; row: number; url: string; sourceHash: string },
  deps: ImageJobDeps = {},
): Promise<{ storeId: string; importId: string; progress: Awaited<ReturnType<typeof recordImageResult>> }> {
  const db = await (deps.db ?? getDb)();
  const now = (deps.now ?? (() => new Date()))();
  const { storeProducts } = getCollections(db);
  const product = ObjectId.isValid(payload.productId)
    ? await storeProducts.findOne({ _id: new ObjectId(payload.productId), storeId: payload.storeId })
    : null;
  const fail = async (reason: string) => ({
    storeId: payload.storeId,
    importId: payload.importId,
    progress: await recordImageResult(db, payload.importId, payload.productId, { row: payload.row, name: product?.name ?? null, reason }, now),
  });
  if (!product) return fail("The product was removed before its photo arrived.");

  let fetched: { buffer: Buffer; contentType: string };
  try {
    fetched = await (deps.fetchImage ?? safeFetchImage)(payload.url, { maxBytes: PRODUCT_IMAGE_MAX_BYTES, timeoutMs: 15_000 });
  } catch (error) {
    return fail(error instanceof SafeFetchError ? `Image link: ${error.message}` : "Image link couldn't be downloaded.");
  }

  let uploaded: { url: string };
  try {
    uploaded = await uploadProductImageBuffer({ storeId: payload.storeId, buffer: fetched.buffer }, deps.productImageDeps);
  } catch (error) {
    // Bad image bytes are the row's problem; storage outages should retry.
    if (error instanceof Error && "code" in error && (error as { code?: string }).code !== "STORAGE_NOT_CONFIGURED") {
      return fail(`Image: ${error.message}`);
    }
    throw error;
  }

  const verdict = await checkPhoto(fetched.buffer, fetched.contentType, deps);
  await storeProducts.updateOne(
    { _id: product._id, storeId: payload.storeId },
    {
      $set:
        verdict === "approved"
          ? { photoUrl: uploaded.url, photoSourceHash: payload.sourceHash, photoModeration: { status: "approved", checkedAt: now }, updatedAt: now }
          : {
              photoSourceHash: payload.sourceHash,
              photoModeration: { status: "flagged", checkedAt: now, flaggedPhotoUrl: uploaded.url },
              updatedAt: now,
            },
    },
  );
  if (verdict === "flagged") return fail("Photo hidden: it didn't pass our automatic check.");
  return {
    storeId: payload.storeId,
    importId: payload.importId,
    progress: await recordImageResult(db, payload.importId, payload.productId, null, now),
  };
}

/**
 * Job "moderate-product-photo": a photo the store uploaded directly is shown at once and checked
 * here; if flagged it is hidden. Skips if the product's photo has changed since.
 */
export async function processModerateProductPhoto(
  payload: { storeId: string; productId: string; photoUrl: string },
  deps: ImageJobDeps = {},
): Promise<{ status: "approved" | "flagged" | "skipped" }> {
  const db = await (deps.db ?? getDb)();
  const now = (deps.now ?? (() => new Date()))();
  const { storeProducts } = getCollections(db);
  if (!ObjectId.isValid(payload.productId)) return { status: "skipped" };
  const product = await storeProducts.findOne({ _id: new ObjectId(payload.productId), storeId: payload.storeId });
  if (!product || product.photoUrl !== payload.photoUrl) return { status: "skipped" };

  let fetched: { buffer: Buffer; contentType: string };
  try {
    fetched = await (deps.fetchImage ?? safeFetchImage)(payload.photoUrl, { maxBytes: PRODUCT_IMAGE_MAX_BYTES, timeoutMs: 15_000 });
  } catch {
    return { status: "skipped" };
  }
  const verdict = await checkPhoto(fetched.buffer, fetched.contentType, deps);
  await storeProducts.updateOne(
    { _id: product._id, photoUrl: payload.photoUrl },
    verdict === "approved"
      ? { $set: { photoModeration: { status: "approved", checkedAt: now }, updatedAt: now } }
      : { $set: { photoUrl: "", photoModeration: { status: "flagged", checkedAt: now, flaggedPhotoUrl: payload.photoUrl }, updatedAt: now } },
  );
  return { status: verdict };
}

/** For the store app's product list: normalized key of a photo filename, e.g. "retinol-serum.jpg". */
export function photoFilenameKey(filename: string): string {
  return normalizeForMatch(filename.replace(/\.[a-z0-9]+$/i, ""));
}

/** Called by the worker when an image job has used up its retries, so the import still finishes. */
export async function recordImportImageGaveUp(
  payload: { importId: string; storeId: string; productId: string; row: number },
  reason: string,
  deps: Pick<ImageJobDeps, "db" | "now"> = {},
) {
  const db = await (deps.db ?? getDb)();
  const now = (deps.now ?? (() => new Date()))();
  return recordImageResult(db, payload.importId, payload.productId, { row: payload.row, name: null, reason }, now);
}
