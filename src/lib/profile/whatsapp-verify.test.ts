import { describe, expect, it } from "vitest";
import type { RecipientProfileDocument } from "@/lib/db/collections";
import {
  createMetaWhatsAppSender,
  type WhatsAppAlertPayload,
  type WhatsAppSender,
} from "@/lib/notifications/whatsapp";
import { isProfileReadyForPublicSharing, resolveRecipientWhatsAppPhone } from "./service";
import {
  confirmNoWhatsApp,
  sendWhatsAppVerificationCode,
  verifyWhatsAppCode,
  type WhatsAppVerifyStore,
} from "./whatsapp-verify";

function createFixture() {
  let now = new Date("2026-11-29T10:00:00.000Z");
  const profile: RecipientProfileDocument = {
    userId: "u-wa-1",
    name: "Chidinma",
    phone: "+2348031112222",
    username: "chidinma",
    usernameNormalized: "chidinma",
    usernameChangedAt: null,
    lastPeriodStartDate: "2026-11-01",
    cycleLengthDays: 28,
    city: "Lagos",
    citySlug: "lagos",
    zone: "Lekki Phase 1",
    address: { street: "10 Admiralty Way", area: "Lekki Phase 1" },
    waitlistedCity: null,
    headerImage: null,
    createdAt: now,
    updatedAt: now,
  };

  const sent: WhatsAppAlertPayload[] = [];
  const whatsapp: WhatsAppSender = {
    async send(payload) {
      sent.push(payload);
      return { sent: true, provider: "meta_cloud_api", messageId: "wamid.verify" };
    },
  };

  const store: WhatsAppVerifyStore = {
    async findProfileByUserId(userId) {
      return userId === profile.userId ? profile : null;
    },
    async updateWhatsAppFields(userId, patch, ts) {
      if (userId !== profile.userId) return;
      Object.assign(profile, patch, { updatedAt: ts });
    },
  };

  return {
    profile,
    sent,
    whatsapp,
    store,
    now: () => now,
    advanceMs: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe("WhatsApp verification & public link activation gate", () => {
  it("blocks public sharing until WhatsApp is verified via 6-digit code or opted out", async () => {
    const f = createFixture();
    expect(isProfileReadyForPublicSharing(f.profile)).toBe(false);
    expect(resolveRecipientWhatsAppPhone(f.profile)).toBeNull();

    // Send 6-digit code to a separate WhatsApp number
    const sendRes = await sendWhatsAppVerificationCode(
      "u-wa-1",
      "+2348095556666",
      {
        store: f.store,
        whatsapp: f.whatsapp,
        generateCode: () => "482910",
        now: f.now,
      },
    );
    expect(sendRes.sent).toBe(true);
    expect(sendRes.pendingPhone).toBe("+2348095556666");
    expect(f.sent).toHaveLength(1);
    expect(isProfileReadyForPublicSharing(f.profile)).toBe(false);

    // Wrong code fails and keeps link inactive
    await expect(
      verifyWhatsAppCode("u-wa-1", "000000", { store: f.store, now: f.now }),
    ).rejects.toMatchObject({ code: "WRONG_CODE" });
    expect(isProfileReadyForPublicSharing(f.profile)).toBe(false);

    // Correct code verifies WhatsApp and enables public sharing
    const verified = await verifyWhatsAppCode("u-wa-1", "482910", {
      store: f.store,
      now: f.now,
    });
    expect(verified.whatsappPhone).toBe("+2348095556666");
    expect(isProfileReadyForPublicSharing(f.profile)).toBe(true);
    expect(resolveRecipientWhatsAppPhone(f.profile)).toBe("+2348095556666");
  });

  it("allows confirming 'I don't have WhatsApp' to enable public link with email-only alerts", async () => {
    const f = createFixture();
    expect(isProfileReadyForPublicSharing(f.profile)).toBe(false);

    await confirmNoWhatsApp("u-wa-1", { store: f.store, now: f.now });
    expect(f.profile.noWhatsappConfirmed).toBe(true);
    expect(f.profile.whatsappVerified).toBe(false);
    expect(resolveRecipientWhatsAppPhone(f.profile)).toBeNull();
    expect(isProfileReadyForPublicSharing(f.profile)).toBe(true);
  });

  it("rejects expired verification codes", async () => {
    const f = createFixture();
    await sendWhatsAppVerificationCode("u-wa-1", "+2348031112222", {
      store: f.store,
      whatsapp: f.whatsapp,
      generateCode: () => "654321",
      now: f.now,
    });
    f.advanceMs(11 * 60 * 1000);
    await expect(
      verifyWhatsAppCode("u-wa-1", "654321", { store: f.store, now: f.now }),
    ).rejects.toMatchObject({ code: "CODE_EXPIRED" });
  });

  it("sends both body and index-0 url button components for Meta Authentication copy-code template", async () => {
    const f = createFixture();
    let capturedBody: Record<string, unknown> | null = null;
    const sender = createMetaWhatsAppSender({
      config: {
        accessToken: "test-token",
        phoneNumberId: "1234567890",
        apiVersion: "v21.0",
      },
      fetchImpl: async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ messages: [{ id: "wamid.otp" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    await sendWhatsAppVerificationCode("u-wa-1", "+2348031112222", {
      store: f.store,
      whatsapp: sender,
      generateCode: () => "482910",
      now: f.now,
    });

    expect(capturedBody).toMatchObject({
      to: "2348031112222",
      type: "template",
      template: {
        name: "gumdrup_whatsapp_verify",
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: [{ type: "text", text: "482910" }],
          },
          {
            type: "button",
            sub_type: "url",
            index: "0",
            parameters: [{ type: "text", text: "482910" }],
          },
        ],
      },
    });
  });
});
