"use client";

import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { createDepartmentAction } from "@/actions/jobs";
import { Field, buttonClass } from "@/components/ui";
import { Select } from "@/components/ui-extra";

export function DepartmentForm({ companies }: { companies: { id: string; name: string }[] }) {
  const t = useTranslations("Departments");
  const locale = useLocale();
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(createDepartmentAction, undefined);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);

  return (
    <form ref={ref} action={action} className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
      <input type="hidden" name="locale" value={locale} />
      <div className="min-w-48 flex-1"><Field label={t("nameAr")} name="nameAr" required minLength={2} dir="rtl" /></div>
      <div className="min-w-48 flex-1"><Field label={t("nameEn")} name="nameEn" required minLength={2} dir="ltr" /></div>
      {companies.length > 1 ? (
        <div className="min-w-48 flex-1">
          <Select label={t("company")} name="companyId">
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>
      ) : null}
      <button type="submit" disabled={pending} className={buttonClass}>{t("add")}</button>
      {state?.ok ? <p role="status" className="w-full text-sm text-green-700">{t("added")}</p> : null}
    </form>
  );
}
