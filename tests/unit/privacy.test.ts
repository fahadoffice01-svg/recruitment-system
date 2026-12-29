import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { entryName, renderExport, zipEntries } from "@/lib/export-file";
import { defaultNotice, noticeBlocks } from "@/lib/privacy-text";
import { privacyNoticeSchema } from "@/lib/validation";

describe("privacy notice text", () => {
  it("turns lines into headings, paragraphs and one list for consecutive items", () => {
    expect(noticeBlocks("intro\r\n\r\n## Title\n- a\n- b\n\nend\n- c")).toEqual([
      { type: "text", text: "intro" },
      { type: "heading", text: "Title" },
      { type: "list", items: ["a", "b"] },
      { type: "text", text: "end" },
      { type: "list", items: ["c"] },
    ]);
  });
  it("states the configured retention with correct Arabic plurals", () => {
    const text = (months: number | null, days: number | null) => defaultNotice({ months, days });
    expect(text(12, 30).bodyAr).toContain("بعد 12 شهرًا");
    expect(text(6, 2).bodyAr).toContain("بعد 6 أشهر");
    expect(text(6, 2).bodyAr).toContain("بعد يومين");
    expect(text(1, 1).bodyEn).toContain("after 1 month,");
  });
  it("does not promise deletion that is switched off", () => {
    const { bodyAr, bodyEn } = defaultNotice({ months: null, days: null });
    expect(bodyEn).toContain("not deleted automatically");
    expect(bodyAr + bodyEn).not.toMatch(/null|undefined|NaN/);
  });
  it("has the same structure in both languages and can be published once a contact is added", () => {
    const notice = defaultNotice({ months: 12, days: 30 });
    const shape = (body: string) => noticeBlocks(body).map((b) => (b.type === "list" ? b.items.length : b.type));
    expect(shape(notice.bodyAr)).toEqual(shape(notice.bodyEn));
    expect(privacyNoticeSchema.safeParse({ ...notice, contact: " Privacy@Example.com ", acknowledge: true }).data?.contact).toBe("privacy@example.com");
    expect(privacyNoticeSchema.safeParse({ ...notice, contact: "", acknowledge: true }).success).toBe(false);
  });
});

describe("data copy", () => {
  it("keeps an uploaded file inside its folder whatever its name", () => {
    expect(entryName("resumes", 1, "../../etc/passwd").split("/")).toHaveLength(2);
    expect(entryName("resumes", 2, "..\\..\\a\u202Efdp.exe").split("/")).toHaveLength(2);
    expect(entryName("resumes", 3, "سيرة ذاتية.pdf")).toBe("resumes/3-سيرة ذاتية.pdf");
    // امتداد يُقطع عند حرف من وحدتين
    expect(() => encodeURIComponent(entryName("resumes", 6, `a.12345678${"𠀀".repeat(4)}`))).not.toThrow();
    expect(entryName("resumes", 4, "")).toBe("resumes/4-file");
    expect(entryName("resumes", 5, `${"a".repeat(300)}.docx`)).toBe(`resumes/5-${"a".repeat(80)}.docx`);
  });
  it("escapes what people typed and hides empty rows", () => {
    const html = renderExport({
      lang: "ar",
      title: "t",
      intro: [],
      excluded: { title: "x", body: ["<b>"] },
      empty: "-",
      sections: [{ title: "<script>alert(1)</script>", rows: [["q", '"><img src=x onerror=alert(1)>'], ["gone", null], ["f", { href: "resumes/1-a b.pdf" }]] }],
    });
    expect(html).not.toMatch(/<script|<img|<b>/);
    expect(html).not.toContain("gone");
    expect(html).toContain('href="resumes/1-a%20b.pdf"');
    expect(html).toContain('dir="rtl"');
  });
  it("writes a readable ZIP, skips lost files, and lets later entries know about them", async () => {
    const lost: string[] = [];
    const chunks: Uint8Array[] = [];
    async function* bytes() {
      yield new Uint8Array([1, 2]);
      yield new Uint8Array([3]);
    }
    for await (const c of zipEntries([
      { name: "resumes/1-سيرة.pdf", open: async () => bytes() },
      { name: "resumes/2-lost.pdf", open: async () => (lost.push("2"), null) },
      { name: "index.html", open: async () => `lost ${lost.join()}` },
    ])) chunks.push(c);
    const archive = Buffer.concat(chunks);
    // حجم كل جزء يأتي بعده، ويعلنه أول الجزء والفهرس معًا، وإلا رفضت بعض البرامج الملف
    for (const [signature, flags] of [["PK\x03\x04", 6], ["PK\x01\x02", 8]] as const) expect(archive[archive.indexOf(signature, 0, "latin1") + flags] & 8).toBe(8);
    const files = unzipSync(new Uint8Array(archive));
    expect(Object.keys(files)).toEqual(["resumes/1-سيرة.pdf", "index.html"]);
    expect([...files["resumes/1-سيرة.pdf"]]).toEqual([1, 2, 3]);
    expect(new TextDecoder().decode(files["index.html"])).toBe("lost 2");
  });
  it("stops with an error instead of finishing an incomplete copy", async () => {
    const run = async () => {
      for await (const chunk of zipEntries([{ name: "a", open: async () => Promise.reject(new Error("storage down")) }])) void chunk;
    };
    await expect(run()).rejects.toThrow("storage down");
  });
});
