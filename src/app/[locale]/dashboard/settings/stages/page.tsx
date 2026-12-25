import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { deleteStageTemplateAction, setDefaultStageTemplateAction } from "@/actions/settings";
import { db } from "@/lib/db";
import { requireGroup } from "@/lib/scope-guard";
import { parseRequirements } from "@/lib/requirement-rules";
import { JOB_APPROVERS } from "@/lib/roles";
import { Section } from "@/components/ui-extra";
import { ConfirmButton } from "@/components/confirm-button";
import { StageTemplateForm } from "@/components/settings/stage-template-form";

/** قوالب مراحل التوظيف: مسار لكل نوع وظيفة */
export default async function StageTemplatesPage() {
  const locale = await rootLocale();
  await requireGroup(locale, JOB_APPROVERS);
  const [t, templates] = await Promise.all([
    getTranslations("Settings"),
    db.stageTemplate.findMany({ orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], include: { stages: { orderBy: { order: "asc" } } } }),
  ]);
  const ar = locale === "ar";

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("stagesTitle")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("stagesIntro")}</p>
      </div>
      {templates.map((tpl) => (
        <details key={tpl.id} data-template={tpl.id} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
          <summary className="cursor-pointer space-y-2">
            <span className="font-semibold">{ar ? tpl.nameAr : tpl.nameEn}</span>
            {tpl.isDefault ? (
              <span className="ms-2 rounded-full bg-green-100 px-2.5 py-0.5 text-xs text-green-800 dark:bg-green-950 dark:text-green-300">{t("defaultTemplate")}</span>
            ) : null}
            <span className="block text-sm text-slate-600 dark:text-slate-400">{tpl.stages.map((s) => (ar ? s.nameAr : s.nameEn)).join(" · ")}</span>
          </summary>
          <div className="mt-4 space-y-4">
            <StageTemplateForm
              locale={locale}
              template={{ id: tpl.id, version: tpl.updatedAt.toISOString(), nameAr: tpl.nameAr, nameEn: tpl.nameEn }}
              initialStages={tpl.stages.map((s) => ({ nameAr: s.nameAr, nameEn: s.nameEn, kind: s.kind, requirements: parseRequirements(s.requirements) }))}
            />
            {tpl.isDefault ? null : (
              <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                {([
                  [setDefaultStageTemplateAction, "makeDefault", undefined],
                  [deleteStageTemplateAction, "deleteTemplate", t("deleteConfirm", { name: ar ? tpl.nameAr : tpl.nameEn })],
                ] as const).map(([action, label, confirm]) => (
                  <form key={label} action={action}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="templateId" value={tpl.id} />
                    <ConfirmButton message={confirm}>{t(label)}</ConfirmButton>
                  </form>
                ))}
              </div>
            )}
          </div>
        </details>
      ))}
      <Section title={t("newTemplate")}>
        <StageTemplateForm
          locale={locale}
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
