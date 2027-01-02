"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { decideApprovalAction, saveDelegateAction, savePolicyAction, type ApprovalState } from "@/actions/approvals";
import { Field, FormError, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { Select } from "@/components/ui-extra";
import { APPROVAL_KINDS, MAX_APPROVAL_STEPS } from "@/lib/approval-policy";
import type { ApprovalKind, ApproverType } from "@/generated/prisma/enums";
import { useReady } from "@/components/use-ready";

type Option = { id: string; name: string };

/** إرسال يدوي حتى لا تُمسح الحقول عند الخطأ، مع قيمة الزر المضغوط */
function useApprovalForm(action: (prev: ApprovalState, formData: FormData) => Promise<ApprovalState>) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => dispatch(formData));
  };
  return { dispatch, state, onSubmit, pending };
}

export function DecideForm({ locale, stepId }: { locale: string; stepId: string }) {
  const t = useTranslations("Approvals");
  const { dispatch, state, onSubmit, pending } = useApprovalForm(decideApprovalAction);
  return (
    <form action={dispatch} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="stepId" value={stepId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <textarea name="comment" maxLength={1000} rows={2} aria-label={t("comment")} placeholder={t("comment")} className={inputClass} />
      <div className="flex flex-wrap gap-3">
        <button type="submit" name="decision" value="approve" disabled={pending} className={buttonClass}>{t("approve")}</button>
        <button type="submit" name="decision" value="reject" disabled={pending} className={secondaryButtonClass}>{t("reject")}</button>
      </div>
    </form>
  );
}

export function DelegateForm({ locale, staff, delegateId, until }: { locale: string; staff: Option[]; delegateId: string; until: string }) {
  const t = useTranslations("Approvals");
  const { dispatch, state, onSubmit, pending } = useApprovalForm(saveDelegateAction);
  return (
    <form action={dispatch} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label={t("delegate")} name="delegateId" defaultValue={delegateId}>
          <option value="">{t("noDelegate")}</option>
          {staff.map((u) => (
            <option key={u.id} value={u.id}>{u.name}</option>
          ))}
        </Select>
        <Field label={t("delegateUntil")} name="until" type="date" defaultValue={until} />
      </div>
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("saveDelegate")}</button>
    </form>
  );
}

export type PolicyValues = {
  id?: string;
  version?: string;
  kind: ApprovalKind;
  nameAr: string;
  nameEn: string;
  priority: number;
  companyId: string;
  departmentId: string;
  minSalary: string;
  minOpenings: string;
  aboveRange: boolean;
  steps: { type: ApproverType; userId: string | null }[];
};

/** قيمة قائمة المعتمد: نوع عام، أو معرّف موظف */
const stepValue = (s: PolicyValues["steps"][number]) => s.userId ?? s.type;

