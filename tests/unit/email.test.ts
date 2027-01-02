import { describe, expect, it } from "vitest";
import { EMAIL_EVENTS, emailPriority, isCustomizable, renderEmail } from "@/lib/email-templates";

const opts = { company: "ACME", linkLabel: "Open" };

describe("email templates", () => {
  it("sends account mail first, then interviews, then applicants, then team alerts", () => {
    const order = (["auth.security_changed", "interview.scheduled", "message.to_candidate", "application.new"] as const).map(emailPriority);
    expect(order).toEqual([...order].sort((a, b) => b - a));
    expect(new Set(order).size).toBe(4);
  });

  it("every default template only uses its declared variables", () => {
    for (const [event, t] of Object.entries(EMAIL_EVENTS)) {
      const used = [t.subjectAr, t.subjectEn, t.bodyAr, t.bodyEn].join(" ").match(/\{\{\s*(\w+)\s*\}\}/g) ?? [];
      for (const u of used) expect(t.vars as readonly string[], event).toContain(u.replace(/[{}\s]/g, ""));
    }
  });

  it("escapes HTML in variables and keeps subject on one line", () => {
    const out = renderEmail(
      { subject: "Hi {{name}}", body: "Hello {{name}}" },
      { name: '<script>x</script>\r\nBcc: a@b.c', link: "https://example.com/a?b=1&c=2" },
      "en",
      opts,
    );
    expect(out.subject).not.toMatch(/[\r\n]/);
    expect(out.html).not.toContain("<script>");
    expect(out.html).toContain("&lt;script&gt;");
    expect(out.html).toContain('href="https://example.com/a?b=1&amp;c=2"');
    expect(out.text).toContain("Open: https://example.com/a?b=1&c=2");
  });

  it("uses RTL for Arabic", () => {
    const out = renderEmail({ subject: "s", body: "مرحبًا" }, {}, "ar", opts);
    expect(out.html).toContain('dir="rtl"');
  });
});

describe("password reset email", () => {
  it("cannot be customized, because its link is a secret", () => {
    expect(isCustomizable("auth.password_reset")).toBe(false);
    expect(isCustomizable("application.received")).toBe(true);
  });

  it("treats the template body as text, not HTML", () => {
    const out = renderEmail({ subject: "s", body: '<img src="https://x.test/?u={{link}}">' }, { link: "https://a.test" }, "en", opts);
    expect(out.html).not.toContain("<img");
  });
});
