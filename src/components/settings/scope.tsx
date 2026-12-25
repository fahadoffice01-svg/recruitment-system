import { getTranslations } from "next-intl/server";
import { CompanyTabs } from "@/components/company-tabs";
import { secondaryButtonClass } from "@/components/ui";

type Company = { id: string; name: string };

/** نطاق صفحة الإعدادات: تبويب للمجموعة ولكل شركة، وتوضيح أن ما لم تعدّله الشركة موروث */
export async function SettingsScope({ path, tabs, companies, companyId }: { path: string; tabs: boolean; companies: Company[]; companyId: string | null }) {
  const t = await getTranslations("SettingsScope");
  return (
    <div className="space-y-2">
      {tabs ? <CompanyTabs label={t("label")} all={t("group")} companies={companies} current={companyId} href={(c) => (c ? `${path}?company=${c}` : path)} /> : null}
      {companyId ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("companyHint", { name: companies.find((c) => c.id === companyId)?.name ?? "" })}</p> : null}
    </div>
  );
}

/** هل القيمة خاصة بالشركة أم موروثة. لا يظهر في إعدادات المجموعة */
export async function ScopeBadge({ companyId, own }: { companyId: string | null; own: boolean }) {
  const t = await getTranslations("SettingsScope");
  if (!companyId) return null;
  return (
    <span data-scope={own ? "own" : "inherited"} className={`inline-block rounded-full px-2.5 py-0.5 text-xs ${own ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"}`}>
      {t(own ? "own" : "inherited")}
    </span>
  );
}

/** حذف ما يخص الشركة، فترجع إلى إعداد المجموعة */
export async function InheritButton({ locale, companyId, action, fields }: { locale: string; companyId: string; action: (formData: FormData) => Promise<unknown>; fields: Record<string, string> }) {
  const t = await getTranslations("SettingsScope");
  return (
    <form action={action as (formData: FormData) => Promise<void>}>
      {Object.entries({ ...fields, locale, companyId }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <button type="submit" className={secondaryButtonClass}>{t("inherit")}</button>
    </form>
  );
}