export function PolicyForm({ locale, initial, companies, departments, staff }: { locale: string; initial: PolicyValues; companies: Option[]; departments: (Option & { companyId: string })[]; staff: (Option & { companyId?: string | null })[] }) {
  const t = useTranslations("Approvals");
  const ready = useReady();
  const { dispatch, state, onSubmit, pending } = useApprovalForm(savePolicyAction);
  const [kind, setKind] = useState(initial.kind);
  const [companyId, setCompanyId] = useState(initial.companyId);
  const [departmentId, setDepartmentId] = useState(initial.departmentId);
  // من يعتمد لشركة: موظفوها ومن نطاقه المجموعة. وسلسلة كل الشركات لمن نطاقه المجموعة
  const owner = departments.find((d) => d.id === departmentId)?.companyId ?? companyId;
  const [steps, setSteps] = useState(() => initial.steps.map((s, key) => ({ key, value: stepValue(s) })));
  const approvers = staff.filter((u) => !u.companyId || u.companyId === owner || steps.some((s) => s.value === u.id));
  const payload = steps.map(({ value }) => (value === "HIRING_MANAGER" || value === "HR_MANAGER" ? { type: value, userId: null } : { type: "USER", userId: value }));
  const swap = (i: number, j: number) => setSteps((list) => list.map((s, k) => (k === i ? list[j] : k === j ? list[i] : s)));

  return (
    <form action={dispatch} onSubmit={onSubmit}>
      <fieldset disabled={!ready} className="min-w-0 space-y-4">
        <input type="hidden" name="locale" value={locale} />
        {initial.id ? (
          <>
            <input type="hidden" name="policyId" value={initial.id} />
            <input type="hidden" name="version" value={initial.version} />
          </>
        ) : null}
        <input type="hidden" name="steps" value={JSON.stringify(payload)} />
        <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
        {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("nameAr")} name="nameAr" defaultValue={initial.nameAr} required minLength={2} maxLength={100} dir="rtl" />
          <Field label={t("nameEn")} name="nameEn" defaultValue={initial.nameEn} required minLength={2} maxLength={100} dir="ltr" />
          <Select label={t("kind")} name="kind" value={kind} onChange={(e) => setKind(e.target.value as ApprovalKind)}>
            {APPROVAL_KINDS.map((k) => (
              <option key={k} value={k}>{t(`kinds.${k}`)}</option>
            ))}
          </Select>
          <Field label={t("priority")} name="priority" type="number" min={1} max={999} required defaultValue={initial.priority} hint={t("priorityHint")} />
          {companies.length > 1 || companyId ? (
            <Select
              label={t("company")}
              name="companyId"
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value);
                setDepartmentId("");
              }}
            >
              <option value="">{t("anyCompany")}</option>
              {companies.some((c) => c.id === companyId) || !companyId ? null : <option value={companyId}>{t("archivedCompany")}</option>}
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          ) : null}
          <Select label={t("department")} name="departmentId" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">{t("anyDepartment")}</option>
            {departments.filter((d) => !companyId || d.companyId === companyId).map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </Select>
          <Field label={t("minSalary")} name="minSalary" type="number" min={1} defaultValue={initial.minSalary} hint={t("minSalaryHint")} />
          <Field label={t("minOpenings")} name="minOpenings" type="number" min={1} max={1000} defaultValue={initial.minOpenings} />
        </div>
        {kind === "OFFER" ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="aboveRange" defaultChecked={initial.aboveRange} />
            {t("aboveRange")}
          </label>
        ) : null}
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t("steps")}</legend>
          <ol className="space-y-2">
            {steps.map((s, i) => (
              <li key={s.key} data-policy-step className="flex flex-wrap items-center gap-2">
                <span className="w-6 text-sm text-slate-500">{i + 1}</span>
                <span className="min-w-52 flex-1">
                  <select
                    className={inputClass}
                    aria-label={t("stepN", { n: i + 1 })}
                    value={s.value}
                    onChange={(e) => setSteps((list) => list.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                  >
                    <option value="HIRING_MANAGER">{t("types.HIRING_MANAGER")}</option>
                    <option value="HR_MANAGER">{t("types.HR_MANAGER")}</option>
                    <optgroup label={t("types.USER")}>
                      {approvers.map((u) => (
                        <option key={u.id} value={u.id}>{u.name}</option>
                      ))}
                    </optgroup>
                  </select>
                </span>
                <button type="button" className={secondaryButtonClass} disabled={i === 0} aria-label={t("moveUp", { n: i + 1 })} onClick={() => swap(i, i - 1)}>↑</button>
                <button type="button" className={secondaryButtonClass} disabled={steps.length === 1} aria-label={t("removeStep", { n: i + 1 })} onClick={() => setSteps((list) => list.filter((_, j) => j !== i))}>×</button>
              </li>
            ))}
          </ol>
          {steps.length < MAX_APPROVAL_STEPS ? (
            <button type="button" className={secondaryButtonClass} onClick={() => setSteps((list) => [...list, { key: Math.max(...list.map((s) => s.key)) + 1, value: "HR_MANAGER" }])}>{t("addStep")}</button>
          ) : null}
        </fieldset>
        <button type="submit" disabled={!ready || pending} className={buttonClass}>{t(initial.id ? "save" : "createPolicy")}</button>
      </fieldset>
    </form>
  );
}
