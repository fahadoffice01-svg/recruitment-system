import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { escapeHtml } from "@/lib/email-templates";

export type ExportSection = { title: string; rows: [label: string, value: string | { href: string } | null | undefined][] };

/** مسار الملف داخل ZIP: لا يخرج من مجلده مهما كان اسم الملف الذي رفعه المتقدم، ولا يتكرر */
export function entryName(folder: string, index: number, fileName: string): string {
  const clean = fileName.replace(/[\p{C}\\/:*?"<>|]/gu, "_").trim();
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 ? [...clean.slice(dot)].slice(0, 10).join("") : "";
  // المقطع بالأحرف لا بالوحدات، فلا ينقسم حرف مركب
  const base = [...(ext ? clean.slice(0, dot) : clean)].slice(0, 80).join("");
  return `${folder}/${index}-${base || "file"}${ext}`;
}

/** صفحة واحدة مكتفية بنفسها تُفتح دون اتصال */
export function renderExport({ lang, title, intro, excluded, empty, sections }: { lang: "ar" | "en"; title: string; intro: string[]; excluded: { title: string; body: string[] }; empty: string; sections: ExportSection[] }): string {
  const e = escapeHtml;
  const cell = (value: string | { href: string }) => {
    if (typeof value === "string") return e(value);
    const href = value.href.split("/").map(encodeURIComponent).join("/");
    return `<a href="${e(href)}">${e(value.href.split("/").at(-1)!)}</a>`;
  };
  const table = ({ title: heading, rows }: ExportSection) => {
    const filled = rows.filter((r): r is [string, string | { href: string }] => !!r[1]);
    const body = filled.map(([label, value]) => `<tr><th dir="auto">${e(label)}</th><td dir="auto">${cell(value)}</td></tr>`).join("");
    return `<section><h2 dir="auto">${e(heading)}</h2>${body ? `<table>${body}</table>` : `<p>${e(empty)}</p>`}</section>`;
  };
  return `<!doctype html>
<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${e(title)}</title>
<style>
body{font-family:"IBM Plex Sans Arabic",Tahoma,Arial,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;line-height:1.7;color:#0f172a}
h1{font-size:1.6rem}h2{font-size:1.15rem;margin-top:2rem}
table{width:100%;border-collapse:collapse}
th,td{border-top:1px solid #e2e8f0;padding:.5rem;text-align:start;vertical-align:top;overflow-wrap:anywhere;white-space:pre-line}
th{width:35%;font-weight:600}
aside{border:1px solid #fcd34d;background:#fffbeb;padding:.25rem 1rem;border-radius:.5rem}
</style>
</head>
<body>
<h1>${e(title)}</h1>
${intro.map((p) => `<p>${e(p)}</p>`).join("")}
<aside><h2>${e(excluded.title)}</h2>${excluded.body.map((p) => `<p>${e(p)}</p>`).join("")}</aside>
${sections.map(table).join("\n")}
</body>
</html>
`;
}

export type ZipEntry = { name: string; compress?: boolean; open: () => Promise<AsyncIterable<Uint8Array> | string | null> };

/** ملف ZIP يُكتب قطعة قطعة، فلا تُحمَّل كل الملفات في الذاكرة. ما يعيد open له null يُتخطى */
export async function* zipEntries(entries: ZipEntry[]): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const ready: Uint8Array<ArrayBuffer>[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    ready.push(chunk as Uint8Array<ArrayBuffer>);
  });
  for (const { name, open, compress } of entries) {
    const body = await open();
    if (body === null) continue;
    const entry = compress ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name);
    // تكتب fflate حجم الجزء بعده وتعلن ذلك في أوله دون الفهرس، فترفض بعض البرامج الملف. 4 تصير البت 3 في الموضعين
    Object.assign(entry, { flag: 4 });
    zip.add(entry);
    if (typeof body === "string") entry.push(new TextEncoder().encode(body));
    else
      for await (const chunk of body) {
        entry.push(chunk);
        yield* ready.splice(0);
      }
    entry.push(new Uint8Array(0), true);
    yield* ready.splice(0);
  }
  zip.end();
  yield* ready.splice(0);
}
