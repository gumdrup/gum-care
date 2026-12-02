import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRealtimeMessage, rooms } from "./events";
import { parseJobRequest } from "./jobs";
import {
  createRealtimeToken,
  signRequest,
  SIGNATURE_HEADER,
  SIGNATURE_MAX_AGE_MS,
  TIMESTAMP_HEADER,
  verifyRealtimeToken,
  verifyRequest,
} from "./signing";
import { CONTRACT_VERSION } from "./version";

describe("contract version", () => {
  it("matches the contract files (update version.ts when they change)", () => {
    const files = ["events.ts", "jobs.ts", "outbox.ts", "signing.ts"];
    const content = files.map((f) => readFileSync(path.join(__dirname, f), "utf8")).join("");
    const hash = createHash("sha256").update(content).digest("hex").slice(0, 12);
    expect(CONTRACT_VERSION).toBe(hash);
  });
});

describe("request signing", () => {
  const secret = "s3cret";
  const body = JSON.stringify({ hello: "world" });

  it("accepts a fresh, untampered request", () => {
    const headers = signRequest(secret, body, 1_000_000);
    expect(
      verifyRequest({
        secret,
        body,
        timestamp: headers[TIMESTAMP_HEADER],
        signature: headers[SIGNATURE_HEADER],
        now: 1_000_000 + 1000,
      }),
    ).toBe(true);
  });

  it("rejects a changed body, a wrong secret, an old request and missing headers", () => {
    const headers = signRequest(secret, body, 1_000_000);
    const base = { timestamp: headers[TIMESTAMP_HEADER], signature: headers[SIGNATURE_HEADER], now: 1_000_000 };
    expect(verifyRequest({ ...base, secret, body: body + " " })).toBe(false);
    expect(verifyRequest({ ...base, secret: "other", body })).toBe(false);
    expect(verifyRequest({ ...base, secret, body, now: 1_000_000 + SIGNATURE_MAX_AGE_MS + 1 })).toBe(false);
    expect(verifyRequest({ secret, body, timestamp: null, signature: base.signature })).toBe(false);
    expect(verifyRequest({ secret: "", body, timestamp: base.timestamp, signature: base.signature, now: base.now })).toBe(false);
  });
});

describe("realtime tokens", () => {
  it("round-trips, drops invalid rooms and expires", () => {
    const token = createRealtimeToken("k", { sub: "u1", rooms: [rooms.store("abc"), "bad room", rooms.store("abc")] }, 0);
    const payload = verifyRealtimeToken("k", token, 1000);
    expect(payload?.sub).toBe("u1");
    expect(payload?.rooms).toEqual(["store:abc"]);
    expect(verifyRealtimeToken("k", token, 60 * 60 * 1000)).toBeNull();
    expect(verifyRealtimeToken("other", token, 1000)).toBeNull();
    expect(verifyRealtimeToken("k", token.replace(/^./, "x"), 1000)).toBeNull();
    expect(verifyRealtimeToken("k", 42, 1000)).toBeNull();
  });
});

describe("parsing", () => {
  it("validates job requests by name and payload", () => {
    expect(parseJobRequest({ name: "run-scheduled", jobId: "manual:reminders:1", payload: { job: "reminders" } }).ok).toBe(true);
    expect(parseJobRequest({ name: "run-scheduled", jobId: "x", payload: { job: "nope" } }).ok).toBe(false);
    expect(parseJobRequest({ name: "unknown", jobId: "x", payload: {} }).ok).toBe(false);
    expect(parseJobRequest({ name: "run-scheduled", jobId: "has space", payload: { job: "reminders" } }).ok).toBe(false);
  });

  it("validates realtime messages", () => {
    expect(parseRealtimeMessage({ room: "store:abc", event: "alerts.updated", data: { unclaimed: 2 } }).ok).toBe(true);
    expect(parseRealtimeMessage({ room: "store:abc", event: "alerts.updated", data: { unclaimed: -1 } }).ok).toBe(false);
    expect(parseRealtimeMessage({ room: "admin", event: "alerts.updated", data: { unclaimed: 1 } }).ok).toBe(false);
    expect(
      parseRealtimeMessage({
        room: rooms.admin("root"),
        event: "store.updated",
        data: { storeId: "s1", status: "pending_activation", reason: "complete_setup" },
      }).ok,
    ).toBe(true);
  });
});
