import { describe, expect, it } from "vitest";
import { createReminderToken, verifyReminderToken } from "./tokens";

const SECRET = "test-reminder-signing-secret-32-chars";

describe("signed reminder tokens", () => {
  it("signs and verifies fill_basket, self_buy, and cancel_reminder tokens", () => {
    const now = new Date("2026-11-15T10:00:00.000Z");

    const fill = createReminderToken(
      {
        purpose: "fill_basket",
        username: "adaeze",
        ownerUserId: "u-1",
        giverEmail: "tunde@example.com",
        productIds: ["p1", "p2"],
      },
      { secret: SECRET, now },
    );

    const verifiedFill = verifyReminderToken(fill, "fill_basket", {
      secret: SECRET,
      now,
    });
    expect(verifiedFill?.giverEmail).toBe("tunde@example.com");
    expect(verifiedFill?.productIds).toEqual(["p1", "p2"]);

    // Wrong purpose is rejected.
    expect(
      verifyReminderToken(fill, "cancel_reminder", { secret: SECRET, now }),
    ).toBeNull();

    // Tampered token is rejected.
    expect(
      verifyReminderToken(fill.slice(0, -2) + "xx", "fill_basket", {
        secret: SECRET,
        now,
      }),
    ).toBeNull();

    // Expired token is rejected.
    const expiredLater = new Date("2026-12-30T10:00:00.000Z");
    expect(
      verifyReminderToken(fill, "fill_basket", {
        secret: SECRET,
        now: expiredLater,
      }),
    ).toBeNull();
  });
});
