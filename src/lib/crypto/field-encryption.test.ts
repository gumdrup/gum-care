import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptBankDetails,
  encryptBankDetails,
  redactSensitiveForLogs,
} from "./field-encryption";

const TEST_KEY = crypto.randomBytes(32).toString("base64");
const OTHER_KEY = crypto.randomBytes(32).toString("base64");

describe("AES-256-GCM field-level encryption for vendor bank details", () => {
  const sample = {
    bankName: "GTBank",
    accountNumber: "0123456789",
    accountName: "Zainab Care Supplies Ltd",
  };

  it("encrypts to opaque ciphertext with random IV and decrypts back accurately", () => {
    const enc1 = encryptBankDetails(sample, TEST_KEY);
    const enc2 = encryptBankDetails(sample, TEST_KEY);

    expect(enc1.bankName).toBe("GTBank");
    expect(enc1.last4).toBe("6789");
    expect(enc1.ciphertext).toMatch(/^v1:/);
    // Fresh IV every call so identical inputs never produce identical ciphertext.
    expect(enc1.ciphertext).not.toBe(enc2.ciphertext);

    // Stored ciphertext never contains plaintext account number or account name.
    expect(enc1.ciphertext).not.toContain("0123456789");
    expect(enc1.ciphertext).not.toContain("Zainab");
    expect(enc1.ciphertext).not.toContain("GTBank");

    expect(decryptBankDetails(enc1.ciphertext, TEST_KEY)).toEqual(sample);
    expect(decryptBankDetails(enc2.ciphertext, TEST_KEY)).toEqual(sample);
  });

  it("rejects tampered ciphertext or wrong key without leaking plaintext", () => {
    const enc = encryptBankDetails(sample, TEST_KEY);
    const parts = enc.ciphertext.split(":");
    const tampered = [parts[0], parts[1], parts[2], "AAAA" + (parts[3] ?? "")].join(":");

    expect(() => decryptBankDetails(tampered, TEST_KEY)).toThrow(
      "Failed to decrypt vendor bank details.",
    );
    expect(() => decryptBankDetails(enc.ciphertext, OTHER_KEY)).toThrow(
      "Failed to decrypt vendor bank details.",
    );
  });

  it("ensures plaintext bank details, addresses, and phones never appear in redacted logs", () => {
    const enc = encryptBankDetails(sample, TEST_KEY);
    const logPayload = redactSensitiveForLogs({
      event: "vendor.saved",
      vendorId: "v-1",
      bankLast4: enc.last4,
      bankDetails: sample,
      bankDetailsEncrypted: enc.ciphertext,
      phone: "+2348031234567",
      address: { street: "14 Admiralty Way", area: "Lekki" },
    });

    const serialized = JSON.stringify(logPayload);
    expect(serialized).not.toContain("0123456789");
    expect(serialized).not.toContain("Zainab Care Supplies Ltd");
    expect(serialized).not.toContain("Admiralty");
    expect(serialized).not.toContain("8031234567");
    expect(serialized).toContain("6789");
    expect(serialized).toContain("[REDACTED]");
  });
});
