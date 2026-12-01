/**
 * Next -> worker / socket service. Next never talks to Redis: it sends signed HTTPS requests.
 *
 * - enqueueJob: POST {WORKER_URL}/jobs. If the worker can't be reached (or refuses because it
 *   runs a different contract version), the job goes into the Mongo outbox and the worker picks
 *   it up later. Callers don't need to handle failure.
 * - publishRealtime: POST {REALTIME_URL}/events. Best effort: screens refetch on reconnect, so a
 *   lost event only means a slower update.
 *
 * Env: WORKER_URL, REALTIME_URL, WORKER_SHARED_SECRET.
 */
import { getDb } from "@/lib/db/client";
import { type JobName, type JobPayload, JOB_ID_PATTERN, JOB_PAYLOADS } from "@/shared/jobs";
import { type RealtimeEventData, type RealtimeEventName, REALTIME_EVENTS, ROOM_PATTERN } from "@/shared/events";
import { WORKER_OUTBOX_COLLECTION, type WorkerOutboxDocument } from "@/shared/outbox";
import { CONTRACT_HEADER, signRequest } from "@/shared/signing";
import { CONTRACT_VERSION } from "@/shared/version";

export interface WorkerClientDeps {
  fetch?: typeof fetch;
  workerUrl?: string | null;
  realtimeUrl?: string | null;
  secret?: string | null;
  saveToOutbox?: (doc: WorkerOutboxDocument) => Promise<void>;
  now?: () => Date;
  timeoutMs?: number;
}

function envUrl(name: string): string | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

async function defaultSaveToOutbox(doc: WorkerOutboxDocument): Promise<void> {
  const db = await getDb();
  // Upsert by job ID: saving the same job twice keeps the first copy.
  await db
    .collection<WorkerOutboxDocument>(WORKER_OUTBOX_COLLECTION)
    .updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
}

async function signedPost(
  deps: WorkerClientDeps,
  url: string,
  secret: string,
  body: unknown,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const text = JSON.stringify(body);
  const doFetch = deps.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 5000);
  try {
    const response = await doFetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [CONTRACT_HEADER]: CONTRACT_VERSION,
        ...signRequest(secret, text, (deps.now ?? (() => new Date()))().getTime()),
      },
      body: text,
      signal: controller.signal,
    });
    if (response.ok) return { ok: true };
    return { ok: false, reason: `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.name + ": " + error.message : "network error" };
  } finally {
    clearTimeout(timer);
  }
}

export type EnqueueResult = { via: "worker" } | { via: "outbox"; reason: string };

/**
 * Hand a job to the worker. `jobId` must be deterministic (order / payment / product ID)
 * so a retry never runs the work twice.
 */
export async function enqueueJob<N extends JobName>(
  name: N,
  payload: JobPayload<N>,
  options: { jobId: string },
  deps: WorkerClientDeps = {},
): Promise<EnqueueResult> {
  if (!JOB_ID_PATTERN.test(options.jobId)) {
    throw new Error(`Invalid job ID "${options.jobId}": use letters, digits and :_- only.`);
  }
  // Fail loudly on a programming error instead of parking a bad job in the outbox.
  const parsed = JOB_PAYLOADS[name].parse(payload);

  const workerUrl = deps.workerUrl !== undefined ? deps.workerUrl : envUrl("WORKER_URL");
  const secret = deps.secret !== undefined ? deps.secret : process.env.WORKER_SHARED_SECRET?.trim() || null;

  let reason: string;
  if (!workerUrl || !secret) {
    reason = "WORKER_URL or WORKER_SHARED_SECRET not set";
  } else {
    const result = await signedPost(deps, `${workerUrl}/jobs`, secret, { name, jobId: options.jobId, payload: parsed });
    if (result.ok) return { via: "worker" };
    reason = result.reason;
  }

  const save = deps.saveToOutbox ?? defaultSaveToOutbox;
  await save({
    _id: options.jobId,
    name,
    payload: parsed,
    createdAt: (deps.now ?? (() => new Date()))(),
    reason,
  });
  // The outbox record keeps `reason`; the worker logs when it drains it.
  return { via: "outbox", reason };
}

/** Push a realtime event to a room. Never throws; returns whether the socket service took it. */
export async function publishRealtime<N extends RealtimeEventName>(
  room: string,
  event: N,
  data: RealtimeEventData<N>,
  deps: WorkerClientDeps = {},
): Promise<boolean> {
  if (!ROOM_PATTERN.test(room) || !REALTIME_EVENTS[event].safeParse(data).success) {
    if (process.env.NODE_ENV !== "production") {
      throw new Error(`Invalid realtime event ${event} for room ${room}.`);
    }
    return false;
  }
  const realtimeUrl = deps.realtimeUrl !== undefined ? deps.realtimeUrl : envUrl("REALTIME_URL");
  const secret = deps.secret !== undefined ? deps.secret : process.env.WORKER_SHARED_SECRET?.trim() || null;
  if (!realtimeUrl || !secret) return false;
  const result = await signedPost({ timeoutMs: 2000, ...deps }, `${realtimeUrl}/events`, secret, { room, event, data });
  return result.ok;
}
