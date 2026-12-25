"use client";

import { useActionState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveDepartmentAction } from "@/actions/jobs";
import { Field, buttonClass } from "@/components/ui";
import { Select } from "@/components/ui-extra";

export function DepartmentForm({ companies }: { companies: { id: string; name: string }[] }) {
  const t = useTranslations("Departments");
  const locale = useLocale();
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(saveDepartmentAction, undefined);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);

  return (
    <form ref={ref} action={action} className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
      <input type="hidden" name="locale" value={locale} />
      <Fields />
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

type Department = { id: string; version: string; nameAr: string; nameEn: string; sector: string | null };

export function EditDepartmentForm({ department }: { department: Department }) {
  const t = useTranslations("Departments");
  const locale = useLocale();
  const [state, action, pending] = useActionState(saveDepartmentAction, undefined);
  return (
    <form action={action} className="mt-3 flex flex-wrap items-end gap-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="departmentId" value={department.id} />
      <input type="hidden" name="version" value={department.version} />
      <Fields key={JSON.stringify(department)} department={department} />
      <button type="submit" disabled={pending} className={buttonClass}>{t("save")}</button>
      {state?.ok ? <p role="status" className="w-full text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
      {state?.error ? <p role="alert" className="w-full text-sm text-red-700 dark:text-red-400">{t("notSaved")}</p> : null}
    </form>
  );
}

function Fields({ department }: { department?: Department }) {
  const t = useTranslations("Departments");
  return (
    <>
      <div className="min-w-48 flex-1"><Field label={t("nameAr")} name="nameAr" defaultValue={department?.nameAr} required minLength={2} maxLength={100} dir="rtl" /></div>
      <div className="min-w-48 flex-1"><Field label={t("nameEn")} name="nameEn" defaultValue={department?.nameEn} required minLength={2} maxLength={100} dir="ltr" /></div>
      {/* القطاعات المستخدمة تظهر اقتراحًا، حتى لا يُكتب القطاع نفسه بصيغتين */}
      <div className="min-w-48 flex-1"><Field label={t("sector")} name="sector" defaultValue={department?.sector ?? ""} maxLength={100} dir="auto" list="sectors" /></div>
    </>
  );
}
