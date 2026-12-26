import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { CustomRuleControls, CustomRuleForm } from "@/components/settings/custom-rule-form";
import { secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { findCustomMatches } from "@/lib/custom-automation";
import { parseConditions } from "@/lib/custom-rules";
import { db } from "@/lib/db";
import { departmentOptions } from "@/lib/job-admin";
import { settingsPage } from "@/lib/scope-guard";
import { can } from "@/lib/roles";
import { Link } from "@/i18n/navigation";

const SHOWN = 20;

/** قاعدة للشركة: تعديلها، وتجربتها على الطلبات الحالية دون تنفيذ، ثم تفعيلها */
export default async function CustomRulePage({ params, searchParams }: PageProps<"/[locale]/dashboard/settings/automation/custom/[id]">) {
  const locale = await rootLocale();
  const { user } = await settingsPage(locale, ["settings.manage"], searchParams);
  const { id } = await params;
  const [t, format, rule] = await Promise.all([
    getTranslations("Automation"),
    getFormatter(),
    db.customRule.findFirst({ where: { id, archivedAt: null, ...(user.companyId ? { companyId: user.companyId } : {}) }, include: { company: { select: { nameAr: true, nameEn: true } } } }),
  ]);
  if (!rule) notFound();
  const ar = locale === "ar";
  // التجربة تشمل الحاليين كلهم، وتستثني من نُفذت لهم القاعدة أو أُوقف اقتراحها
  const matches = await findCustomMatches({ ...rule, since: null }, new Date());
  const settled = new Set(
    (await db.automationRun.findMany({ where: { customRuleId: rule.id, status: { in: ["DONE", "DISMISSED"] } }, select: { dedupeKey: true } })).map((r) => r.dedupeKey),
  );
  const fresh = matches.filter((m) => !settled.has(m.dedupeKey));
  const apps = new Map(
    (
      await db.application.findMany({
        where: { id: { in: fresh.slice(0, SHOWN).map((m) => m.applicationId) } },
        select: { id: true, submittedAt: true, stage: { select: { nameAr: true, nameEn: true } }, job: { select: { titleAr: true, titleEn: true, stages: { select: { id: true, nameAr: true, nameEn: true } } } }, profile: { select: { user: { select: { name: true, email: true } } } } },
      })
    ).map((a) => [a.id, a]),
  );
  const conditions = parseConditions(rule.conditions);
  const departments = await departmentOptions({ companyId: rule.companyId }, locale, { withCompany: true, selected: [conditions?.departmentId] });

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold" dir="auto">{ar ? rule.nameAr : rule.nameEn}</h1>
          {rule.company ? <p className="text-sm text-slate-600 dark:text-slate-400">{ar ? rule.company.nameAr : rule.company.nameEn}</p> : null}
          <p data-rule-state={rule.active ? "active" : "stopped"} className="text-sm text-slate-600 dark:text-slate-400">
            {rule.active ? `${t(`custom.modes.${rule.mode}`)} · ${rule.since ? t("custom.since", { date: format.dateTime(rule.since, { dateStyle: "medium", timeStyle: "short" }) }) : t("custom.sinceAll")}` : t("custom.stopped")}
          </p>
        </div>
        <Link href={`/dashboard/settings/automation${rule.companyId ? `?company=${rule.companyId}` : ""}`} className={secondaryButtonClass}>{t("custom.back")}</Link>
      </div>

      <Section title={t("custom.trial")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("custom.trialHint")}</p>
        <p data-trial-count={fresh.length} className="font-medium">{t("custom.trialCount", { count: fresh.length })}</p>
        {fresh.length ? (
          <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
            {fresh.slice(0, SHOWN).map((m) => {
              const a = apps.get(m.applicationId);
              const next = rule.action === "MOVE_NEXT" ? a?.job.stages.find((s) => s.id === m.next?.id) : undefined;
              return a ? (
                <li key={m.dedupeKey} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <span>
                    {/* اسم المرشح لمن يعمل على المرشحين */}
                    {can(user, "candidates.manage") ? <><Link href={`/dashboard/applications/${a.id}`} className="font-medium hover:underline" dir="auto">{a.profile.user.name ?? a.profile.user.email}</Link>{" · "}</> : null}
                    {ar ? a.job.titleAr : a.job.titleEn}
                  </span>
                  <span className="text-xs text-slate-500">
                    {a.stage ? (ar ? a.stage.nameAr : a.stage.nameEn) : ""}
                    {next ? ` ${t("custom.movesTo", { stage: ar ? next.nameAr : next.nameEn })}` : ""}
                  </span>
                </li>
              ) : null;
            })}
          </ul>
        ) : null}
        {fresh.length > SHOWN ? <p className="text-sm text-slate-500">{t("custom.trialMore", { count: fresh.length - SHOWN })}</p> : null}
        <CustomRuleControls key={rule.updatedAt.toISOString()} locale={locale} companyId={rule.companyId} id={rule.id} version={rule.updatedAt.toISOString()} active={rule.active} current={fresh.length} />
      </Section>

      <Section title={t("custom.definition")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("custom.editHint")}</p>
        <CustomRuleForm
          locale={locale}
          companyId={rule.companyId}
          departments={departments}
          rule={{ id: rule.id, version: rule.updatedAt.toISOString(), nameAr: rule.nameAr, nameEn: rule.nameEn, event: rule.event, waitDays: rule.waitDays, conditions: conditions ?? {}, action: rule.action, tag: rule.tag, mode: rule.mode === "AUTO" ? "AUTO" : "SUGGEST" }}
        />
      </Section>
    </div>
  );
}
