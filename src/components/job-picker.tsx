"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inputClass } from "@/components/ui";
import type { JobChoice } from "@/lib/job-admin";

/** ما يُعرض في المرة الواحدة */
const JOB_CHOICES = 20;

/**
 * اختيار وظيفة بكتابة جزء من مسماها، بدل قائمة بكل وظائف المجموعة.
 * ما كُتب دون اختيار لا يُرسل: يعود الحقل إلى آخر اختيار عند مغادرته. وتفريغه يلغي الاختيار.
 */
export function JobPicker({ name, label, placeholder, selected, only, exclude, required }: { name: string; label: string; placeholder: string; selected?: { id: string; title: string } | null; only?: "invitable"; exclude?: string; required?: boolean }) {
  const id = useId();
  const locale = useLocale();
  const t = useTranslations("JobPicker");
  const [chosen, setChosen] = useState(selected ?? null);
  const [text, setText] = useState(selected?.title ?? "");
  const [open, setOpen] = useState(false);
  // لا خيار معلّم قبل الكتابة أو الأسهم، فلا يبدّل Enter الاختيار الحالي
  const [active, setActive] = useState(-1);
  const [typed, setTyped] = useState(false);
  const [limit, setLimit] = useState(JOB_CHOICES);
  // النتيجة مع ما طُلبت له، فلا تُختار نتيجة كتابة سابقة
  const [found, setFound] = useState<{ q: string; rows: JobChoice[] | null; more: boolean } | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const q = typed ? text.trim() : "";
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/options/jobs?${new URLSearchParams({ q, locale, limit: String(limit), ...(only ? { only } : {}), ...(exclude ? { exclude } : {}) })}`, { signal: abort.signal });
        const result = res.ok ? ((await res.json()) as { rows: JobChoice[]; more: boolean }) : { rows: null, more: false };
        setFound({ q, ...result });
        // المزيد من النتائج يُضاف بعد ما عُلّم، والبحث الجديد يبدأ من أوله
        if (q && limit === JOB_CHOICES) setActive(0);
      } catch {
        if (!abort.signal.aborted) setFound({ q, rows: null, more: false });
      }
    }, q && limit === JOB_CHOICES ? 200 : 0);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [open, q, locale, only, exclude, limit]);

  const ready = open && found?.q === q;
  const rows = ready ? (found.rows ?? []) : [];
  useEffect(() => {
    // بلا إرجاع: المتصفحات الحديثة تعيد Promise، وReact يعدّ ما يُعاد دالة تنظيف
    void list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const restart = () => {
    setFound(null);
    setActive(-1);
    setLimit(JOB_CHOICES);
  };
  const show = () => {
    if (open) return;
    restart();
    setOpen(true);
  };
  const choose = (row: JobChoice) => {
    setChosen(row);
    setText(row.title);
    setTyped(false);
    setOpen(false);
  };
  const more = !!found?.more && ready;
  const settle = () => {
    setOpen(false);
    setTyped(false);
    if (text.trim()) setText(chosen?.title ?? "");
    else {
      setText("");
      setChosen(null);
    }
  };

  const status = !open ? "" : !ready ? t("loading") : !found.rows ? t("failed") : rows.length ? t("count", { count: rows.length }) : t("none");

  return (
    <div className="relative" data-job-picker>
      <input type="hidden" name={name} value={text.trim() ? (chosen?.id ?? "") : ""} />
      <input
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={rows[active] ? `${id}-${active}` : undefined}
        autoComplete="off"
        placeholder={placeholder}
        required={required}
        maxLength={150}
        className={inputClass}
        value={text}
        onFocus={(e) => e.target.select()}
        onClick={show}
        onChange={(e) => {
          restart();
          setTyped(true);
          setText(e.target.value);
          setOpen(true);
        }}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) show();
            else if (e.key === "ArrowUp") setActive(active > 0 ? active - 1 : rows.length - 1);
            else if (active < rows.length - 1) setActive(active + 1);
            else if (more) setLimit(limit + JOB_CHOICES);
            else setActive(rows.length ? 0 : -1);
          } else if (e.key === "Enter" && open && (rows[active] || (typed && text.trim()))) {
            // الإدخال هنا يختار، والإرسال بعده
            e.preventDefault();
            if (rows[active]) choose(rows[active]);
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            settle();
          }
        }}
      />
      {open ? (
        <ul
          ref={list}
          id={id}
          role="listbox"
          aria-label={label}
          // الضغط على القائمة أو شريط تمريرها لا يُخرج المؤشر من الحقل فيغلقها
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-slate-300 bg-white py-1 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {rows.map((row, i) => (
            <li
              key={row.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onClick={() => choose(row)}
              className="cursor-pointer px-3 py-2 hover:bg-slate-100 aria-selected:bg-slate-100 dark:hover:bg-slate-800 dark:aria-selected:bg-slate-800"
            >
              <span className="block" dir="auto">{row.title}</span>
              <span className="block text-xs text-slate-500">{row.hint}</span>
            </li>
          ))}
          {more ? (
            <li role="presentation" className="px-3 py-2">
              <button type="button" tabIndex={-1} onClick={() => setLimit(limit + JOB_CHOICES)} className="underline">{t("more")}</button>
            </li>
          ) : null}
          {rows.length ? null : <li role="presentation" aria-hidden className="px-3 py-2 text-slate-500">{status}</li>}
        </ul>
      ) : null}
      <p aria-live="polite" className="sr-only">{status}</p>
    </div>
  );
}
