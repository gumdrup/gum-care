/**
 * Fallback outbox: when Next can't reach the worker, it saves the job here and the worker
 * drains it (on start-up and every minute). The document `_id` is the job ID, so saving the
 * same job twice keeps one copy, and the worker's queue ignores a job ID it already has.
 *
 * SHARED with the worker. See ./jobs.ts for the rules on editing this folder.
 */
export const WORKER_OUTBOX_COLLECTION = "worker_outbox";

export interface WorkerOutboxDocument {
  /** The job ID. */
  _id: string;
  name: string;
  payload: unknown;
  createdAt: Date;
  /** Why Next couldn't hand it to the worker (for support). */
  reason: string;
}
