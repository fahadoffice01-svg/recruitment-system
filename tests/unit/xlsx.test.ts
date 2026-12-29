import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { zipEntries } from "@/lib/export-file";
import { xlsxEntries, xmlText, type Cell } from "@/lib/xlsx";

async function open(rows: Cell[][] | AsyncIterable<Cell[][]>, rtl = true) {
  const chunks: Uint8Array[] = [];
  for await (const c of zipEntries(xlsxEntries([{ name: "المرشحون", columns: [{ title: "الاسم", width: 20 }], rows }], rtl))) chunks.push(c);
  const files = unzipSync(new Uint8Array(Buffer.concat(chunks)));
  return { files, sheet: new TextDecoder().decode(files["xl/worksheets/sheet1.xml"]), book: new TextDecoder().decode(files["xl/workbook.xml"]) };
}

describe("xlsx", () => {
  it("writes text as text, so nothing an applicant typed runs as a formula", async () => {
    const { sheet } = await open([['=HYPERLINK("http://x")', "+966500000000", "@cmd", "-1"]]);
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain('<c t="inlineStr"><is><t xml:space="preserve">+966500000000</t></is></c>');
    expect(sheet).toContain("=HYPERLINK(&quot;http://x&quot;)");
  });
  it("keeps empty cells in place and writes numbers and days as real values", async () => {
    const { sheet } = await open([[null, 0, undefined, { day: "2027-01-01" }, ""]]);
    expect(sheet).toContain('<row><c/><c><v>0</v></c><c/><c s="2"><v>46388</v></c><c/></row>');
  });
  it("drops characters that would make Excel refuse the whole file", () => {
    expect(xmlText("a\u0000\u000Bb\n<&>\uFFFF")).toBe("ab\n&lt;&amp;&gt;");
    expect(xmlText("x\uD83D")).toBe("x\uFFFD");
    expect(xmlText("س".repeat(40_000))).toHaveLength(32_767);
  });
  it("joins batches in one sheet, right to left for Arabic", async () => {
    async function* batches() {
      yield [["أ"]];
      yield [["ب"], ["ج"]];
    }
    const { sheet, book, files } = await open(batches());
    expect(sheet.match(/<row>/g)).toHaveLength(4);
    expect(sheet).toContain('rightToLeft="1"');
    expect((await open([], false)).sheet).not.toContain("rightToLeft");
    expect(book).toContain('name="المرشحون"');
    expect(Object.keys(files)[0]).toBe("[Content_Types].xml");
  });
});
