"use client";

import { startTransition, useActionState, useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { saveJobAction } from "@/actions/jobs";
import { Link } from "@/i18n/navigation";
import { CityField } from "@/components/city-field";
import { OtherCitiesField } from "@/components/other-cities-field";
import { Field, FormError, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { Section, Select, TextArea } from "@/components/ui-extra";
import { useReady } from "@/components/use-ready";

type QuestionType = "YES_NO" | "NUMBER" | "SHORT_TEXT" | "SINGLE_CHOICE";

export type QuestionDraft = {
  id?: string;
  textAr: string;
  textEn: string;
  type: QuestionType;
  options: string[];
  requiredAnswer?: string;
  isKnockout: boolean;
  weight: number;
};

export type CriterionDraft = { nameAr: string; nameEn: string; weight: number };

/** معايير جاهزة تناسب معظم الوظائف التقنية، ويمكن تعديلها أو حذفها */
const SUGGESTED_CRITERIA: CriterionDraft[] = [
  { nameAr: "المعرفة التقنية", nameEn: "Technical knowledge", weight: 1 },
  { nameAr: "حل المشكلات", nameEn: "Problem solving", weight: 1 },
  { nameAr: "التواصل", nameEn: "Communication", weight: 1 },
  { nameAr: "العمل ضمن فريق", nameEn: "Teamwork", weight: 1 },
  { nameAr: "الخبرة المناسبة للوظيفة", nameEn: "Relevant experience", weight: 1 },
];
const MAX_CRITERIA = 10;

export type JobFormValues = {
  id?: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  requirementsAr: string;
  requirementsEn: string;
  location: string;
  otherLocations: string[];
  companyId: string;
  departmentId: string;
  employmentType: string;
  workplaceType: string;
  minExperience: string;
  salaryMin: string;
  salaryMax: string;
  showSalary: boolean;
  closesAt: string;
  openings: string;
  hiringManagerId: string;
  publishAt: string;
  interviewType: string;
  interviewMinutes: number;
  interviewLocation: string;
  interviewUrl: string;
  questions: QuestionDraft[];
  criteria: CriterionDraft[];
};

export const EMPTY_JOB: JobFormValues = {
  titleAr: "",
  titleEn: "",
  descriptionAr: "",
  descriptionEn: "",
  requirementsAr: "",
  requirementsEn: "",
  location: "",
  otherLocations: [],
  companyId: "",
  departmentId: "",
  employmentType: "FULL_TIME",
  workplaceType: "ONSITE",
  minExperience: "",
  salaryMin: "",
  salaryMax: "",
  showSalary: false,
  closesAt: "",
  openings: "1",
  hiringManagerId: "",
  publishAt: "",
  interviewType: "PHONE",
  interviewMinutes: 60,
  interviewLocation: "",
  interviewUrl: "",
  questions: [],
  criteria: [],
};

const EMPLOYMENT = ["FULL_TIME", "PART_TIME", "CONTRACT", "INTERNSHIP"] as const;
const WORKPLACE = ["ONSITE", "HYBRID", "REMOTE"] as const;
const INTERVIEW_TYPES = ["PHONE", "TECHNICAL", "ONSITE", "FINAL"] as const;
const QUESTION_TYPES: QuestionType[] = ["YES_NO", "NUMBER", "SHORT_TEXT", "SINGLE_CHOICE"];

/** كل فتح للنموذج من رابط يبدأ من بيانات الخادم، لا مما بقي في صفحة مخفية. والرجوع في المتصفح يبقي ما كُتب */
export function JobForm(props: ComponentProps<typeof JobFields>) {
  return <JobFields key={useRouter().bfcacheId} {...props} />;
}

function JobFields({
  initial,
  templateId: copiedTemplate,
  companies,
  departments,
  templates,
  staff,
  timeZone,
  hasApplications = false,
}: {
  initial: JobFormValues;
  /** قالب مراحل الوظيفة المنسوخة */
  templateId?: string;
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string }[];
  templates: { id: string; name: string; companyId: string | null; defaultFor: string[]; stages: string[] }[];
  staff: { id: string; name: string; companyId: string | null }[];
  timeZone: string;
  hasApplications?: boolean;
}) {
  const t = useTranslations("Jobs");
  const tEnums = useTranslations("Enums");
  const locale = useLocale();
  const ready = useReady();
  const [state, action, pending] = useActionState(saveJobAction, undefined);
  const [companyId, setCompanyId] = useState(initial.companyId || (companies[0]?.id ?? ""));
  const [questions, setQuestions] = useState<QuestionDraft[]>(initial.questions);
  const templatesOf = (company: string) => templates.filter((x) => !x.companyId || x.companyId === company);
  // الوظيفة القائمة تبقي مراحلها ما لم يُختر قالب
  const defaultTemplate = (company: string) => (initial.id ? "" : ((templates.find((x) => x.defaultFor.includes(company)) ?? templatesOf(company)[0])?.id ?? ""));
  const [templateId, setTemplateId] = useState(() => copiedTemplate ?? defaultTemplate(companyId));
  const template = templates.find((x) => x.id === templateId);
  const [criteria, setCriteria] = useState<CriterionDraft[]>(initial.criteria);
  // نص الخيارات كما يكتبه المستخدم، ويُحوَّل إلى قائمة عند الإرسال
  const [optionsText, setOptionsText] = useState<string[]>(
    initial.questions.map((q) => q.options.join(", ")),
  );

  const update = (i: number, patch: Partial<QuestionDraft>) =>
    setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  const payload = questions.map((q, i) => ({
    ...q,
    options:
      q.type === "SINGLE_CHOICE"
        ? (optionsText[i] ?? "").split(/[,،]/).map((o) => o.trim()).filter(Boolean)
        : [],
    requiredAnswer: q.requiredAnswer?.trim() || undefined,
    weight: q.requiredAnswer?.trim() ? q.weight : 0,
  }));

  const fieldLabel = (field?: string) => {
    if (!field) return "";
    // الأخير اسم الحقل، أو رقم سطره في قائمة نصوص
    const last = field.split(".").filter((p) => !/^\d+$/.test(p)).at(-1) ?? field;
    const map: Record<string, string> = { textAr: "questionAr", textEn: "questionEn", type: "questionType", nameAr: "criterionAr", nameEn: "criterionEn", hiringManagerId: "hiringManager", companyId: "company", departmentId: "department" };
    const key = map[last] ?? last;
    return t.has(key) ? t(key) : key;
  };

  const errorMessage = state?.error
    ? state.error === "invalidField"
      ? t("errors.invalidField", { field: fieldLabel(state.field) })
      : t(`errors.${state.error}`)
    : undefined;

  return (
    <form
      action={action}
      className="space-y-6"
      // للتنبيه قبل أن تمحو التعبئة من وظيفة سابقة ما لم يُحفظ
      onChange={(event) => event.currentTarget.setAttribute("data-edited", "")}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button[type=button]")) event.currentTarget.setAttribute("data-edited", "");
      }}
      // نرسل يدويًا حتى لا يمسح React الحقول عند ظهور خطأ تحقق
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => action(formData));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      {initial.id ? <input type="hidden" name="jobId" value={initial.id} /> : null}
      <input type="hidden" name="questions" value={JSON.stringify(payload)} />
      <input type="hidden" name="criteria" value={JSON.stringify(criteria)} />
      <FormError message={errorMessage} />

      <Section title={t("sectionBasics")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("titleAr")} name="titleAr" defaultValue={initial.titleAr} required minLength={2} maxLength={150} dir="rtl" />
          <Field label={t("titleEn")} name="titleEn" defaultValue={initial.titleEn} required minLength={2} maxLength={150} dir="ltr" />
          <CityField label={t("location")} name="location" defaultValue={initial.location} required minLength={2} />
          <OtherCitiesField defaultValue={initial.otherLocations} />
          {companies.length > 1 && !hasApplications ? (
            <Select label={t("company")} name="companyId" value={companyId} disabled={!ready} onChange={(e) => {
                setCompanyId(e.target.value);
                setTemplateId(defaultTemplate(e.target.value));
              }}
            >
              {companies.some((c) => c.id === companyId) ? null : <option value={companyId}>{t("keepCompany")}</option>}
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          ) : null}
          {/* القسم والمدير من الشركة المختارة، ويُعاد اختيارهما عند تغييرها */}
          <Select key={`department-${companyId}`} label={t("department")} name="departmentId" defaultValue={companyId === initial.companyId ? initial.departmentId : ""}>
            <option value="">{t("noDepartment")}</option>
            {departments.filter((d) => d.companyId === companyId).map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </Select>
          <Select key={`manager-${companyId}`} label={t("hiringManager")} name="hiringManagerId" defaultValue={companyId === initial.companyId ? initial.hiringManagerId : ""}>
            <option value="">{t("noHiringManager")}</option>
            {staff.filter((u) => !u.companyId || u.companyId === companyId || (companyId === initial.companyId && u.id === initial.hiringManagerId)).map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </Select>
        </div>
      </Section>

      <Section title={t("sectionDescription")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextArea label={t("descriptionAr")} name="descriptionAr" defaultValue={initial.descriptionAr} required minLength={20} maxLength={10000} dir="rtl" />
          <TextArea label={t("descriptionEn")} name="descriptionEn" defaultValue={initial.descriptionEn} required minLength={20} maxLength={10000} dir="ltr" />
          <TextArea label={t("requirementsAr")} name="requirementsAr" defaultValue={initial.requirementsAr} maxLength={10000} dir="rtl" />
          <TextArea label={t("requirementsEn")} name="requirementsEn" defaultValue={initial.requirementsEn} maxLength={10000} dir="ltr" />
        </div>
      </Section>

      <Section title={t("sectionDetails")}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select label={t("employmentType")} name="employmentType" defaultValue={initial.employmentType}>
            {EMPLOYMENT.map((v) => (
              <option key={v} value={v}>{tEnums(`EmploymentType.${v}`)}</option>
            ))}
          </Select>
          <Select label={t("workplaceType")} name="workplaceType" defaultValue={initial.workplaceType}>
            {WORKPLACE.map((v) => (
              <option key={v} value={v}>{tEnums(`WorkplaceType.${v}`)}</option>
            ))}
          </Select>
          <Field label={t("minExperience")} name="minExperience" type="number" min={0} max={50} defaultValue={initial.minExperience} />
          <Field label={t("salaryMin")} name="salaryMin" type="number" min={0} defaultValue={initial.salaryMin} />
          <Field label={t("salaryMax")} name="salaryMax" type="number" min={0} defaultValue={initial.salaryMax} />
          <Field label={t("openings")} name="openings" type="number" min={1} max={1000} defaultValue={initial.openings} hint={t("openingsHint")} />
          <Field label={t("publishAt")} name="publishAt" type="datetime-local" defaultValue={initial.publishAt} hint={t("publishAtHint", { tz: timeZone })} />
          <Field label={t("closesAt")} name="closesAt" type="date" defaultValue={initial.closesAt} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="showSalary" defaultChecked={initial.showSalary} />
          {t("showSalary")}
        </label>
      </Section>

      <Section title={t("stages")}>
        {hasApplications ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">{t("stagesLocked")}</p>
        ) : (
          <>
            <Select label={t("stageTemplate")} name="stageTemplateId" value={templateId} disabled={!ready} onChange={(e) => setTemplateId(e.target.value)}>
              {initial.id ? <option value="">{t("keepStages")}</option> : null}
              {templatesOf(companyId).map((x) => (
                <option key={x.id} value={x.id}>{x.name}</option>
              ))}
            </Select>
            {template ? (
              <ol data-stage-preview className="flex list-inside list-decimal flex-wrap gap-2 text-sm">
                {template.stages.map((name, i) => (
                  <li key={i} className="rounded-full bg-slate-100 px-3 py-1 dark:bg-slate-800">{name}</li>
                ))}
              </ol>
            ) : null}
          </>
        )}
      </Section>

      <Section title={t("sectionQuestions")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {hasApplications ? t("questionsLocked") : t("questionsHint")}
        </p>
        {questions.length ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("weightHint")}</p> : null}
        {questions.map((q, i) => (
          <div key={i} className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
          <fieldset disabled={!ready || hasApplications} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("questionAr")}</span>
                <input className={inputClass} dir="rtl" value={q.textAr} onChange={(e) => update(i, { textAr: e.target.value })} required />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("questionEn")}</span>
                <input className={inputClass} dir="ltr" value={q.textEn} onChange={(e) => update(i, { textEn: e.target.value })} required />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("questionType")}</span>
                <select className={inputClass} value={q.type} onChange={(e) => update(i, { type: e.target.value as QuestionType })}>
                  {QUESTION_TYPES.map((type) => (
                    <option key={type} value={type}>{tEnums(`QuestionType.${type}`)}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("requiredAnswer")}</span>
                <input className={inputClass} value={q.requiredAnswer ?? ""} onChange={(e) => update(i, { requiredAnswer: e.target.value })} />
                <span className="block text-xs text-slate-500">{t("requiredAnswerHint")}</span>
              </label>
              {q.type === "SINGLE_CHOICE" ? (
                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-sm font-medium">{t("options")}</span>
                  <input
                    className={inputClass}
                    value={optionsText[i] ?? ""}
                    onChange={(e) => setOptionsText((o) => o.map((v, j) => (j === i ? e.target.value : v)))}
                  />
                </label>
              ) : null}
            </div>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={q.isKnockout} onChange={(e) => update(i, { isKnockout: e.target.checked })} />
                {t("knockout")}
              </label>
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => {
                  setQuestions((qs) => qs.filter((_, j) => j !== i));
                  setOptionsText((o) => o.filter((_, j) => j !== i));
                }}
              >
                {t("removeQuestion")}
              </button>
            </div>
          </fieldset>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{t("weight")}</span>
            <input
              type="number"
              data-weight
              min={0}
              max={10}
              disabled={!ready || !q.requiredAnswer?.trim()}
              className={`${inputClass} !w-20`}
              value={q.requiredAnswer?.trim() ? q.weight : 0}
              onChange={(e) => update(i, { weight: Math.min(Math.max(Math.trunc(Number(e.target.value)) || 0, 0), 10) })}
            />
            {q.requiredAnswer?.trim() ? null : <span className="text-xs text-slate-500">{t("weightNeedsRequired")}</span>}
          </label>
          </div>
        ))}
        {hasApplications ? null : (
          <button
            type="button"
            disabled={!ready}
            className={secondaryButtonClass}
            onClick={() => {
              setQuestions((qs) => [...qs, { textAr: "", textEn: "", type: "YES_NO", options: [], isKnockout: false, weight: 0 }]);
              setOptionsText((o) => [...o, ""]);
            }}
          >
            {t("addQuestion")}
          </button>
        )}
      </Section>

      <Section title={t("sectionCriteria")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("criteriaHint")}</p>
        {criteria.length ? (
          <ul className="space-y-3">
            {criteria.map((c, i) => (
              <li key={i} data-criterion className="flex flex-wrap items-end gap-3">
                {(["nameAr", "nameEn"] as const).map((k) => (
                  <label key={k} className="block min-w-48 flex-1 space-y-1.5">
                    <span className="text-sm font-medium">{t(k === "nameAr" ? "criterionAr" : "criterionEn")}</span>
                    <input
                      className={inputClass}
                      dir={k === "nameAr" ? "rtl" : "ltr"}
                      value={c[k]}
                      disabled={!ready}
                      required
                      minLength={2}
                      maxLength={100}
                      onChange={(e) => setCriteria((cs) => cs.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))}
                    />
                  </label>
                ))}
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">{t("criterionWeight")}</span>
                  <select
                    data-criterion-weight
                    className={inputClass}
                    value={c.weight}
                    disabled={!ready}
                    onChange={(e) => setCriteria((cs) => cs.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)))}
                  >
                    {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <button type="button" disabled={!ready} className={secondaryButtonClass} onClick={() => setCriteria((cs) => cs.filter((_, j) => j !== i))}>
                  {t("removeCriterion")}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {criteria.length < MAX_CRITERIA ? (
            <button type="button" disabled={!ready} className={secondaryButtonClass} onClick={() => setCriteria((cs) => [...cs, { nameAr: "", nameEn: "", weight: 1 }])}>
              {t("addCriterion")}
            </button>
          ) : null}
          {criteria.length === 0 ? (
            <button type="button" disabled={!ready} className={secondaryButtonClass} onClick={() => setCriteria(SUGGESTED_CRITERIA)}>
              {t("suggestCriteria")}
            </button>
          ) : null}
        </div>
      </Section>

      <Section title={t("sectionInterview")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("interviewHint")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={t("interviewType")} name="interviewType" defaultValue={initial.interviewType}>
            {INTERVIEW_TYPES.map((v) => (
              <option key={v} value={v}>{tEnums(`InterviewType.${v}`)}</option>
            ))}
          </Select>
          <Field label={t("interviewMinutes")} name="interviewMinutes" type="number" min={15} max={480} required defaultValue={initial.interviewMinutes} />
          <Field label={t("interviewLocation")} name="interviewLocation" maxLength={200} defaultValue={initial.interviewLocation} />
          <Field label={t("interviewUrl")} name="interviewUrl" type="url" maxLength={500} placeholder="https://" dir="ltr" defaultValue={initial.interviewUrl} />
        </div>
      </Section>

      <div className="flex gap-3">
        <button type="submit" disabled={!ready || pending} className={buttonClass}>
          {t("save")}
        </button>
        <Link href={initial.id ? `/dashboard/jobs/${initial.id}` : "/dashboard/jobs"} className={secondaryButtonClass}>
          {t("cancel")}
        </Link>
      </div>
    </form>
  );
}
