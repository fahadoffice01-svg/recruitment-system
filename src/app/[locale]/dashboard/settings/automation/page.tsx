import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { inheritRuleAction, setAutomationPausedAction } from "@/actions/automation";
import { findMatches, isAutomationPaused } from "@/lib/automation";
import { AUTOMATION_RULES, RULE_KEYS } from "@/lib/automation-rules";
import { ruleFor } from "@/lib/company-settings";
import { db } from "@/lib/db";
import { companyJobs } from "@/lib/scope";
import { settingsPage } from "@/lib/scope-guard";
import { JOB_VIEWERS, JOB_WORKERS, allows, can } from "@/lib/roles";
import { InheritButton, ScopeBadge, SettingsScope } from "@/components/settings/scope";
import { CustomRules } from "@/components/settings/custom-rules";
import { Link } from "@/i18n/navigation";
import { buttonClass, secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { RuleForm, RunNowForm } from "@/components/settings/automation-forms";

/** الأتمتة للمجموعة أو لشركة: القواعد وأوضاعها، والإيقاف العام، وسجل ما نُفّذ */
export default async function AutomationPage({ searchParams }: PageProps<"/[locale]/dashboard/settings/automation">) {
  const locale = await rootLocale();
  const { user, companyId, companies, tabs } = await settingsPage(locale, ["settings.manage"], searchParams);
  const jobs = companyJobs({ companyId });
  await connection();
  const [t, format, paused, rules, runs] = await Promise.all([
    getTranslations("Automation"),
    getFormatter(),
    isAutomationPaused(),
    Promise.all(RULE_KEYS.map(async (key) => ({ key, ...(await ruleFor(key, companyId)) }))),
    db.automationRun.findMany({
      where: { job: jobs },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { customRule: { select: { nameAr: true, nameEn: true } }, application: { select: { profile: { select: { user: { select: { name: true, email: true } } } } } }, job: { select: { titleAr: true, titleEn: true, status: true } }, decidedBy: { select: { name: true, email: true } } },
    }),
  ]);
  const matching = await Promise.all(rules.map(async ({ key, params }) => (await findMatches(key, params, undefined, companyId ? jobs : { company: { automationRules: { none: { key } } } })).length));

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
        <SettingsScope path="/dashboard/settings/automation" tabs={tabs} companies={companies} companyId={companyId} />
      </div>

      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-5 ${paused ? "border-amber-400 bg-amber-50 dark:border-amber-800 dark:bg-amber-950" : "border-slate-200 dark:border-slate-800"}`}>
        <p className="font-medium">{t(paused ? "pausedNow" : "runningNow")}</p>
        {companyId ? null : <div className="flex flex-wrap items-center gap-3">
          {paused ? null : <RunNowForm locale={locale} />}
          <form action={setAutomationPausedAction}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="paused" value={paused ? "false" : "true"} />
            <button type="submit" className={paused ? buttonClass : secondaryButtonClass}>{t(paused ? "resume" : "pause")}</button>
          </form>
        </div>}
      </div>

      {rules.map(({ key, mode, params, own }, i) => (
        <Section key={key} title={t(`rules.${key}.title`)}>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t(`rules.${key}.description`)} {t("matchingNow", { count: matching[i] })} <ScopeBadge companyId={companyId} own={own} />
          </p>
          <RuleForm
            key={companyId}
            locale={locale}
            companyId={companyId}
            ruleKey={key}
            modes={[...AUTOMATION_RULES[key].modes]}
            mode={mode}
            params={Object.entries(AUTOMATION_RULES[key].params).map(([name, p]) => ({ name, value: params[name], min: p.min, max: p.max }))}
          />
          {companyId && own ? <InheritButton locale={locale} companyId={companyId} action={inheritRuleAction} fields={{ key }} /> : null}
        </Section>
      ))}

      <CustomRules locale={locale} companyId={companyId} />

      <Section title={t("log")}>
        {runs.length === 0 ? (
          <p className="text-sm text-slate-500">{t("logEmpty")}</p>
        ) : (
          <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
            {runs.map((run) => (
              <li key={run.id} data-run={run.ruleKey} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span>
                  {allows(user, run.job.status === "REQUESTED" ? JOB_WORKERS : JOB_VIEWERS) ? <Link href={`/dashboard/${run.job.status === "REQUESTED" ? "requisitions" : "jobs"}/${run.jobId}`} className="font-medium hover:underline">{locale === "ar" ? run.job.titleAr : run.job.titleEn}</Link> : <span className="font-medium">{locale === "ar" ? run.job.titleAr : run.job.titleEn}</span>}
                  {run.application && can(user, "candidates.view") ? (
                    <>
                      {" · "}
                      <Link href={`/dashboard/applications/${run.applicationId}`} className="hover:underline">{run.application.profile.user.name ?? run.application.profile.user.email}</Link>
                    </>
                  ) : null}
                  {" · "}
                  {run.customRule ? (locale === "ar" ? run.customRule.nameAr : run.customRule.nameEn) : t(`rules.${run.ruleKey}.title`)}
                </span>
                <span className="text-xs text-slate-500">
                  {t(`status.${run.status}`)}
                  {run.decidedBy ? ` · ${run.decidedBy.name ?? run.decidedBy.email}` : ""}
                  {" · "}
                  {format.dateTime(run.finishedAt ?? run.runAt, { dateStyle: "medium", timeStyle: "short" })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
