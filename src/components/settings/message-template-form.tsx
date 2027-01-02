"use client";

import { startTransition, useActionState } from "react";
import { useTranslations } from "next-intl";
import { saveMessageTemplateAction, type SettingsState } from "@/actions/settings";
import { FormError, buttonClass, inputClass } from "@/components/ui";
import { MESSAGE_MAX } from "@/lib/message-rules";

type Values = { id: string; version: string; nameAr: string; nameEn: string; bodyAr: string; bodyEn: string };

/** قالب جديد، أو تعديل قائم عند تمرير template */
export function MessageTemplateForm({ locale, companyId, template }: { locale: string; companyId: string | null; template?: Values }) {
  const t = useTranslations("Settings");
  const [state, dispatch, pending] = useActionState(async (prev: (SettingsState & { saves: number }) | undefined, formData: FormData) => {
    const result = await saveMessageTemplateAction(undefined, formData);
    return { ...result, saves: (prev?.saves ?? 0) + (result?.ok ? 1 : 0) };
  }, undefined);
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
      <input type="hidden" name="companyId" value={companyId ?? ""} />
      {template ? (
        <>
          <input type="hidden" name="templateId" value={template.id} />
          <input type="hidden" name="version" value={template.version} />
        </>
      ) : null}
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
      {/* تبدأ الحقول من جديد بعد الحفظ، أو إن تغيّر القالب مع رقم نسخته، فلا يُحفظ نص قديم فوق تعديل زميل */}
      <div key={template?.version ?? state?.saves ?? 0} className="grid gap-4 md:grid-cols-2">
        {(["Ar", "En"] as const).map((lang) => (
          <div key={lang} className="space-y-2" dir={lang === "Ar" ? "rtl" : "ltr"}>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t(`messageName${lang}`)}</span>
              <input name={`name${lang}`} required minLength={2} maxLength={100} defaultValue={template?.[`name${lang}`]} className={inputClass} />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t(`body${lang}`)}</span>
              <textarea name={`body${lang}`} required minLength={10} maxLength={MESSAGE_MAX} rows={7} defaultValue={template?.[`body${lang}`]} className={inputClass} />
            </label>
          </div>
        ))}
      </div>
      <button type="submit" disabled={pending} className={buttonClass}>{t("save")}</button>
    </form>
  );
}
