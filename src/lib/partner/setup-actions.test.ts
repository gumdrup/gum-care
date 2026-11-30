import { describe, expect, it } from "vitest";
import { setupActionSchema } from "./setup-actions";

describe("setupActionSchema", () => {
  it("accepts each setup action and passes its payload through for the service to validate", () => {
    const bank = { bankCode: "058", bankName: "GTBank", accountNumber: "0123456789" };
    expect(setupActionSchema.parse({ storeId: "s1", action: "preview_bank", bank })).toEqual({
      action: "preview_bank",
      bank,
    });
    expect(setupActionSchema.parse({ action: "request_bank_change", bank })).toMatchObject({ bank });
    expect(setupActionSchema.parse({ action: "complete_setup", setup: { phone: "080" } })).toMatchObject({
      setup: { phone: "080" },
    });
    expect(setupActionSchema.parse({ action: "update_address", address: { placeId: "p" } })).toMatchObject({
      address: { placeId: "p" },
    });
  });

  it("rejects unknown actions", () => {
    expect(setupActionSchema.safeParse({ action: "activate" }).success).toBe(false);
    expect(setupActionSchema.safeParse(null).success).toBe(false);
  });
});
