import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLIC_MESSAGES } from "@/i18n/client-messages";
import ar from "../../messages/ar.json";

const APP = "src/app/[locale]";

function resolve(from: string, spec: string) {
  const base = spec.startsWith("@/") ? join("src", spec.slice(2)) : spec.startsWith(".") ? join(dirname(from), spec) : null;
  return base && [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((p) => /\.tsx?$/.test(p) && existsSync(p));
}

/** كل ما تطلبه useTranslations في الملفات التي تصل إليها صفحات المجلد */
function namespaces(files: string[]) {
  const seen = new Set<string>();
  const found = new Set<string>();
  const queue = [...files];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const [, name] of source.matchAll(/useTranslations\(\s*["'`]?([\w.]*)/g)) found.add(name.split(".")[0]);
    for (const [, spec] of source.matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)) {
      const next = resolve(file, spec);
      if (next) queue.push(next);
    }
  }
  return found;
}

const pages = (readdirSync(APP, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => join(APP, f));

describe("messages sent to the browser", () => {
  it("covers every client component outside the dashboard", () => {
    const used = namespaces(pages.filter((f) => !f.startsWith(join(APP, "dashboard"))));
    expect(used).toContain("Apply");
    expect([...used].filter((name) => !(PUBLIC_MESSAGES as readonly string[]).includes(name))).toEqual([]);
  });
  it("sends no namespace that is unused or missing", () => {
    const used = namespaces(pages.filter((f) => !f.startsWith(join(APP, "dashboard"))));
    for (const name of PUBLIC_MESSAGES) {
      expect(ar).toHaveProperty(name);
      expect(used).toContain(name);
    }
  });
});
