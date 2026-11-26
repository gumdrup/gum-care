import { describe, expect, it } from "vitest";
import { parseRootAdminEmails } from "./env";

describe("parseRootAdminEmails", () => {
  it("parses comma-separated emails case-insensitively and trims whitespace", () => {
    const result = parseRootAdminEmails(" Founder@Gumdrup.com , ops@gumdrup.com, ,invalid ");
    expect(result.has("founder@gumdrup.com")).toBe(true);
    expect(result.has("ops@gumdrup.com")).toBe(true);
    expect(result.size).toBe(2);
  });

  it("returns an empty set when unset or blank", () => {
    expect(parseRootAdminEmails(undefined).size).toBe(0);
    expect(parseRootAdminEmails("   ").size).toBe(0);
  });
});
