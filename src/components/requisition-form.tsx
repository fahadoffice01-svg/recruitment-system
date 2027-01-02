"use client";

import { startTransition, useActionState, useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { saveRequisitionAction } from "@/actions/requisitions";
import { CityField } from "@/components/city-field";
import { OtherCitiesField } from "@/components/other-cities-field";
import { Field, FormError, buttonClass, secondaryButtonClass } from "@/components/ui";
import { Section, Select, TextArea } from "@/components/ui-extra";
import { Link } from "@/i18n/navigation";
import { useReady } from "@/components/use-ready";

export type RequisitionValues = {
  jobId?: string;
  version?: string;
  titleAr: string;
  titleEn: string;
  companyId: string;
  departmentId: string;
  hiringManagerId: string;
  location: string;
  otherLocations: string[];
  employmentType: string;
  workplaceType: string;
  openings: string;
  salaryMin: string;
  salaryMax: string;
  reason: string;
  justification: string;
  neededBy: string;
};

const EMPLOYMENT = ["FULL_TIME", "PART_TIME", "CONTRACT", "INTERNSHIP"] as const;
const WORKPLACE = ["ONSITE", "HYBRID", "REMOTE"] as const;
const REASONS = ["NEW", "REPLACEMENT"] as const;
/** أسماء الحقول المترجمة مع نموذج الوظيفة */
const JOB_LABELS: Record<string, string> = { companyId: "company", departmentId: "department", hiringManagerId: "hiringManager" };

/** كل فتح للنموذج من رابط يبدأ من بيانات الخادم، لا مما بقي في صفحة مخفية */
export function RequisitionForm(props: ComponentProps<typeof RequisitionFields>) {
  return <RequisitionFields key={useRouter().bfcacheId} {...props} />;
}

function RequisitionFields({
  initial,
  companies,
  departments,
  staff,
  today,
}: {
  initial: RequisitionValues;
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string }[];
  staff: { id: string; name: string; companyId: string | null }[];
  today: string;
}) {
  const t = useTranslations("Requisitions");
  const tJobs = useTranslations("Jobs");
  const tEnums = useTranslations("Enums");
  const locale = useLocale();
  const ready = useReady();
  const [state, action, pending] = useActionState(saveRequisitionAction, undefined);
  const [companyId, setCompanyId] = useState(companies.some((c) => c.id === initial.companyId) ? initial.companyId : (companies[0]?.id ?? ""));

  const label = (field = "") => {
    const key = JOB_LABELS[field] ?? field;
    return t.has(key) ? t(key) : tJobs.has(key) ? tJobs(key) : key;
  };
  const error = state?.error ? (state.error === "invalidField" ? tJobs("errors.invalidField", { field: label(state.field) }) : t(`errors.${state.error}`)) : undefined;

  return (
    <form
      action={action}
      className="space-y-6"
      // نرسل يدويًا حتى لا يمسح React الحقول عند ظهور خطأ تحقق
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => action(formData));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      {initial.jobId ? (
        <>
          <input type="hidden" name="jobId" value={initial.jobId} />
          <input type="hidden" name="version" value={initial.version} />
        </>
      ) : null}
      <FormError message={error} />
      <Section title={t("sectionRole")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tJobs("titleAr")} name="titleAr" defaultValue={initial.titleAr} required minLength={2} maxLength={150} dir="rtl" />
          <Field label={tJobs("titleEn")} name="titleEn" defaultValue={initial.titleEn} required minLength={2} maxLength={150} dir="ltr" />
          {companies.length > 1 ? (
            <Select label={tJobs("company")} name="companyId" value={companyId} disabled={!ready} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          ) : <input type="hidden" name="companyId" value={companyId} />}
          <Select key={`department-${companyId}`} label={tJobs("department")} name="departmentId" defaultValue={companyId === initial.companyId ? initial.departmentId : ""}>
            <option value="">{tJobs("noDepartment")}</option>
            {departments.filter((d) => d.companyId === companyId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
          <Select key={`manager-${companyId}`} label={tJobs("hiringManager")} name="hiringManagerId" defaultValue={initial.hiringManagerId} required>
            {staff.filter((u) => !u.companyId || u.companyId === companyId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
          <CityField label={tJobs("location")} name="location" defaultValue={initial.location} required minLength={2} />
          <OtherCitiesField defaultValue={initial.otherLocations} />
          <Select label={tJobs("employmentType")} name="employmentType" defaultValue={initial.employmentType}>
            {EMPLOYMENT.map((v) => <option key={v} value={v}>{tEnums(`EmploymentType.${v}`)}</option>)}
          </Select>
          <Select label={tJobs("workplaceType")} name="workplaceType" defaultValue={initial.workplaceType}>
            {WORKPLACE.map((v) => <option key={v} value={v}>{tEnums(`WorkplaceType.${v}`)}</option>)}
          </Select>
        </div>
      </Section>
      <Section title={t("sectionNeed")}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tJobs("openings")} name="openings" type="number" min={1} max={1000} required defaultValue={initial.openings} />
          <Select label={t("reason")} name="reason" defaultValue={initial.reason}>
            {REASONS.map((v) => <option key={v} value={v}>{t(`reasons.${v}`)}</option>)}
          </Select>
          <Field label={t("neededBy")} name="neededBy" type="date" min={today} required defaultValue={initial.neededBy} />
          <Field label={tJobs("salaryMin")} name="salaryMin" type="number" min={0} defaultValue={initial.salaryMin} hint={t("salaryHint")} />
          <Field label={tJobs("salaryMax")} name="salaryMax" type="number" min={0} defaultValue={initial.salaryMax} />
        </div>
        <TextArea label={t("justification")} name="justification" required minLength={10} maxLength={2000} defaultValue={initial.justification} placeholder={t("justificationHint")} />
      </Section>
      <div className="flex gap-3">
        <button type="submit" disabled={!ready || pending} className={buttonClass}>{t(initial.jobId ? "resubmit" : "submit")}</button>
        <Link href={initial.jobId ? `/dashboard/requisitions/${initial.jobId}` : "/dashboard/requisitions"} className={secondaryButtonClass}>{tJobs("cancel")}</Link>
      </div>
    </form>
  );
}
