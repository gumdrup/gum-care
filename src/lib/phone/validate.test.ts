import { describe, expect, it } from "vitest";
import { parseAndValidatePhone, toNationalInputValue } from "./validate";

describe("phone validation with libphonenumber-js", () => {
  it("accepts valid Nigerian mobile numbers in local, national, and E.164 formats", () => {
    expect(parseAndValidatePhone("0803 123 4567", "NG")).toMatchObject({
      ok: true,
      e164: "+2348031234567",
      country: "NG",
    });

    expect(parseAndValidatePhone("8031234567", "NG")).toMatchObject({
      ok: true,
      e164: "+2348031234567",
      country: "NG",
    });

    expect(parseAndValidatePhone("+2348031234567", "NG")).toMatchObject({
      ok: true,
      e164: "+2348031234567",
      country: "NG",
    });
  });

  it("rejects invalid, too-short, or non-Nigerian numbers", () => {
    expect(parseAndValidatePhone("0803123", "NG").ok).toBe(false);
    expect(parseAndValidatePhone("1234567890", "NG").ok).toBe(false);
    expect(parseAndValidatePhone("+14155552671", "NG").ok).toBe(false);
    expect(parseAndValidatePhone("", "NG").ok).toBe(false);
  });

  it("extracts national number cleanly for input editing", () => {
    expect(toNationalInputValue("+2348031234567", "NG")).toBe("8031234567");
  });
});
