import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { CustomRuleForm } from "@/components/settings/custom-rule-form";
import { secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { JOB_APPROVERS } from "@/lib/roles";
import { Link } from "@/i18n/navigation";

export default async function NewCustomRulePage() {
  const locale = await rootLocale();
  await requireRole(locale, JOB_APPROVERS);
  const [t, departments] = await Promise.all([getTranslations("Automation"), db.department.findMany({ orderBy: { nameEn: "asc" } })]);
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-3xl font-bold">{t("custom.new")}</h1>
        <Link href="/dashboard/settings/automation" className={secondaryButtonClass}>{t("custom.back")}</Link>
      </div>
      <Section title={t("custom.definition")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("custom.newHint")}</p>
        <CustomRuleForm locale={locale} departments={departments.map((d) => ({ id: d.id, name: locale === "ar" ? d.nameAr : d.nameEn }))} />
      </Section>
    </div>
  );
}
