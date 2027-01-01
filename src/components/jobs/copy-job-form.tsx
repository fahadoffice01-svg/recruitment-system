"use client";

import { useTranslations } from "next-intl";
import { JobPicker } from "@/components/job-picker";
import { secondaryButtonClass } from "@/components/ui";

/** اختيار وظيفة سابقة يُملأ منها النموذج. لا يُحفظ شيء قبل حفظ النموذج. into: معرّف إعلان قائم يُملأ دون ما اعتُمد له */
export function CopyJobForm({ title, missing, into }: { title: string | null; missing: boolean; into?: string }) {
  const t = useTranslations("Jobs");
  return (
    <div data-copy-job className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      {title ? <p role="status" className="text-sm" dir="auto">{t(into ? "copiedInto" : "copied", { title })}</p> : null}
      {missing ? <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">{t("copyMissing")}</p> : null}
      <form
        className="flex flex-wrap items-center gap-3"
        onSubmit={(e) => {
          // التعبئة تعيد تحميل النموذج. الصفحات السابقة تبقى مخفية، فلا يُسأل عن تعديلاتها
          const edited = [...document.querySelectorAll<HTMLElement>("form[data-edited]")].some((form) => form.offsetParent);
          if (edited && !confirm(t("copyDiscard"))) e.preventDefault();
        }}
      >
        <span className="text-sm font-medium">{t(into ? "copyInto" : "copyFrom")}</span>
        <div className="min-w-56 flex-1"><JobPicker name="from" label={t(into ? "copyInto" : "copyFrom")} placeholder={t("copyPlaceholder")} exclude={into} required /></div>
        <button type="submit" className={secondaryButtonClass}>{t("copyFill")}</button>
      </form>
    </div>
  );
}
