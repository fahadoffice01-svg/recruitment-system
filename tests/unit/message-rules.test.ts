import { describe, expect, it } from "vitest";
import { MESSAGE_MAX, SUGGESTED_TEMPLATES, fillMessage, hasUnknownVar } from "@/lib/message-rules";

const vars = { name: "سارة {{job}}", job: "محلل $&", company: "شركة" };

describe("message placeholders", () => {
  it("fills known ones once, and never reads a value as a placeholder", () => {
    expect(fillMessage("{{name}} - {{ job }} - {{company}} - {{link}}", vars)).toBe("سارة {{job}} - محلل $& - شركة - {{link}}");
  });
  it("spots what a candidate would receive as raw braces", () => {
    for (const text of ["{{link}}", "{{Name}}", "{{name}", "{{ الاسم }}", "name}}"]) expect(hasUnknownVar(text), text).toBe(true);
    for (const text of ["{{name}} {{ company }}", "{a}", "بلا متغيرات"]) expect(hasUnknownVar(text), text).toBe(false);
  });
  it("ships suggestions that pass its own rules", () => {
    for (const { bodyAr, bodyEn } of SUGGESTED_TEMPLATES) for (const body of [bodyAr, bodyEn]) {
      expect(hasUnknownVar(body)).toBe(false);
      expect(body.length).toBeLessThan(MESSAGE_MAX);
    }
  });
});
