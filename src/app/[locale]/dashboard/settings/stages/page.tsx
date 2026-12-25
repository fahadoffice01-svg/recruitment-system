import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { deleteStageTemplateAction, setDefaultStageTemplateAction } from "@/actions/settings";
import { db } from "@/lib/db";
import { settingsPage } from "@/lib/scope-guard";
import { parseRequirements } from "@/lib/requirement-rules";
import { JOB_APPROVERS } from "@/lib/roles";
import { Section } from "@/components/ui-extra";
import { ConfirmButton } from "@/components/confirm-button";
import { InheritButton, ScopeBadge, SettingsScope } from "@/components/settings/scope";
import { StageTemplateForm } from "@/components/settings/stage-template-form";

/** قوالب مراحل التوظيف: مسار لكل نوع وظيفة. الشركة تستخدم قوالب المجموعة وتضيف قوالبها */
export default async function StageTemplatesPage({ searchParams }: PageProps<"/[locale]/dashboard/settings/stages">) {
  const locale = await rootLocale();
  const { companyId, companies, tabs } = await settingsPage(locale, JOB_APPROVERS, searchParams);
  const [t, company, templates] = await Promise.all([
    getTranslations("Settings"),
    companyId ? db.company.findUnique({ where: { id: companyId }, select: { stageTemplateId: true } }) : null,
    db.stageTemplate.findMany({ where: { OR: [{ companyId: null }, { companyId: companyId ?? "" }] }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], include: { stages: { orderBy: { order: "asc" } }, defaultFor: { where: companyId ? { id: companyId } : {}, select: { nameAr: true, nameEn: true } } } }),
  ]);
  const ar = locale === "ar";
  // اختيار الشركة يسبق افتراضي المجموعة
  const defaultId = company?.stageTemplateId ?? templates.find((x) => x.isDefault)?.id;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("stagesTitle")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("stagesIntro")}</p>
        <SettingsScope path="/dashboard/settings/stages" tabs={tabs} companies={companies} companyId={companyId} />
      </div>
      {companyId && company?.stageTemplateId ? <InheritButton locale={locale} companyId={companyId} action={setDefaultStageTemplateAction} fields={{ templateId: "" }} /> : null}
      {templates.map((tpl) => {
        // قالب المجموعة تراه الشركة وتختاره، وتعديله من صفحة المجموعة
        const editable = tpl.companyId === companyId;
        const actions = [
          ...(tpl.id === defaultId ? [] : [[setDefaultStageTemplateAction, "makeDefault", undefined] as const]),
          ...(editable && !tpl.isDefault && !tpl.defaultFor.length ? [[deleteStageTemplateAction, "deleteTemplate", t("deleteConfirm", { name: ar ? tpl.nameAr : tpl.nameEn })] as const] : []),
        ];
        return (
        <details key={`${companyId}-${tpl.id}`} data-template={tpl.id} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
          <summary className="cursor-pointer space-y-2">
            <span className="font-semibold">{ar ? tpl.nameAr : tpl.nameEn}</span>
            {tpl.id === defaultId ? (
              <span className="ms-2 rounded-full bg-green-100 px-2.5 py-0.5 text-xs text-green-800 dark:bg-green-950 dark:text-green-300">{t("defaultTemplate")}</span>
            ) : null}{" "}
            <ScopeBadge companyId={companyId} own={editable} />
            <span className="block text-sm text-slate-600 dark:text-slate-400">{tpl.stages.map((s) => (ar ? s.nameAr : s.nameEn)).join(" · ")}</span>
          </summary>
          <div className="mt-4 space-y-4">
            {editable ? <StageTemplateForm
              locale={locale}
              companyId={companyId}
              template={{ id: tpl.id, version: tpl.updatedAt.toISOString(), nameAr: tpl.nameAr, nameEn: tpl.nameEn }}
              initialStages={tpl.stages.map((s) => ({ nameAr: s.nameAr, nameEn: s.nameEn, kind: s.kind, requirements: parseRequirements(s.requirements) }))}
            /> : <p className="text-sm text-slate-600 dark:text-slate-400">{t("groupTemplate")}</p>}
            {editable && tpl.defaultFor.length ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("defaultFor", { names: tpl.defaultFor.map((c) => (ar ? c.nameAr : c.nameEn)).join(ar ? "، " : ", ") })}</p> : null}
            {actions.length === 0 ? null : (
              <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                {actions.map(([action, label, confirm]) => (
                  <form key={label} action={action}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="companyId" value={companyId ?? ""} />
                    <input type="hidden" name="templateId" value={tpl.id} />
                    <ConfirmButton message={confirm}>{t(label)}</ConfirmButton>
                  </form>
                ))}
              </div>
            )}
          </div>
        </details>
        );
      })}
      <Section title={t("newTemplate")}>
        <StageTemplateForm
          key={companyId}
          locale={locale}
          companyId={companyId}
          initialStages={[
            { nameAr: "جديد", nameEn: "New", kind: "SCREENING", requirements: [] },
            { nameAr: "مقابلة", nameEn: "Interview", kind: "INTERVIEW", requirements: [] },
            { nameAr: "عرض وظيفي", nameEn: "Offer", kind: "OFFER", requirements: [] },
            { nameAr: "تعيين", nameEn: "Hired", kind: "HIRED", requirements: [] },
          ]}
        />
      </Section>
    </div>
  );
}
