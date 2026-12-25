import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderEmail } from "@/lib/email-templates";
import { detectLogoType, fitLogo, logoSize } from "@/lib/logo-type";

const bytes = (...b: number[]) => new Uint8Array(b);

describe("company logo", () => {
  it("accepts PNG and JPEG by content only", () => {
    expect(detectLogoType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe("png");
    expect(detectLogoType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("jpg");
  });

  it("rejects SVG, HTML, WebP and truncated files", () => {
    for (const text of ['<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', "<!doctype html>", "RIFF0000WEBP", ""]) {
      expect(detectLogoType(new TextEncoder().encode(text))).toBeNull();
    }
    expect(detectLogoType(bytes(0x89, 0x50))).toBeNull();
  });

  it("reads the size and keeps the proportions in the email", () => {
    expect(logoSize(readFileSync("tests/fixtures/logo.png"))).toEqual({ width: 180, height: 48 });
    // مقطع APP0 بطول 4 ثم SOF0 بمقاس 200 في 1200
    expect(logoSize(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 200, 0x04, 0xb0, 3))).toEqual({ width: 1200, height: 200 });
    expect(logoSize(bytes(0xff, 0xd8, 0xff))).toBeNull();
    expect(fitLogo({ width: 1200, height: 200 })).toEqual({ width: 240, height: 40 });
    expect(fitLogo({ width: 100, height: 400 })).toEqual({ width: 12, height: 48 });
  });

  it("is an inline image in the email, with the company name as its text", () => {
    const render = (logo?: { cid: string; width: number; height: number }) => renderEmail({ subject: "s", body: "b" }, {}, "en", { company: 'A "B" <C>', linkLabel: "Open", logo }).html;
    expect(render({ cid: "logo", width: 100, height: 48 })).toContain('src="cid:logo" alt="A &quot;B&quot; &lt;C&gt;"');
    expect(render()).not.toContain("<img");
  });
});
