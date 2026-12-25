import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { CustomRuleForm } from "@/components/settings/custom-rule-form";
import { secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { departmentOptions } from "@/lib/job-admin";
import { settingsPage } from "@/lib/scope-guard";
import { JOB_APPROVERS } from "@/lib/roles";
import { Link } from "@/i18n/navigation";

export default async function NewCustomRulePage({ searchParams }: PageProps<"/[locale]/dashboard/settings/automation/custom/new">) {
  const locale = await rootLocale();
  const { companyId, companies } = await settingsPage(locale, JOB_APPROVERS, searchParams);
  const company = companies.find((c) => c.id === companyId);
  const [t, departments] = await Promise.all([getTranslations("Automation"), departmentOptions({ companyId }, locale, { withCompany: true })]);
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-3xl font-bold">{t("custom.new")}{company ? `: ${company.name}` : ""}</h1>
        <Link href={`/dashboard/settings/automation${companyId ? `?company=${companyId}` : ""}`} className={secondaryButtonClass}>{t("custom.back")}</Link>
      </div>
      <Section title={t("custom.definition")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("custom.newHint")}</p>
        <CustomRuleForm locale={locale} companyId={companyId} departments={departments} />
      </Section>
    </div>
  );
}
