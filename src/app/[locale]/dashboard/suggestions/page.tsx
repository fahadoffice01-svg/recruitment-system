import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { SuggestionsForm } from "@/components/pipeline/suggestions-form";
import { Section } from "@/components/ui-extra";
import { rulesReaching } from "@/lib/company-settings";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { jobScope } from "@/lib/scope";
import { JOB_EDITORS } from "@/lib/roles";
import { Link } from "@/i18n/navigation";

const PER_RULE = 50;

/** اقتراحات قواعد الشركة مجمّعة حسب القاعدة، ليقررها فريق التوظيف دفعة واحدة */
export default async function SuggestionsPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, JOB_EDITORS);
  await connection();
  const pending = { status: "SUGGESTED" as const, job: jobScope(user) };
  const [t, active] = await Promise.all([
    getTranslations("Automation"),
    db.customRule.findMany({
      where: { active: true },
      orderBy: { createdAt: "asc" },
      include: {
        _count: { select: { runs: { where: pending } } },
        runs: {
          where: pending,
          orderBy: { createdAt: "asc" },
          take: PER_RULE,
          select: { id: true, applicationId: true, job: { select: { titleAr: true, titleEn: true } }, application: { select: { stage: { select: { nameAr: true, nameEn: true } }, profile: { select: { user: { select: { name: true, email: true } } } } } } },
        },
      },
    }),
  ]);
  const rules = await rulesReaching(user.companyId, active);
  const ar = locale === "ar";
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("custom.suggestions")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("custom.suggestionsIntro")}</p>
      </div>
      {rules.every((r) => !r.runs.length) ? <p className="text-sm text-slate-500">{t("custom.suggestionsEmpty")}</p> : null}
      {/* القاعدة تبقى بعد قرارها حتى تظهر نتيجة التنفيذ */}
      {rules.map((r) => (
        <div key={r.id} data-rule-suggestions={r.runs.length} className={r.runs.length ? "" : "hidden has-[[role=status]]:block"}>
          <Section title={ar ? r.nameAr : r.nameEn}>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t(`custom.actions.${r.action}`, { tag: r.tag ?? "" })} · {t("custom.pendingCount", { count: r._count.runs })}
              {r._count.runs > PER_RULE ? ` · ${t("custom.firstShown", { count: PER_RULE })}` : ""}
            </p>
            <SuggestionsForm locale={locale} empty={!r.runs.length}>
              <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">
                {r.runs.map((run) => {
                  const u = run.application?.profile.user;
                  const name = u?.name ?? u?.email ?? "";
                  const stage = run.application?.stage;
                  return (
                    <li key={run.id} className="flex items-center gap-3 py-2">
                      <input type="checkbox" name="runIds" value={run.id} defaultChecked aria-label={name} />
                      <span>
                        <Link href={`/dashboard/applications/${run.applicationId}`} className="font-medium hover:underline" dir="auto">{name}</Link>
                        {" · "}
                        {ar ? run.job.titleAr : run.job.titleEn}
                        {stage ? ` · ${ar ? stage.nameAr : stage.nameEn}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </SuggestionsForm>
          </Section>
        </div>
      ))}
    </div>
  );
}
