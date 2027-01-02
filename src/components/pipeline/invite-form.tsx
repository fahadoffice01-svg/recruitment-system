"use client";

import { startTransition, useActionState } from "react";
import { useTranslations } from "next-intl";
import { decideInviteAction } from "@/actions/automation";
import { inviteAction } from "@/actions/pipeline";
import { FormError, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";

/** دعوة المرشح ليختار موعدًا من الأوقات المشتركة بين المقيّمين المحددين */
export function InviteForm({
  locale,
  applicationId,
  staff,
  defaults,
}: {
  locale: string;
  applicationId: string;
  staff: { id: string; name: string }[];
  /** تفاصيل المقابلة المحفوظة في الوظيفة، ومديرها المباشر */
  defaults: { type: string; minutes: number; location: string; url: string; interviewerId?: string };
}) {
  const t = useTranslations("Pipeline");
  const tEnums = useTranslations("Enums");
  const [state, dispatch, pending] = useActionState(inviteAction, undefined);
  const select = (name: string, label: string, options: { value: string | number; label: string }[], value: string | number) => (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      <select name={name} defaultValue={value} className={inputClass}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const days = (list: number[]) => list.map((n) => ({ value: n, label: t("inviteDays", { count: n }) }));
  return (
    <form
      action={dispatch}
      data-invite-form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="applicationId" value={applicationId} />
      <p className="text-sm text-slate-600 dark:text-slate-400">{t("inviteHint")}</p>
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("inviteSent")}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {select("inviteType", t("interviewType"), (["PHONE", "TECHNICAL", "ONSITE", "FINAL"] as const).map((v) => ({ value: v, label: tEnums(`InterviewType.${v}`) })), defaults.type)}
        {select("inviteDuration", t("duration"), [...new Set([30, 45, 60, 90, 120, defaults.minutes])].sort((a, b) => a - b).map((m) => ({ value: m, label: t("minutes", { count: m }) })), defaults.minutes)}
        {select("inviteRange", t("inviteRange"), days([7, 14, 21, 30]), 14)}
        {select("inviteDeadline", t("inviteDeadline"), days([2, 3, 5, 7]), 5)}
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("location")}</span>
          <input name="inviteLocation" defaultValue={defaults.location} maxLength={200} className={inputClass} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("meetingUrl")}</span>
          <input name="inviteUrl" type="url" defaultValue={defaults.url} maxLength={500} placeholder="https://" className={inputClass} dir="ltr" />
        </label>
      </div>
      <fieldset className="space-y-1 text-sm">
        <legend className="font-medium">{t("interviewers")}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {staff.map((s) => (
            <label key={s.id} className="flex items-center gap-2">
              <input type="checkbox" name="inviteInterviewers" value={s.id} defaultChecked={s.id === defaults.interviewerId} />
              <span dir="auto">{s.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit" disabled={pending} className={buttonClass}>{t("sendInvite")}</button>
    </form>
  );
}

/** دعوة جهزتها الأتمتة بعد قبول المدير المباشر: إرسالها الآن أو تجاهلها */
export function ReadyInviteForm({ locale, runId, text, place, scheduled }: { locale: string; runId: string; text: string; place: string; scheduled?: string }) {
  const t = useTranslations("Pipeline");
  const [state, action, pending] = useActionState(decideInviteAction, undefined);
  return (
    <form action={action} data-ready-invite className="space-y-3 rounded-lg border border-blue-300 bg-blue-50 p-3 text-sm dark:border-blue-900 dark:bg-blue-950">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="runId" value={runId} />
      <div className="space-y-1">
        <p className="font-medium">{text}</p>
        <p className="break-words text-slate-600 dark:text-slate-400" dir="auto">{place}</p>
        {scheduled ? <p>{scheduled}</p> : null}
      </div>
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <div className="flex flex-wrap gap-3">
        <button type="submit" name="decision" value="send" disabled={pending} className={buttonClass}>{t("sendInvite")}</button>
        <button type="submit" name="decision" value="dismiss" disabled={pending} className={secondaryButtonClass}>{t("dismissInvite")}</button>
      </div>
    </form>
  );
}
