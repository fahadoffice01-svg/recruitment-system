import { describe, expect, it } from "vitest";
import { mfaPending } from "@/lib/sso-config";
import { matchTotp, newRecoveryCodes, newTotpSecret, parseSecondFactor, totpCode, totpStep, totpUri } from "@/lib/totp";
import { openSecret, sealSecret } from "@/lib/webhook-security";

// سر أمثلة RFC 6238: "12345678901234567890"
const RFC = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("totp", () => {
  it("matches the RFC 6238 test values", () => {
    for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [20000000000, "353130"]] as const) {
      expect(totpCode(RFC, totpStep(seconds * 1000))).toBe(code);
    }
  });
  it("accepts one step of clock drift and no more, and says which step to burn", () => {
    const now = 1_800_000_000_000;
    const step = totpStep(now);
    for (const d of [-1, 0, 1]) expect(matchTotp(RFC, totpCode(RFC, step + d), now)).toBe(step + d);
    for (const d of [-2, 2]) expect(matchTotp(RFC, totpCode(RFC, step + d), now)).toBeNull();
  });
  it("creates 160-bit secrets the app can read", () => {
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
    expect(totpUri(RFC, "شركة A", "a+b@x.com")).toBe(`otpauth://totp/${encodeURIComponent("شركة A")}:a%2Bb%40x.com?secret=${RFC}&issuer=${encodeURIComponent("شركة A")}`);
  });
  it("reads Arabic digits, spaces, and recovery codes in any form", () => {
    expect(parseSecondFactor("٢٨٧ ٠٨٢")).toEqual({ totp: "287082" });
    const [code] = newRecoveryCodes();
    expect(parseSecondFactor(code.replace(/-/g, " ").toLowerCase())).toEqual({ recovery: code });
    for (const bad of ["", "12345", "1234567", "abcd-efgh", "' or 1=1"]) expect(parseSecondFactor(bad)).toBeNull();
  });
  it("seals under a key of its own, apart from webhook secrets", () => {
    const sealed = sealSecret(RFC, "auth", "mfa");
    expect(openSecret(sealed, "auth", "mfa")).toBe(RFC);
    expect(openSecret(sealed, "auth")).toBeNull();
  });
});

describe("required two-step sign-in", () => {
  const env = { MFA_REQUIRED: "true" };
  const staff = { role: "RECRUITER", mfaEnabledAt: null };
  it("holds back password staff until they enrol, and nobody else", () => {
    expect(mfaPending(staff, undefined, env)).toBe(true);
    expect(mfaPending({ ...staff, mfaEnabledAt: new Date() }, undefined, env)).toBe(false);
    expect(mfaPending(staff, "issuer|sub", env)).toBe(false);
    expect(mfaPending({ role: "CANDIDATE", mfaEnabledAt: null }, undefined, env)).toBe(false);
    expect(mfaPending(staff, undefined, {})).toBe(false);
  });
});
