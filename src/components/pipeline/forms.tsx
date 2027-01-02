"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  addFeedbackAddendumAction,
  addNoteAction,
  extendOfferAction,
  rejectAction,
  saveOfferAction,
  scheduleInterviewAction,
  sendOfferAction,
  submitFeedbackAction,
  updateInterviewAction,
  type PipelineState,
} from "@/actions/pipeline";
import { StaffChecklist } from "@/components/staff-checklist";
import { FormError, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { isAboveRange } from "@/lib/approval-policy";

type Action = (prev: PipelineState, formData: FormData) => Promise<PipelineState>;

/**
 * نموذج يعرض الخطأ برسالة مترجمة. الإرسال يدوي حتى لا تُمسح الحقول عند الخطأ،
 * ويُفرَّغ النموذج بعد النجاح عند الطلب.
 */
function useForm(action: Action, resetOnOk = false) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnOk && state?.ok) ref.current?.reset();
  }, [state, resetOnOk]);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => dispatch(formData));
  };
  return { dispatch, state, onSubmit, pending, ref };
}

function Hidden({ locale, name, value }: { locale: string; name: string; value: string }) {
  return (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name={name} value={value} />
    </>
  );
}

export function NoteForm({ locale, applicationId }: { locale: string; applicationId: string }) {
  const t = useTranslations("Pipeline");
  const { dispatch, state, onSubmit, pending, ref } = useForm(addNoteAction, true);
  return (
    <form action={dispatch} ref={ref} onSubmit={onSubmit} className="space-y-2">
      <Hidden locale={locale} name="applicationId" value={applicationId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <textarea name="body" required maxLength={2000} rows={3} className={inputClass} aria-label={t("notePlaceholder")} placeholder={t("notePlaceholder")} />
      <button type="submit" disabled={pending} className={buttonClass}>{t("addNote")}</button>
    </form>
  );
}

export function RejectForm({ locale, applicationId, reasons }: { locale: string; applicationId: string; reasons: readonly string[] }) {
  const t = useTranslations("Pipeline");
  const { dispatch, state, onSubmit, pending, ref } = useForm(rejectAction);
  return (
    <form action={dispatch} ref={ref} onSubmit={onSubmit} className="space-y-2">
      <Hidden locale={locale} name="applicationId" value={applicationId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t("rejectReason")}</span>
        <select name="reason" required defaultValue="" className={inputClass}>
          <option value="" disabled>{t("choose")}</option>
          {reasons.map((r) => (
            <option key={r} value={r}>{t(`reasons.${r}`)}</option>
          ))}
        </select>
      </label>
      <textarea name="note" maxLength={2000} rows={2} className={inputClass} aria-label={t("rejectNote")} placeholder={t("rejectNote")} />
      <button type="submit" disabled={pending} className="inline-flex items-center justify-center rounded-md bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-600 disabled:opacity-60">
        {t("reject")}
      </button>
    </form>
  );
}

export type InterviewValues = {
  id: string;
  version: string;
  type: string;
  scheduledAt: string;
  durationMinutes: number;
  location: string;
  meetingUrl: string;
  interviewerIds: string[];
};

/** جدولة مقابلة جديدة، أو تعديل مقابلة قائمة عند تمرير existing */
export function InterviewForm({
  locale,
  applicationId,
  existing,
  staff,
  minLocal,
  timeZone,
}: {
  locale: string;
  applicationId: string;
  existing?: InterviewValues;
  staff: { id: string; name: string }[];
  minLocal: string;
  timeZone: string;
}) {
  const t = useTranslations("Pipeline");
  const tEnums = useTranslations("Enums");
  const { dispatch, state, onSubmit, pending, ref } = useForm(existing ? updateInterviewAction : scheduleInterviewAction, !existing);
  return (
    <form action={dispatch} ref={ref} onSubmit={onSubmit} className="space-y-3">
      <Hidden locale={locale} name={existing ? "interviewId" : "applicationId"} value={existing?.id ?? applicationId} />
      {existing ? <input type="hidden" name="version" value={existing.version} /> : null}
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.conflictKey ? (
        <div data-conflict className="space-y-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">
          {state.conflict?.length || state.candidateBusy ? <p dir="auto">{[...(state.conflict ?? []), ...(state.candidateBusy ? [t("candidateBusy")] : [])].join(t("listSeparator"))}</p> : null}
          {state.holiday ? <p dir="auto">{t("holiday", { name: state.holiday })}</p> : null}
          <label className="flex items-center gap-2">
            <input key={state.conflictKey} type="checkbox" name="allowConflict" value={state.conflictKey} />
            {t("allowConflict")}
          </label>
        </div>
      ) : null}
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t(existing ? "interviewSaved" : "scheduled")}</p> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("interviewType")}</span>
          <select name="type" className={inputClass} defaultValue={existing?.type ?? "PHONE"}>
            {(["PHONE", "TECHNICAL", "ONSITE", "FINAL"] as const).map((v) => (
              <option key={v} value={v}>{tEnums(`InterviewType.${v}`)}</option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("when", { tz: timeZone })}</span>
          <input type="datetime-local" name="scheduledAt" required min={existing ? undefined : minLocal} defaultValue={existing?.scheduledAt} className={inputClass} dir="ltr" />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("duration")}</span>
          <select name="durationMinutes" className={inputClass} defaultValue={existing?.durationMinutes ?? 60}>
            {[...new Set([30, 45, 60, 90, 120, existing?.durationMinutes ?? 60])].sort((a, b) => a - b).map((m) => (
              <option key={m} value={m}>{t("minutes", { count: m })}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("location")}</span>
          <input name="location" maxLength={200} defaultValue={existing?.location} className={inputClass} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("meetingUrl")}</span>
          <input name="meetingUrl" type="url" maxLength={500} defaultValue={existing?.meetingUrl} placeholder="https://" className={inputClass} dir="ltr" />
        </label>
      </div>
      <StaffChecklist name="interviewerIds" label={t("interviewers")} staff={staff} selected={existing?.interviewerIds} />
      <button type="submit" disabled={pending} className={buttonClass}>{t(existing ? "saveInterview" : "schedule")}</button>
    </form>
  );
}

