import type IORedis from "ioredis";
import {
  processImportProductImage,
  processModerateProductPhoto,
  recordImportImageGaveUp,
} from "@/lib/catalogue-import/service";
import { rooms } from "@/shared/events";
import { isScheduledJobName, JOB_PAYLOADS } from "@/shared/jobs";
import { publishFromWorker } from "./realtime";
import { scheduledHandlers } from "./scheduled";

export interface JobContext {
  /** Publishes realtime events on the private Redis channel. */
  redis: IORedis;
}

async function publishImportProgress(
  ctx: JobContext,
  storeId: string,
  importId: string,
  progress: { done: number; failed: number; total: number; finished: boolean } | null,
): Promise<void> {
  if (!progress) return;
  await publishFromWorker(ctx.redis, {
    room: rooms.store(storeId),
    event: "import.progress",
    data: { importId, ...progress },
  }).catch(() => undefined);
}

/**
 * Runs one job by name. Scheduled jobs carry no data; on-demand jobs are validated again here
 * (a job could have sat in Redis or the outbox across a deploy).
 */
export async function processJob(name: string, data: unknown, ctx: JobContext): Promise<unknown> {
  if (isScheduledJobName(name)) {
    return scheduledHandlers[name]();
  }
  switch (name) {
    case "run-scheduled": {
      const payload = JOB_PAYLOADS["run-scheduled"].parse(data);
      return scheduledHandlers[payload.job]();
    }
    case "import-product-image": {
      const payload = JOB_PAYLOADS["import-product-image"].parse(data);
      const result = await processImportProductImage(payload);
      await publishImportProgress(ctx, result.storeId, result.importId, result.progress);
      return result.progress;
    }
    case "moderate-product-photo": {
      const payload = JOB_PAYLOADS["moderate-product-photo"].parse(data);
      return processModerateProductPhoto(payload);
    }
    default:
      throw new Error(`No processor for job "${name}".`);
  }
}

/** After the last retry: make sure an import still finishes, with the row listed as failed. */
export async function onJobGaveUp(name: string, data: unknown, ctx: JobContext): Promise<void> {
  if (name !== "import-product-image") return;
  const parsed = JOB_PAYLOADS["import-product-image"].safeParse(data);
  if (!parsed.success) return;
  const progress = await recordImportImageGaveUp(parsed.data, "Image couldn't be processed. Try adding the photo by hand.");
  await publishImportProgress(ctx, parsed.data.storeId, parsed.data.importId, progress);
}
