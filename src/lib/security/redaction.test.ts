import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { encryptBankDetails } from "@/lib/crypto/field-encryption";
import {
  buildSafeErrorReport,
  buildSafeLogRecord,
  reportMonitoredError,
  trackPrdMetric,
} from "@/lib/observability/telemetry";

const TEST_KEY = crypto.randomBytes(32).toString("base64");

describe("Phase 6 log, error report, and analytics redaction", () => {
  const bankDetails = {
    bankName: "GTBank",
    accountNumber: "0123456789",
    accountName: "Maitama Care Supplies Ltd",
  };
  const encrypted = encryptBankDetails(bankDetails, TEST_KEY);

  it("never lets addresses, phones, emails, or bank details appear in structured logs", () => {
    const record = buildSafeLogRecord("info", "package.claimed by +2348031234567", {
      packageId: "pkg_123",
      phone: "+2348031234567",
      altPhone: "08031234567",
      address: {
        street: "14 Admiralty Way, Flat 4B",
        area: "Lekki Phase 1",
        landmark: "Beside blue gate",
      },
      bankDetails,
      bankDetailsEncrypted: encrypted.ciphertext,
      giverEmail: "tunde@example.com",
      noteText: "Call 08031234567 or pay 0123456789 at tunde@example.com",
    });

    const out = JSON.stringify(record);
    expect(out).not.toContain("Admiralty");
    expect(out).not.toContain("Lekki Phase 1");
    expect(out).not.toContain("8031234567");
    expect(out).not.toContain("0123456789");
    expect(out).not.toContain("Maitama Care Supplies");
    expect(out).not.toContain("tunde@example.com");
    expect(out).not.toContain(encrypted.ciphertext);
    expect(out).toContain("pkg_123");
  });

  it("scrubs sensitive values from Error messages, stack traces, and PostHog telemetry", async () => {
    const err = new Error(
      `Failed delivery to +2348039876543 account 0099887766 (${encrypted.ciphertext}) for ada@example.com`,
    );

    const capturedBodies: string[] = [];
    const fakeFetch: typeof fetch = async (_url, init) => {
      capturedBodies.push(String(init?.body ?? ""));
      return new Response("ok", { status: 200 });
    };

    const report = await reportMonitoredError(
      "fulfilment.error",
      err,
      {
        recipientPhone: "+2348039876543",
        street: "22 Aminu Kano Crescent",
        accountNumber: "0099887766",
      },
      {
        fetchImpl: fakeFetch,
        errorWebhookUrl: "https://monitor.example.com/ingest",
      },
    );

    const metric = await trackPrdMetric(
      "gift_paid",
      "ada@example.com",
      {
        citySlug: "abuja",
        phone: "+2348039876543",
        address: { street: "22 Aminu Kano Crescent" },
        accountNumber: "0099887766",
      },
      {
        fetchImpl: fakeFetch,
        posthogApiKey: "phc_test_key",
      },
    );

    expect(metric.sent).toBe(true);
    expect(capturedBodies).toHaveLength(2);

    const allEmitted = JSON.stringify([report, metric.payload, ...capturedBodies]);
    expect(allEmitted).not.toContain("8039876543");
    expect(allEmitted).not.toContain("0099887766");
    expect(allEmitted).not.toContain("Aminu Kano");
    expect(allEmitted).not.toContain("ada@example.com");
    expect(allEmitted).not.toContain(encrypted.ciphertext);
    expect(allEmitted).toContain("abuja");

    // Also verify buildSafeErrorReport directly on non-Error values.
    const rawReport = buildSafeErrorReport("raw.err", "Phone +2348091112222 failed");
    expect(JSON.stringify(rawReport)).not.toContain("8091112222");
  });
});
