import { escapeHtml } from "@/lib/email-templates";
import type { ZipEntry } from "@/lib/export-file";

/**
 * ملف Excel (XLSX) بلا مكتبة إضافية. اخترناه بدل CSV لأن Excel بإعدادات عربية يخلط أعمدة CSV وحروفه وأرقام الجوال.
 * كل نص يُكتب نصًا صريحًا (inlineStr)، فلا يُنفذ كصيغة ولو بدأ بعلامة =.
 */
export type Cell = string | number | { day: string } | null | undefined;
export type Sheet = { name: string; columns: { title: string; width: number }[]; rows: Cell[][] | AsyncIterable<Cell[][]> };

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** أقصى طول يقبله Excel في خلية */
const MAX_TEXT = 32_767;

/** حروف التحكم وأنصاف الحروف المركبة يرفضها XML، فيرفض Excel الملف كله */
export const xmlText = (value: string) => escapeHtml(value.slice(0, MAX_TEXT).toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, ""));

const BOLD = 1;
const DATE = 2;
const text = (value: string, style = 0) => `<c t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;

function cell(value: Cell): string {
  // الخلية الفارغة تُكتب أيضًا، وإلا انزاح ما بعدها
  if (value === null || value === undefined || value === "") return "<c/>";
  if (typeof value === "string") return text(value);
  if (typeof value === "number") return `<c><v>${value}</v></c>`;
  // يعدّ Excel الأيام من نهاية 1899
  return `<c s="${DATE}"><v>${Date.parse(`${value.day}T00:00:00Z`) / 86_400_000 + 25_569}</v></c>`;
}
const row = (cells: string) => `<row>${cells}</row>`;

async function* sheetXml({ columns, rows }: Sheet, rtl: boolean): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  const cols = columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join("");
  yield encoder.encode(
    `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"${rtl ? ' rightToLeft="1"' : ""}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${row(columns.map((c) => text(c.title, BOLD)).join(""))}`,
  );
  for await (const batch of Array.isArray(rows) ? [rows] : rows) yield encoder.encode(batch.map((r) => row(r.map(cell).join(""))).join(""));
  yield encoder.encode("</sheetData></worksheet>");
}

const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/><xf numFmtId="164" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** أجزاء الملف لـ zipEntries. اسم الورقة حتى 31 حرفًا وبلا []:*?/\ */
export function xlsxEntries(sheets: Sheet[], rtl: boolean): ZipEntry[] {
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const parts = sheets.map((s, i) => ({ sheet: s, n: i + 1 }));
  const file = (name: string, body: string): ZipEntry => ({ name, open: async () => HEAD + body, compress: true });
  return [
    file("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${parts.map((p) => `<Override PartName="/xl/worksheets/sheet${p.n}.xml" ContentType="${type}.worksheet+xml"/>`).join("")}</Types>`),
    file("_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    file("xl/workbook.xml", `<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><sheets>${parts.map((p) => `<sheet name="${xmlText(p.sheet.name)}" sheetId="${p.n}" r:id="rId${p.n}"/>`).join("")}</sheets></workbook>`),
    file("xl/_rels/workbook.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${parts.map((p) => `<Relationship Id="rId${p.n}" Type="${RELS}/worksheet" Target="worksheets/sheet${p.n}.xml"/>`).join("")}<Relationship Id="rId${parts.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`),
    { name: "xl/styles.xml", open: async () => STYLES, compress: true },
    ...parts.map((p) => ({ name: `xl/worksheets/sheet${p.n}.xml`, open: async () => sheetXml(p.sheet, rtl), compress: true })),
  ];
}
