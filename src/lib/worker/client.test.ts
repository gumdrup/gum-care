import { describe, expect, it, vi } from "vitest";
import { CONTRACT_HEADER, SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyRequest } from "@/shared/signing";
import { CONTRACT_VERSION } from "@/shared/version";
import type { WorkerOutboxDocument } from "@/shared/outbox";
import { enqueueJob, publishRealtime } from "./client";

const secret = "test-secret";
const now = () => new Date("2026-12-01T10:00:00Z");

function okFetch() {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response("{}", { status: 202 }));
}

describe("enqueueJob", () => {
  it("posts a signed request carrying the contract version", async () => {
    const fetchMock = okFetch();
    const saved: WorkerOutboxDocument[] = [];
    const result = await enqueueJob(
      "run-scheduled",
      { job: "reminders" },
      { jobId: "manual:reminders:1" },
      { fetch: fetchMock as unknown as typeof fetch, workerUrl: "https://worker.test", secret, now, saveToOutbox: async (d) => void saved.push(d) },
    );
    expect(result).toEqual({ via: "worker" });
    expect(saved).toHaveLength(0);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://worker.test/jobs");
    const headers = init!.headers as Record<string, string>;
    expect(headers[CONTRACT_HEADER]).toBe(CONTRACT_VERSION);
    expect(
      verifyRequest({
        secret,
        body: init!.body as string,
        timestamp: headers[TIMESTAMP_HEADER],
        signature: headers[SIGNATURE_HEADER],
        now: now().getTime(),
      }),
    ).toBe(true);
    expect(JSON.parse(init!.body as string)).toEqual({ name: "run-scheduled", jobId: "manual:reminders:1", payload: { job: "reminders" } });
  });

  it("saves to the outbox when the worker is down or refuses", async () => {
    for (const fetchMock of [
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
      vi.fn(async () => new Response("", { status: 409 })),
    ]) {
      const saved: WorkerOutboxDocument[] = [];
      const result = await enqueueJob(
        "run-scheduled",
        { job: "purchase-digest" },
        { jobId: "manual:digest:1" },
        { fetch: fetchMock as unknown as typeof fetch, workerUrl: "https://worker.test", secret, now, saveToOutbox: async (d) => void saved.push(d) },
      );
      expect(result.via).toBe("outbox");
      expect(saved[0]).toMatchObject({ _id: "manual:digest:1", name: "run-scheduled", payload: { job: "purchase-digest" } });
    }
  });

  it("saves to the outbox when the worker isn't configured", async () => {
    const saved: WorkerOutboxDocument[] = [];
    const result = await enqueueJob("run-scheduled", { job: "reminders" }, { jobId: "a" }, { workerUrl: null, secret, now, saveToOutbox: async (d) => void saved.push(d) });
    expect(result.via).toBe("outbox");
    expect(saved).toHaveLength(1);
  });

  it("rejects bad job IDs and payloads instead of queueing them", async () => {
    const deps = { workerUrl: "https://worker.test", secret, fetch: okFetch() as unknown as typeof fetch, saveToOutbox: async () => {} };
    await expect(enqueueJob("run-scheduled", { job: "reminders" }, { jobId: "bad id" }, deps)).rejects.toThrow();
    await expect(
      enqueueJob("run-scheduled", { job: "nope" } as never, { jobId: "ok" }, deps),
    ).rejects.toThrow();
  });
});

describe("publishRealtime", () => {
  it("posts to /events and never throws on network errors", async () => {
    const fetchMock = okFetch();
    expect(
      await publishRealtime("store:abc", "alerts.updated", { unclaimed: 1 }, { fetch: fetchMock as unknown as typeof fetch, realtimeUrl: "https://rt.test", secret }),
    ).toBe(true);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://rt.test/events");

    const failing = vi.fn(async () => {
      throw new TypeError("down");
    });
    expect(
      await publishRealtime("store:abc", "alerts.updated", { unclaimed: 1 }, { fetch: failing as unknown as typeof fetch, realtimeUrl: "https://rt.test", secret }),
    ).toBe(false);
  });

  it("does nothing when realtime isn't configured", async () => {
    expect(await publishRealtime("store:abc", "alerts.updated", { unclaimed: 1 }, { realtimeUrl: null, secret })).toBe(false);
  });
});
