import { describe, it, expect } from "vitest";
import {
  ALLOWED_CORS_ORIGINS,
  extractClientIp,
  sanitizeHttpsPortalUrl,
  sanitizeContactPhones,
  sanitizeCvVisibility,
  sanitizeAllowedAuthCountries,
} from "../securityHelpers";

describe("securityHelpers", () => {
  it("restricts CORS allowlist to official BizBooster origins and local dev ports", () => {
    expect(ALLOWED_CORS_ORIGINS).toContain("https://bizboosterstore.com");
    expect(ALLOWED_CORS_ORIGINS).toContain("https://admin.bizboosterstore.com");
    expect(ALLOWED_CORS_ORIGINS).not.toContain("*");
  });

  it("extracts first x-forwarded-for client IP or falls back cleanly", () => {
    expect(
      extractClientIp({
        headers: { "x-forwarded-for": "197.234.10.1, 10.0.0.1" },
        ip: "10.0.0.1",
      })
    ).toBe("197.234.10.1");
    expect(extractClientIp(undefined)).toBe("unknown");
  });

  it("sanitizes employer application portal URLs and rejects non-HTTPS schemes", () => {
    expect(sanitizeHttpsPortalUrl("https://recrutement.gabon.ga/jobs")).toBe(
      "https://recrutement.gabon.ga/jobs"
    );
    expect(sanitizeHttpsPortalUrl("   ")).toBeNull();
    expect(() => sanitizeHttpsPortalUrl("http://insecure.example.com")).toThrow();
    expect(() => sanitizeHttpsPortalUrl("javascript:alert(1)")).toThrow();
  });

  it("deduplicates and caps contactPhones to at most 3 valid phone strings", () => {
    expect(
      sanitizeContactPhones([
        "+241 07 11 22 33",
        "+24107112233",
        "+241 06 44 55 66",
        "123",
        "+241 01 77 88 99",
        "+241 05 99 00 11",
      ])
    ).toEqual(["+241 07 11 22 33", "+241 06 44 55 66", "+241 01 77 88 99"]);
  });

  it("defaults invalid CV visibility values to SIGNED_IN", () => {
    expect(sanitizeCvVisibility("PUBLIC")).toBe("PUBLIC");
    expect(sanitizeCvVisibility("EMPLOYERS_ONLY")).toBe("EMPLOYERS_ONLY");
    expect(sanitizeCvVisibility("SIGNED_IN")).toBe("SIGNED_IN");
    expect(sanitizeCvVisibility("ANYTHING_ELSE")).toBe("SIGNED_IN");
    expect(sanitizeCvVisibility(undefined)).toBe("SIGNED_IN");
  });

  it("defaults allowed auth countries strictly to GA and filters unknown codes", () => {
    expect(sanitizeAllowedAuthCountries(undefined)).toEqual(["GA"]);
    expect(sanitizeAllowedAuthCountries([])).toEqual(["GA"]);
    expect(sanitizeAllowedAuthCountries(["XX", 123])).toEqual(["GA"]);
    expect(sanitizeAllowedAuthCountries(["ga", "cm", "GA", "FR", "sn"])).toEqual([
      "GA",
      "CM",
      "SN",
    ]);
  });
});
