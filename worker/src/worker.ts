/**
 * Queue worker: BullMQ on the VPS Redis.
 *
 * - Registers the scheduled jobs (replacing the Vercel schedules) and removes stale ones.
 * - HTTP: `POST /jobs` (signed, from Next) adds a job; `GET /healthz` for uptime monitoring.
 * - Drains the Mongo outbox (jobs Next saved while the worker was unreachable).
 */
import { createServer } from "node:http";
import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { getDb } from "@/lib/db/client";
import {
  COMPLETED_JOB_RETENTION_SECONDS,
  parseJobRequest,
  QUEUE_NAME,
  SCHEDULED_JOB_NAMES,
  SCHEDULED_JOBS,
} from "@/shared/jobs";
import { WORKER_OUTBOX_COLLECTION, type WorkerOutboxDocument } from "@/shared/outbox";
import { concurrency, port, redisUrl, sharedSecret } from "./env";
import { readSignedJson, sendJson } from "./http";
import { onJobGaveUp, processJob } from "./processor";

const SCHEDULER_PREFIX = "schedule:";
const OUTBOX_INTERVAL_MS = 60_000;

const defaultJobOptions = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 30_000 },
  // Kept for a week so the same job ID sent again (retry, outbox) is ignored instead of re-run.
  removeOnComplete: { age: COMPLETED_JOB_RETENTION_SECONDS },
  removeOnFail: { age: 30 * 24 * 60 * 60 },
};

async function registerSchedules(queue: Queue): Promise<void> {
  for (const name of SCHEDULED_JOB_NAMES) {
    await queue.upsertJobScheduler(
      `${SCHEDULER_PREFIX}${name}`,
      { pattern: SCHEDULED_JOBS[name].pattern, tz: "UTC" },
      { name, data: {}, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 } } },
    );
  }
  // Remove schedules that are no longer in the contract (renamed or deleted jobs).
  const wanted = new Set(SCHEDULED_JOB_NAMES.map((n) => `${SCHEDULER_PREFIX}${n}`));
  for (const scheduler of await queue.getJobSchedulers()) {
    const id = scheduler.key ?? scheduler.id;
    if (id && id.startsWith(SCHEDULER_PREFIX) && !wanted.has(id)) {
      await queue.removeJobScheduler(id);
      console.log(`[worker] removed stale schedule ${id}`);
    }
  }
}

async function drainOutbox(queue: Queue): Promise<void> {
  const db = await getDb();
  const outbox = db.collection<WorkerOutboxDocument>(WORKER_OUTBOX_COLLECTION);
  const docs = await outbox.find({}).sort({ createdAt: 1 }).limit(200).toArray();
  for (const doc of docs) {
    const parsed = parseJobRequest({ name: doc.name, jobId: doc._id, payload: doc.payload });
    if (!parsed.ok) {
      // Usually a job from a newer Next deploy this worker doesn't know yet: leave it for the next deploy.
      console.warn(`[worker] outbox job ${doc._id} skipped: ${parsed.error}`);
      continue;
    }
    await queue.add(parsed.job.name, parsed.job.payload, { jobId: parsed.job.jobId });
    await outbox.deleteOne({ _id: doc._id });
  }
  if (docs.length > 0) console.log(`[worker] outbox: ${docs.length} checked`);
}

export async function startWorker(): Promise<() => Promise<void>> {
  const secret = sharedSecret();
  const connection = new IORedis(redisUrl(), { maxRetriesPerRequest: null });
  const queue = new Queue(QUEUE_NAME, { connection, defaultJobOptions });
  await registerSchedules(queue);

  const jobContext = { redis: connection };
  const worker = new Worker(
    QUEUE_NAME,
    async (job) => processJob(job.name, job.data, jobContext),
    { connection: connection.duplicate({ maxRetriesPerRequest: null }), concurrency: concurrency() },
  );
  worker.on("completed", (job, result) => {
    console.log(`[worker] ${job.name} ${job.id} done`, JSON.stringify(result ?? null).slice(0, 500));
  });
  worker.on("failed", (job, error) => {
    console.error(`[worker] ${job?.name} ${job?.id} failed (attempt ${job?.attemptsMade}): ${error.message}`);
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      void onJobGaveUp(job.name, job.data, jobContext).catch((e: unknown) => console.error("[worker] give-up handler failed", e));
    }
  });

  const server = createServer((req, res) => {
    void (async () => {
      if (req.method === "GET" && req.url === "/healthz") {
        const redisOk = await connection.ping().then(() => true, () => false);
        sendJson(res, redisOk ? 200 : 503, { ok: redisOk, service: "worker" });
        return;
      }
      if (req.method === "POST" && req.url === "/jobs") {
        const body = await readSignedJson(req, res, secret);
        if (body === null) return;
        const parsed = parseJobRequest(body);
        if (!parsed.ok) {
          sendJson(res, 400, { error: parsed.error });
          return;
        }
        await queue.add(parsed.job.name, parsed.job.payload, { jobId: parsed.job.jobId });
        sendJson(res, 202, { ok: true, jobId: parsed.job.jobId });
        return;
      }
      sendJson(res, 404, { error: "Not found." });
    })().catch((error: unknown) => {
      console.error("[worker] request failed", error);
      if (!res.headersSent) sendJson(res, 500, { error: "Internal error." });
    });
  });
  const listenPort = port(8080);
  server.listen(listenPort, () => console.log(`[worker] listening on :${listenPort}`));

  const runOutbox = () => drainOutbox(queue).catch((error: unknown) => console.error("[worker] outbox drain failed", error));
  void runOutbox();
  const outboxTimer = setInterval(runOutbox, OUTBOX_INTERVAL_MS);

  return async () => {
    clearInterval(outboxTimer);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await worker.close();
    await queue.close();
    connection.disconnect();
  };
}
