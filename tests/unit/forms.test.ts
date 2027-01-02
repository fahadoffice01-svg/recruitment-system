import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";

/** وسم النموذج كاملًا، ولو حوت خصائصه دوال */
function formTags(code: string): string[] {
  return [...code.matchAll(/<form\b/g)].map(({ index }) => {
    let depth = 0;
    let i = index;
    for (; i < code.length && !(code[i] === ">" && depth === 0); i++) depth += code[i] === "{" ? 1 : code[i] === "}" ? -1 : 0;
    return code.slice(index, i);
  });
}

// إرسال يسبق تحميل الصفحة يرسله المتصفح بنفسه. بلا action يضيع ما كُتب، ويظهر في عنوان الصفحة وسجلات الخادم
it("a form handled in the browser still works before the page finishes loading", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
  const handled = files.flatMap((file) => formTags(readFileSync(`src/${file}`, "utf8")).filter((tag) => tag.includes("onSubmit=")).map((tag) => ({ file, tag })));
  expect(handled.length).toBeGreaterThan(40);
  // نموذج التعبئة من وظيفة سابقة رابط بطبعه، وحقله الوحيد رقم الوظيفة
  const missing = handled.filter(({ file, tag }) => !/\baction=/.test(tag) && !file.endsWith("copy-job-form.tsx")).map(({ file }) => file);
  expect(missing).toEqual([]);
});