export function FeedbackForm({
  locale,
  interviewId,
  criteria,
  existing,
}: {
  locale: string;
  interviewId: string;
  /** score: غير معرّف قبل الاختيار، وnull تعني "لم يُقيَّم" */
  criteria: { id: string; name: string; score: number | null | undefined }[];
  existing?: { rating: number; recommendation: string; strengths: string | null; weaknesses: string | null };
}) {
  const t = useTranslations("Pipeline");
  const tEnums = useTranslations("Enums");
  const { dispatch, state, onSubmit, pending, ref } = useForm(submitFeedbackAction);
  return (
    <form action={dispatch} ref={ref} onSubmit={onSubmit} className="space-y-3 rounded-lg bg-slate-50 p-4 dark:bg-slate-900">
      <Hidden locale={locale} name="interviewId" value={interviewId} />
      <p className="text-sm font-medium">{existing ? t("editFeedback") : t("yourFeedback")}</p>
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("feedbackSaved")}</p> : null}
      <p className="text-xs text-slate-500">{t("feedbackLockHint")}</p>
      {criteria.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {criteria.map((c) => (
            <label key={c.id} className="block space-y-1 text-sm">
              <span className="font-medium" dir="auto">{c.name}</span>
              <select name={`score_${c.id}`} required defaultValue={c.score === undefined ? "" : (c.score ?? "na")} className={inputClass}>
                <option value="" disabled>{t("choose")}</option>
                {([5, 4, 3, 2, 1] as const).map((n) => (
                  <option key={n} value={n}>{t(`scale.${n}`)}</option>
                ))}
                <option value="na">{t("notAssessed")}</option>
              </select>
            </label>
          ))}
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("overallRating")}</span>
          <select name="rating" required defaultValue={existing?.rating ?? ""} className={inputClass}>
            <option value="" disabled>{t("choose")}</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>{`${n} ${"★".repeat(n)}`}</option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("recommendation")}</span>
          <select name="recommendation" required defaultValue={existing?.recommendation ?? ""} className={inputClass}>
            <option value="" disabled>{t("choose")}</option>
            {(["STRONG_YES", "YES", "NO", "STRONG_NO"] as const).map((r) => (
              <option key={r} value={r}>{tEnums(`Recommendation.${r}`)}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t("strengths")}</span>
        <textarea name="strengths" rows={2} maxLength={3000} defaultValue={existing?.strengths ?? ""} className={inputClass} />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t("weaknesses")}</span>
        <textarea name="weaknesses" rows={2} maxLength={3000} defaultValue={existing?.weaknesses ?? ""} className={inputClass} />
      </label>
      <button type="submit" disabled={pending} className={buttonClass}>{t("saveFeedback")}</button>
    </form>
  );
}

/** إضافة نصية واحدة بعد قفل التقييم */
export function AddendumForm({ locale, interviewId }: { locale: string; interviewId: string }) {
  const t = useTranslations("Pipeline");
  const { dispatch, state, onSubmit, pending, ref } = useForm(addFeedbackAddendumAction);
  return (
    <form action={dispatch} ref={ref} onSubmit={onSubmit} className="space-y-2">
      <Hidden locale={locale} name="interviewId" value={interviewId} />
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("feedbackLockedHint")}</p>
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <textarea name="addendum" required rows={2} maxLength={2000} className={inputClass} aria-label={t("addendum")} placeholder={t("addendum")} />
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("addAddendum")}</button>
    </form>
  );
}

