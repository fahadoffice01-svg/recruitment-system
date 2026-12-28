import { describe, expect, it } from "vitest";
import { webhookSchema } from "@/lib/validation";
import { MAX_ATTEMPTS, nextAttempt, webhookBody } from "@/lib/webhook-events";
import { internalOrigins, isPublicAddress, newWebhookSecret, openSecret, parseTarget, sealSecret, signWebhook } from "@/lib/webhook-security";

describe("webhook signature", () => {
  // المثال المنشور في مكتبات Standard Webhooks
  it("matches the Standard Webhooks reference vector", () => {
    expect(signWebhook("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330, '{"test": 2432232314}')).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });
  it("creates secrets the standard accepts and keeps them unreadable without AUTH_SECRET", () => {
    const secret = newWebhookSecret();
    expect(Buffer.from(secret.slice(6), "base64")).toHaveLength(32);
    const sealed = sealSecret(secret, "auth");
    expect(sealed).not.toContain(secret.slice(6));
    expect(openSecret(sealed, "auth")).toBe(secret);
    expect(openSecret(sealed, "changed")).toBeNull();
    expect(openSecret(`${sealed.slice(0, -4)}AAAA`, "auth")).toBeNull();
    expect(openSecret("", "auth")).toBeNull();
    expect(() => sealSecret(secret, "")).toThrow();
  });
});

describe("webhook addresses", () => {
  it("accepts only addresses on the public internet", () => {
    for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
    for (const ip of [
      "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "224.0.0.1", "255.255.255.255",
      "::", "::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "fe80::1", "fd00::1", "64:ff9b::a00:1", "2002:7f00:1::", "2001:0:1::", "not-an-ip", "",
    ]) expect(isPublicAddress(ip), ip).toBe(false);
  });
  it("needs https without credentials, and sees through other spellings of an internal address", () => {
    const parse = (url: string) => { const t = parseTarget(url, new Set()); return typeof t === "string" ? t : t.url.href; };
    expect(parse("https://hr.example.com/hook?x=1")).toBe("https://hr.example.com/hook?x=1");
    for (const url of ["http://hr.example.com", "ftp://x.com", "https://u:p@x.com", "https://x.com/#a", "x.com", "", `https://x.com/${"a".repeat(500)}`]) expect(parse(url), url).toBe("invalid");
    for (const url of ["https://127.0.0.1", "https://2130706433", "https://0x7f.1", "https://[::1]:8443", "https://[::ffff:10.0.0.1]", "https://169.254.169.254/latest"]) expect(parse(url), url).toBe("blocked");
  });
  it("lets the server operator allow an exact internal origin", () => {
    const allowed = internalOrigins(" https://hr.local , http://10.0.0.5:8080/path, nonsense,");
    expect([...allowed]).toEqual(["https://hr.local", "http://10.0.0.5:8080"]);
    expect(parseTarget("http://10.0.0.5:8080/hook", allowed)).toMatchObject({ internal: true });
    expect(parseTarget("http://10.0.0.5:8081/hook", allowed)).toBe("invalid");
    expect(parseTarget("https://10.0.0.5:8080/hook", allowed)).toBe("blocked");
    expect(internalOrigins(undefined).size).toBe(0);
  });
});

describe("webhook messages", () => {
  const at = new Date("2027-01-10T09:00:00Z");
  it("carry identifiers only and point to the API", () => {
    expect(JSON.parse(webhookBody({ type: "application.hired", recordId: "a1", createdAt: at }))).toEqual({ type: "application.hired", timestamp: at.toISOString(), data: { id: "a1", path: "/api/v1/hires/a1" } });
    expect(JSON.parse(webhookBody({ type: "application.deleted", recordId: "a1", createdAt: at })).data).toEqual({ id: "a1", path: null });
    expect(JSON.parse(webhookBody({ type: "ping", recordId: "e1", createdAt: at })).data.path).toBeNull();
  });
  it("are retried with growing gaps for about a day", () => {
    const gaps = Array.from({ length: MAX_ATTEMPTS }, (_, i) => nextAttempt(i + 1, at)).map((d) => d && (d.getTime() - at.getTime()) / 3_600_000);
    expect(gaps.at(-1)).toBeNull();
    const waits = gaps.slice(0, -1) as number[];
    expect(waits).toEqual([...waits].sort((a, b) => a - b));
    expect(waits.reduce((a, b) => a + b)).toBeGreaterThan(23);
  });
  it("can only subscribe to known events", () => {
    const base = { name: "HR", url: "https://x.com" };
    expect(webhookSchema.safeParse({ ...base, events: ["application.hired", "job.published", "job.published"] }).data?.events).toEqual(["job.published", "application.hired"]);
    expect(webhookSchema.safeParse({ ...base, events: [] }).success).toBe(false);
    expect(webhookSchema.safeParse({ ...base, events: ["ping"] }).success).toBe(false);
  });
});
