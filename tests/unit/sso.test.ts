import { describe, expect, it } from "vitest";
import { isEmergencyAccount, linkableEmail, passwordAllowed, readSsoConfig, sessionValid } from "@/lib/sso-config";

const full = { OIDC_ISSUER: "https://id.example.com", OIDC_CLIENT_ID: "a", OIDC_CLIENT_SECRET: "b", APP_URL: "https://jobs.example.com" };

describe("readSsoConfig", () => {
  it("is off without settings, and reports a partial setup", () => {
    expect(readSsoConfig({ OIDC_ISSUER: "" })).toEqual({ config: null });
    expect(readSsoConfig({ ...full, OIDC_CLIENT_SECRET: "" }).problem).toBeTruthy();
    expect(readSsoConfig(full).config?.issuer).toBe("https://id.example.com");
  });
  it("needs https unless the app itself runs on http", () => {
    expect(readSsoConfig({ ...full, OIDC_ISSUER: "http://idp:9400" }).config).toBeNull();
    expect(readSsoConfig({ ...full, OIDC_ISSUER: "http://idp:9400", APP_URL: "http://localhost:3000" }).config).not.toBeNull();
    expect(readSsoConfig({ ...full, OIDC_ISSUER: "ftp://idp", APP_URL: "http://localhost:3000" }).config).toBeNull();
  });
  it("refuses Microsoft addresses that accept any company", () => {
    for (const t of ["common", "organizations", "consumers"]) {
      expect(readSsoConfig({ ...full, OIDC_ISSUER: `https://login.microsoftonline.com/${t}/v2.0` }).config).toBeNull();
    }
    expect(readSsoConfig({ ...full, OIDC_ISSUER: "https://login.microsoftonline.com/1b9d/v2.0" }).config).not.toBeNull();
  });
});

describe("linkableEmail", () => {
  it("accepts only an email the identity provider confirms", () => {
    expect(linkableEmail({ email: " Sara@Example.com ", email_verified: true }, false)).toBe("sara@example.com");
    expect(linkableEmail({ email: "sara@example.com" }, false)).toBeNull();
    expect(linkableEmail({ email: "sara@example.com", email_verified: false }, false)).toBeNull();
    expect(linkableEmail({ email: "sara@example.com", xms_edov: "1" }, false)).toBe("sara@example.com");
    expect(linkableEmail({ email_verified: true }, false)).toBeNull();
  });
  it("refuses personal Google accounts opened with a work email", () => {
    const google = { iss: "https://accounts.google.com", email: "sara@example.com", email_verified: true };
    expect(linkableEmail(google, false)).toBeNull();
    expect(linkableEmail({ ...google, hd: "example.com" }, false)).toBe("sara@example.com");
  });
  it("uses the sign-in name only when the company vouches for emails", () => {
    expect(linkableEmail({ preferred_username: "sara@example.com" }, true)).toBe("sara@example.com");
    expect(linkableEmail({ preferred_username: "sara" }, true)).toBeNull();
    expect(linkableEmail({ preferred_username: "sara@example.com", email_verified: true }, false)).toBeNull();
  });
});

describe("password sign-in when SSO is required", () => {
  const env = { SSO_REQUIRED: "true", SSO_EMERGENCY_EMAIL: "Admin@example.com" };
  it("stays open for applicants and the emergency administrator only", () => {
    expect(passwordAllowed({ email: "c@x.com", role: "CANDIDATE" }, env)).toBe(true);
    expect(passwordAllowed({ email: "admin@example.com", role: "ADMIN" }, env)).toBe(true);
    expect(passwordAllowed({ email: "other@example.com", role: "ADMIN" }, env)).toBe(false);
    expect(passwordAllowed({ email: "hr@example.com", role: "HR_MANAGER" }, env)).toBe(false);
    expect(passwordAllowed({ email: "hr@example.com", role: "HR_MANAGER" }, {})).toBe(true);
  });
  it("needs an administrator role and a configured email", () => {
    expect(isEmergencyAccount({ email: "admin@example.com", role: "RECRUITER" }, env)).toBe(false);
    expect(isEmergencyAccount({ email: "", role: "ADMIN" }, {})).toBe(false);
    expect(isEmergencyAccount({ email: "first@example.com", role: "ADMIN" }, { ADMIN_EMAIL: "first@example.com", SSO_EMERGENCY_EMAIL: "" })).toBe(true);
  });
});

describe("sessionValid", () => {
  const hour = 3600_000;
  const now = 1_800_000_000_000;
  const user = { email: "hr@example.com", role: "HR_MANAGER", passwordChangedAt: null, accounts: [{ providerAccountId: "i|1", createdAt: new Date(now - 2 * hour) }] };
  it("ends eight hours after sign-in, however often the cookie is renewed", () => {
    expect(sessionValid({ loginAt: now - 7 * hour }, user, {}, now)).toBe(true);
    expect(sessionValid({ loginAt: now - 8 * hour - 1 }, user, {}, now)).toBe(false);
  });
  it("ends when the password changes or SSO becomes required", () => {
    expect(sessionValid({ loginAt: now - 2 * hour }, { ...user, passwordChangedAt: new Date(now - hour) }, {}, now)).toBe(false);
    expect(sessionValid({ loginAt: now }, user, { SSO_REQUIRED: "true" }, now)).toBe(false);
    expect(sessionValid({ loginAt: now, sso: "i|1" }, user, { SSO_REQUIRED: "true" }, now)).toBe(true);
  });
  it("ends when the identity is unlinked, even if it is linked again", () => {
    expect(sessionValid({ loginAt: now - hour, sso: "i|1" }, { ...user, accounts: [] }, {}, now)).toBe(false);
    expect(sessionValid({ loginAt: now - 3 * hour, sso: "i|1" }, user, {}, now)).toBe(false);
  });
});
