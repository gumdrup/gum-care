/**
 * Job contract between the Next app (Vercel) and the worker (VPS).
 *
 * SHARED: imported by both `src/lib/worker/*` (Next) and `worker/src/*` (VPS). Keep this
 * folder free of imports from the rest of the app other than `zod`. Changing anything here
 * changes the contract: update CONTRACT_VERSION in ./version.ts (a test enforces it).
 */
import { z } from "zod";

/** One BullMQ queue for everything; job names tell the processor what to run. */
export const QUEUE_NAME = "gumdrup";

/**
 * Scheduled jobs (BullMQ job schedulers on the worker). These replace the Vercel schedules
 * that used to call /api/cron/*. Patterns are cron syntax in UTC.
 */
export const SCHEDULED_JOBS = {
  "open-packages": { pattern: "0 * * * *", description: "Sweep packages past their gifting cutoff" },
  reminders: { pattern: "0 * * * *", description: "Giver/self-buy reminders and store setup reminders" },
  "escalate-deliveries": {
    pattern: "*/20 * * * *",
    description: "Escalate unclaimed deliveries and stale till spends",
  },
  "purchase-digest": { pattern: "0 7 * * *", description: "Daily Purchases digest email to each store" },
} as const;

export type ScheduledJobName = keyof typeof SCHEDULED_JOBS;
export const SCHEDULED_JOB_NAMES = Object.keys(SCHEDULED_JOBS) as ScheduledJobName[];

export function isScheduledJobName(value: string): value is ScheduledJobName {
  return Object.prototype.hasOwnProperty.call(SCHEDULED_JOBS, value);
}

/**
 * On-demand jobs Next enqueues. Each payload is validated on both sides.
 * The job ID must be deterministic (order / payment / product ID) so a retry never runs twice.
 */
export const JOB_PAYLOADS = {
  /** Run one scheduled job now (manual trigger, e.g. from Control or a support script). */
  "run-scheduled": z.object({
    job: z.enum(SCHEDULED_JOB_NAMES as [ScheduledJobName, ...ScheduledJobName[]]),
  }),
  /**
   * Catalogue import: fetch one product's image link, check it, resize it and save it to R2.
   * Job ID: `img_<productId>_<sourceHash>`.
   */
  "import-product-image": z.object({
    importId: z.string().min(1).max(64),
    storeId: z.string().min(1).max(64),
    productId: z.string().min(1).max(64),
    /** Sheet row, for the failure list the store sees. */
    row: z.number().int().positive(),
    url: z.string().url().max(2000),
    sourceHash: z.string().regex(/^[0-9a-f]{16}$/),
  }),
  /**
   * A photo the store uploaded directly (already in R2): run the automatic check and hide it if
   * flagged. Job ID: `mod_<productId>_<urlHash>`.
   */
  "moderate-product-photo": z.object({
    storeId: z.string().min(1).max(64),
    productId: z.string().min(1).max(64),
    photoUrl: z.string().url().max(2000),
  }),
} as const;

export type JobName = keyof typeof JOB_PAYLOADS;
export type JobPayload<N extends JobName> = z.infer<(typeof JOB_PAYLOADS)[N]>;

export const JOB_NAMES = Object.keys(JOB_PAYLOADS) as JobName[];

export function isJobName(value: string): value is JobName {
  return Object.prototype.hasOwnProperty.call(JOB_PAYLOADS, value);
}

/** Job IDs: letters, digits and `:_-` only (BullMQ forbids some characters), max 200 chars. */
export const JOB_ID_PATTERN = /^[A-Za-z0-9:_-]{1,200}$/;

/** Body of `POST {WORKER_URL}/jobs`. */
export const jobRequestSchema = z.object({
  name: z.string(),
  jobId: z.string().regex(JOB_ID_PATTERN),
  payload: z.unknown(),
});
export type JobRequest = z.infer<typeof jobRequestSchema>;

export type ParsedJob = { [N in JobName]: { name: N; jobId: string; payload: JobPayload<N> } }[JobName];

/** Validates a job request end to end (known name, valid ID, payload matches its schema). */
export function parseJobRequest(input: unknown): { ok: true; job: ParsedJob } | { ok: false; error: string } {
  const outer = jobRequestSchema.safeParse(input);
  if (!outer.success) return { ok: false, error: "Invalid job request." };
  const { name, jobId, payload } = outer.data;
  if (!isJobName(name)) return { ok: false, error: `Unknown job: ${name}` };
  const parsed = JOB_PAYLOADS[name].safeParse(payload);
  if (!parsed.success) return { ok: false, error: `Invalid payload for ${name}.` };
  return { ok: true, job: { name, jobId, payload: parsed.data } as ParsedJob };
}

/** Finished jobs are kept this long so a repeated job ID within the window is ignored. */
export const COMPLETED_JOB_RETENTION_SECONDS = 7 * 24 * 60 * 60;
