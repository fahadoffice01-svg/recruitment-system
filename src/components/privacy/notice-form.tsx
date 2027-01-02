"use client";

import { startTransition, useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { publishNoticeAction } from "@/actions/privacy";
import { Field, FormError, buttonClass, inputClass } from "@/components/ui";

type Notice = { id: string; bodyAr: string; bodyEn: string; contact: string | null };

export function NoticeForm({ locale, notice }: { locale: string; notice: Notice }) {
  const t = useTranslations("Privacy");
  const [state, dispatch, pending] = useActionState(publishNoticeAction, undefined);
  // النسخة التي بُني عليها ما في الحقول. تتحدث الصفحة في الخلفية وتبقى الحقول، فلا نأخذ رقم نسخة لم تُعرض هنا
  const [opened] = useState(notice.id);
  return (
    <form
      action={dispatch}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        startTransition(() => dispatch(formData));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="version" value={state?.version ?? opened} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("published")}</p> : null}
      <p className="text-xs text-slate-500">{t("syntax")}</p>
      <div className="grid gap-4 md:grid-cols-2">
        {(["Ar", "En"] as const).map((lang) => (
          <label key={lang} className="block space-y-1.5" dir={lang === "Ar" ? "rtl" : "ltr"}>
            <span className="text-sm font-medium">{t(`body${lang}`)}</span>
            <textarea name={`body${lang}`} required minLength={200} maxLength={30_000} rows={24} defaultValue={notice[`body${lang}`]} className={inputClass} />
          </label>
        ))}
      </div>
      <Field label={t("contactLabel")} name="contact" type="email" required maxLength={200} dir="ltr" defaultValue={notice.contact ?? ""} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="acknowledge" defaultChecked className="mt-1" />
        <span>
          {t("requireAck")}
          <span className="block text-xs text-slate-500">{t("ackHint")}</span>
        </span>
      </label>
      <button type="submit" disabled={pending} className={buttonClass}>{t("publish")}</button>
    </form>
  );
}