export function OfferForm({
  locale,
  applicationId,
  existing,
  range,
  cities,
}: {
  locale: string;
  applicationId: string;
  /** مدن الوظيفة إن تعددت، وهل قبلها المتقدم */
  cities: { value: string; name: string; accepted: boolean }[];
  existing?: { salary: number; currency: string; startDate: string; rangeReason: string; city: string };
  /** نطاق راتب الوظيفة */
  range: { min: number | null; max: number | null; currency: string };
}) {
  const t = useTranslations("Pipeline");
  const format = useFormatter();
  const { dispatch, state, onSubmit, pending, ref } = useForm(saveOfferAction);
  const [salary, setSalary] = useState(existing?.salary.toString() ?? "");
  const [currency, setCurrency] = useState(existing?.currency ?? "SAR");
  // الحقلان بلا value حتى يبقى ما كُتب قبل اكتمال تحميل الصفحة، ثم يُقرأ هنا
  useEffect(() => {
    const data = ref.current && new FormData(ref.current);
    if (!data) return;
    setSalary(String(data.get("salary") ?? ""));
    setCurrency(String(data.get("currency") ?? "SAR"));
  }, [ref]);
  const above = salary !== "" && isAboveRange({ salaryMax: range.max, salaryCurrency: range.currency }, Number(salary), currency);
  const accepted = cities.filter((c) => c.accepted);
  const limits = [range.min, range.max].filter((n) => n !== null).map((n) => format.number(n));
  return (
    <form action={dispatch} ref={ref} onSubmit={onSubmit} className="space-y-3">
      <Hidden locale={locale} name="applicationId" value={applicationId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <div className="grid grid-cols-3 gap-2">
        <label className="col-span-2 block space-y-1 text-sm">
          <span className="font-medium">{t("salary")}</span>
          <input name="salary" type="number" min={1} required defaultValue={existing?.salary} onChange={(e) => setSalary(e.target.value)} className={inputClass} dir="ltr" />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("currency")}</span>
          <select name="currency" defaultValue={existing?.currency ?? "SAR"} onChange={(e) => setCurrency(e.target.value)} className={inputClass}>
            {["SAR", "USD", "AED", "EUR"].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <p data-range className={`text-xs ${above ? "font-medium text-amber-800 dark:text-amber-300" : "text-slate-500"}`}>
        {range.max === null ? t("offerNoRange") : t(above ? "offerAboveRange" : "offerRange", { range: `${limits.join(" – ")} ${range.currency}` })}
      </p>
      {above ? (
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("rangeReason")}</span>
          <textarea name="rangeReason" required maxLength={1000} rows={2} defaultValue={existing?.rangeReason} className={inputClass} />
        </label>
      ) : null}
      {cities.length ? (
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("offerCity")}</span>
          <select name="city" required defaultValue={existing?.city || (accepted.length === 1 ? accepted[0].value : "")} className={inputClass}>
            <option value="" disabled>{t("offerCityChoose")}</option>
            {cities.map((c) => <option key={c.value} value={c.value}>{c.accepted ? c.name : t("offerCityNotAccepted", { city: c.name })}</option>)}
          </select>
        </label>
      ) : null}
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t("startDate")}</span>
        <input name="startDate" type="date" defaultValue={existing?.startDate} className={inputClass} dir="ltr" />
      </label>
      <button type="submit" disabled={pending} className={buttonClass}>{t("saveOffer")}</button>
    </form>
  );
}

/** تمديد مهلة عرض أُرسل، بالشروط نفسها */
export function ExtendOfferForm({ locale, applicationId }: { locale: string; applicationId: string }) {
  const t = useTranslations("Pipeline");
  const { dispatch, state, onSubmit, pending, ref } = useForm(extendOfferAction);
  return (
    <form action={dispatch} ref={ref} onSubmit={onSubmit} data-extend-offer className="space-y-2">
      <Hidden locale={locale} name="applicationId" value={applicationId} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("offerExtended")}</p> : null}
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("extendOffer")}</button>
    </form>
  );
}

/** اعتماد العرض بالشروط المعروضة الآن وإرساله */
export function SendOfferForm({ locale, applicationId, version }: { locale: string; applicationId: string; version: string }) {
  const t = useTranslations("Pipeline");
  const { dispatch, state, onSubmit, pending, ref } = useForm(sendOfferAction);
  return (
    <form action={dispatch} ref={ref} onSubmit={onSubmit} className="space-y-2">
      <Hidden locale={locale} name="applicationId" value={applicationId} />
      <input type="hidden" name="version" value={version} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("sendOffer")}</button>
    </form>
  );
}
