/**
 * Automatic check of product photos (the same OpenAI moderation as page header images).
 *
 * - Direct uploads are checked in the upload request: a flagged photo is refused straight away
 *   with a message, and a passed one is remembered for a day (keyed by its Gumdrup URL) so saving
 *   it on a product needs no second check.
 * - If the check can't run then (OpenAI down), the upload is accepted and the product's photo is
 *   checked by the worker afterwards ("moderate-product-photo"), and hidden if flagged.
 * - No OPENAI_API_KEY: checking isn't configured, photos are allowed.
 */
import crypto from "node:crypto";
import type { Db } from "mongodb";
import { getDb } from "@/lib/db/client";
import { enqueueJob, type WorkerClientDeps } from "@/lib/worker/client";
import { createOpenAiImageModerator, type ImageModerator } from "./header-image";

const CHECKS_COLLECTION = "product_photo_checks";

export type PhotoCheckResult = "approved" | "flagged" | "unchecked";

export interface PhotoCheckDeps {
  moderator?: ImageModerator | null;
  db?: () => Promise<Db>;
  workerDeps?: WorkerClientDeps;
}

export async function checkProductPhoto(
  buffer: Buffer,
  contentType: string,
  deps: PhotoCheckDeps = {},
): Promise<PhotoCheckResult> {
  if (deps.moderator === null || (!deps.moderator && !process.env.OPENAI_API_KEY?.trim())) return "approved";
  const result = await (deps.moderator ?? createOpenAiImageModerator()).moderateImage({ buffer, contentType });
  return result === "rejected" ? "flagged" : result === "approved" ? "approved" : "unchecked";
}

let indexReady: Promise<unknown> | null = null;

async function checks(deps: PhotoCheckDeps) {
  const col = (await (deps.db ?? getDb)()).collection<{ _id: string; status: "approved"; createdAt: Date }>(CHECKS_COLLECTION);
  indexReady ??= col.createIndex({ createdAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 }).catch(() => (indexReady = null));
  return col;
}

/** Remembers that the photo at `url` passed the check (upload route). */
export async function rememberApprovedPhoto(url: string, deps: PhotoCheckDeps = {}): Promise<void> {
  await (await checks(deps)).updateOne({ _id: url }, { $set: { status: "approved", createdAt: new Date() } }, { upsert: true });
}

/**
 * When a product's photo is saved: "approved" if it passed at upload, otherwise queues the worker
 * check and returns "pending" (the photo shows meanwhile and is hidden if it's flagged).
 */
export async function photoModerationOnSave(
  params: { storeId: string; productId: string; photoUrl: string },
  deps: PhotoCheckDeps = {},
): Promise<"approved" | "pending"> {
  if (!params.photoUrl) return "approved";
  if (!process.env.OPENAI_API_KEY?.trim() && deps.moderator === undefined) return "approved";
  const known = await (await checks(deps)).findOne({ _id: params.photoUrl }).catch(() => null);
  if (known) return "approved";
  const hash = crypto.createHash("sha256").update(params.photoUrl).digest("hex").slice(0, 16);
  await enqueueJob("moderate-product-photo", params, { jobId: `mod_${params.productId}_${hash}` }, deps.workerDeps);
  return "pending";
}
