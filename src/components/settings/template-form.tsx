"use client";

import { startTransition, useActionState } from "react";
import { useTranslations } from "next-intl";
import { saveEmailTemplateAction } from "@/actions/settings";
import { FormError, buttonClass, inputClass } from "@/components/ui";

export type TemplateValues = { subjectAr: string; subjectEn: string; bodyAr: string; bodyEn: string };

export function TemplateForm({ locale, companyId, event, values }: { locale: string; companyId: string | null; event: string; values: TemplateValues }) {
  const t = useTranslations("Settings");
  const [state, dispatch, pending] = useActionState(saveEmailTemplateAction, undefined);
  return (
    <form
      action={dispatch}
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        startTransition(() => dispatch(formData));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="event" value={event} />
      <input type="hidden" name="companyId" value={companyId ?? ""} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
      {/* تبدأ الحقول من جديد إن تغيّر المحفوظ، كالرجوع إلى قالب المجموعة، وتبقى رسالة النجاح */}
      <div key={JSON.stringify(values)} className="grid gap-4 md:grid-cols-2">
        {(["Ar", "En"] as const).map((lang) => (
          <div key={lang} className="space-y-2" dir={lang === "Ar" ? "rtl" : "ltr"}>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t(`subject${lang}`)}</span>
              <input name={`subject${lang}`} required minLength={3} maxLength={200} defaultValue={values[`subject${lang}`]} className={inputClass} />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t(`body${lang}`)}</span>
              <textarea name={`body${lang}`} required minLength={10} maxLength={5000} rows={7} defaultValue={values[`body${lang}`]} className={inputClass} />
            </label>
          </div>
        ))}
      </div>
      <button type="submit" disabled={pending} className={buttonClass}>{t("save")}</button>
    </form>
  );
}
