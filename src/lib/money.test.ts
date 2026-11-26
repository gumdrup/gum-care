import { describe, expect, it } from "vitest";
import { formatKobo, koboToNaira, nairaToKobo } from "./money";

describe("money helpers (integer kobo)", () => {
  it("converts between naira and integer kobo", () => {
    expect(nairaToKobo(2500)).toBe(250_000);
    expect(nairaToKobo(800.5)).toBe(80_050);
    expect(koboToNaira(250_000)).toBe(2500);
  });

  it("formats kobo as naira only at display time", () => {
    expect(formatKobo(250_000)).toBe("₦2,500");
    expect(formatKobo(80_050)).toBe("₦800.50");
    expect(formatKobo(0)).toBe("₦0");
  });

  it("rejects non-integer kobo amounts", () => {
    expect(() => formatKobo(2500.5)).toThrow(RangeError);
    expect(() => koboToNaira(10.1)).toThrow(RangeError);
  });
});
