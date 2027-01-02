"use client";

import { startTransition, useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { saveStageTemplateAction, type SettingsState } from "@/actions/settings";
import { Field, FormError, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { MAX_REQUIREMENTS, type RequirementInput } from "@/lib/requirement-rules";
import type { StageKind } from "@/generated/prisma/enums";
import { useReady } from "@/components/use-ready";

type StageDraft = { nameAr: string; nameEn: string; kind: StageKind; requirements: RequirementInput[] };
const MAX_STAGES = 12;

type Props = {
  locale: string;
  companyId: string | null;
  template?: { id: string; version: string; nameAr: string; nameEn: string };
  initialStages: StageDraft[];
};

/** نموذج قالب: المرحلة الأولى والعرض والتعيين ثابتة المكان، وما بينها يُضاف ويُرتَّب بحرية */
export function StageTemplateForm({ locale, companyId, ...props }: Props) {
  const t = useTranslations("Settings");
  const ready = useReady();
  const [state, dispatch, pending] = useActionState(async (prev: (SettingsState & { saves: number }) | undefined, formData: FormData) => {
    const result = await saveStageTemplateAction(undefined, formData);
    return { ...result, saves: (prev?.saves ?? 0) + (result?.ok ? 1 : 0) };
  }, undefined);
  return (
    <form
      action={dispatch}
      onSubmit={(e) => {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        startTransition(() => dispatch(formData));
      }}
    >
      <fieldset disabled={!ready} className="min-w-0 space-y-4">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="companyId" value={companyId ?? ""} />
        <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
        {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
        {/* تبدأ الحقول من جديد بعد الحفظ فقط، وتبقى رسالة النجاح ظاهرة */}
        <Fields key={props.template?.version ?? state?.saves ?? 0} pending={pending} {...props} />
      </fieldset>
    </form>
  );
}

function Fields({ template, initialStages, pending }: Pick<Props, "template" | "initialStages"> & { pending: boolean }) {
  const t = useTranslations("Settings");
  const ready = useReady();
  // المفتاح ثابت لكل صف حتى يبقى التركيز معه عند الترتيب
  const [stages, setStages] = useState(() => initialStages.map((s, key) => ({ ...s, key })));
  const lastMiddle = stages.length - 3;

  const update = (i: number, patch: Partial<StageDraft>) => setStages((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const swap = (i: number, j: number) =>
    setStages((list) => list.map((s, k) => (k === i ? list[j] : k === j ? list[i] : s)));
  const add = () =>
    setStages((list) => [
      ...list.slice(0, -2),
      { nameAr: "", nameEn: "", kind: "INTERVIEW", requirements: [], key: Math.max(...list.map((s) => s.key)) + 1 },
      ...list.slice(-2),
    ]);

  return (
    <>
      {template ? (
        <>
          <input type="hidden" name="templateId" value={template.id} />
          <input type="hidden" name="version" value={template.version} />
        </>
      ) : null}
      <input type="hidden" name="stages" value={JSON.stringify(stages.map(({ nameAr, nameEn, kind, requirements }) => ({ nameAr, nameEn, kind, requirements })))} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("templateNameAr")} name="nameAr" defaultValue={template?.nameAr} required minLength={2} maxLength={100} dir="rtl" />
        <Field label={t("templateNameEn")} name="nameEn" defaultValue={template?.nameEn} required minLength={2} maxLength={100} dir="ltr" />
      </div>
      <ol className="space-y-3">
        {stages.map((s, i) => {
          const middle = i > 0 && i <= lastMiddle;
          const name = s.nameAr || s.nameEn || String(i + 1);
          return (
            <li key={s.key} data-stage-row className="flex flex-wrap items-center gap-2">
              <span className="w-6 text-sm text-slate-500">{i + 1}</span>
              <input className={`${inputClass} min-w-40 flex-1`} dir="rtl" aria-label={t("stageAr")} placeholder={t("stageAr")} value={s.nameAr} required minLength={2} maxLength={60} onChange={(e) => update(i, { nameAr: e.target.value })} />
              <input className={`${inputClass} min-w-40 flex-1`} dir="ltr" aria-label={t("stageEn")} placeholder={t("stageEn")} value={s.nameEn} required minLength={2} maxLength={60} onChange={(e) => update(i, { nameEn: e.target.value })} />
              {middle ? (
                <>
                  <span className="w-32">
                    <select className={inputClass} aria-label={t("stageKind")} value={s.kind} onChange={(e) => update(i, { kind: e.target.value as StageKind })}>
                      <option value="SCREENING">{t("kinds.SCREENING")}</option>
                      <option value="INTERVIEW">{t("kinds.INTERVIEW")}</option>
                    </select>
                  </span>
                  <button type="button" className={secondaryButtonClass} disabled={i === 1} aria-label={t("moveUp", { name })} onClick={() => swap(i, i - 1)}>↑</button>
                  <button type="button" className={secondaryButtonClass} disabled={i === lastMiddle} aria-label={t("moveDown", { name })} onClick={() => swap(i, i + 1)}>↓</button>
                  <button type="button" className={secondaryButtonClass} aria-label={t("removeStage", { name })} onClick={() => setStages((list) => list.filter((_, j) => j !== i))}>×</button>
                </>
              ) : (
                <span className="text-sm text-slate-500">{t("fixedStage", { kind: t(`kinds.${s.kind}`) })}</span>
              )}
              {i <= lastMiddle ? <Requirements stage={name} value={s.requirements} onChange={(requirements) => update(i, { requirements })} /> : null}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap gap-3">
        {stages.length < MAX_STAGES ? <button type="button" className={secondaryButtonClass} onClick={add}>{t("addStage")}</button> : null}
        <button type="submit" disabled={!ready || pending} className={buttonClass}>{t(template ? "save" : "createTemplate")}</button>
      </div>
    </>
  );
}

/** بنود المرحلة: مستندات يرفعها المتقدم، أو تحقق يسجله فريق التوظيف */
function Requirements({ stage, value, onChange }: { stage: string; value: RequirementInput[]; onChange: (value: RequirementInput[]) => void }) {
  const t = useTranslations("Settings");
  // المفتاح ثابت لكل بند حتى يبقى التركيز معه عند الحذف
  const [keys, setKeys] = useState(() => value.map((_, i) => i));
  const update = (i: number, patch: Partial<RequirementInput>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <details open={value.length ? true : undefined} data-requirements className="ms-8 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
      <summary className="cursor-pointer" aria-label={t("requirementsOf", { stage })}>{t("requirementsCount", { count: value.length })}</summary>
      <ul className="mt-2 space-y-2">
        {value.map((r, i) => (
          <li key={keys[i]} data-requirement-row className="flex flex-wrap items-center gap-2">
            <input className={`${inputClass} min-w-36 flex-1`} dir="rtl" aria-label={t("requirementAr")} placeholder={t("requirementAr")} value={r.nameAr} required minLength={2} maxLength={100} onChange={(e) => update(i, { nameAr: e.target.value })} />
            <input className={`${inputClass} min-w-36 flex-1`} dir="ltr" aria-label={t("requirementEn")} placeholder={t("requirementEn")} value={r.nameEn} required minLength={2} maxLength={100} onChange={(e) => update(i, { nameEn: e.target.value })} />
            <span className="w-44">
              <select className={inputClass} aria-label={t("requirementType")} value={r.type} onChange={(e) => update(i, { type: e.target.value as RequirementInput["type"] })}>
                <option value="DOCUMENT">{t("requirementTypes.DOCUMENT")}</option>
                <option value="CHECK">{t("requirementTypes.CHECK")}</option>
              </select>
            </span>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={r.mandatory} onChange={(e) => update(i, { mandatory: e.target.checked })} />
              {t("mandatory")}
            </label>
            <button
              type="button"
              className={secondaryButtonClass}
              aria-label={t("removeRequirement", { name: r.nameAr || r.nameEn || String(i + 1) })}
              onClick={() => {
                setKeys((list) => list.filter((_, j) => j !== i));
                onChange(value.filter((_, j) => j !== i));
              }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      {value.length < MAX_REQUIREMENTS ? (
        <button
          type="button"
          className={`${secondaryButtonClass} mt-2`}
          onClick={() => {
            setKeys((list) => [...list, Math.max(-1, ...list) + 1]);
            onChange([...value, { nameAr: "", nameEn: "", type: "DOCUMENT", mandatory: true }]);
          }}
        >
          {t("addRequirement")}
        </button>
      ) : null}
      <p className="mt-2 text-xs text-slate-500">{t("requirementsHint")}</p>
    </details>
  );
}
