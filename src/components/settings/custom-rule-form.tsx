"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { saveCustomRuleAction, setCustomRuleAction } from "@/actions/custom-rules";
import { ConfirmButton } from "@/components/confirm-button";
import { Field, FormError, buttonClass, secondaryButtonClass } from "@/components/ui";
import { Select } from "@/components/ui-extra";
import { CONDITION_STAGE_KINDS, CUSTOM_EVENTS, CUSTOM_EVENT_KEYS, type CustomRuleInput } from "@/lib/custom-rules";
import type { CustomRuleAction, CustomRuleEvent } from "@/generated/prisma/enums";
import { useReady } from "@/components/use-ready";

export type SavedRule = CustomRuleInput & { id: string; version: string };

const submit = (dispatch: (formData: FormData) => void) => (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
  startTransition(() => dispatch(formData));
};

export function CustomRuleForm({ locale, companyId, rule, departments }: { locale: string; companyId: string | null; rule?: SavedRule; departments: { id: string; name: string }[] }) {
  const t = useTranslations("Automation");
  const ready = useReady();
  const [state, dispatch, pending] = useActionState(saveCustomRuleAction, undefined);
  const [event, setEvent] = useState<CustomRuleEvent>(rule?.event ?? "APPLICATION_RECEIVED");
  const [picked, setAction] = useState<CustomRuleAction>(rule?.action ?? "NOTIFY_TEAM");
  const actions: readonly CustomRuleAction[] = CUSTOM_EVENTS[event].actions;
  // إجراء لا يناسب الحدث الجديد يُستبدل بأول إجراء مسموح
  const action = actions.includes(picked) ? picked : actions[0];
  const extra: readonly string[] = CUSTOM_EVENTS[event].conditions;
  const c = rule?.conditions;
  return (
    <form action={dispatch} data-custom-form onSubmit={submit(dispatch)} className="space-y-5">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="companyId" value={companyId ?? ""} />
      {rule ? (
        <>
          <input type="hidden" name="ruleId" value={rule.id} />
          <input type="hidden" name="version" value={rule.version} />
        </>
      ) : null}
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("custom.savedStopped")}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("custom.nameAr")} name="nameAr" defaultValue={rule?.nameAr} required minLength={2} maxLength={100} dir="rtl" />
        <Field label={t("custom.nameEn")} name="nameEn" defaultValue={rule?.nameEn} required minLength={2} maxLength={100} dir="ltr" />
      </div>

      <fieldset className="space-y-3">
        <legend className="font-semibold">{t("custom.when")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={t("custom.event")} name="event" value={event} disabled={!ready} onChange={(e) => setEvent(e.target.value as CustomRuleEvent)}>
            {CUSTOM_EVENT_KEYS.map((k) => <option key={k} value={k}>{t(`custom.eventNames.${k}`)}</option>)}
          </Select>
          {event === "STAGE_WAITING" ? <Field label={t("custom.waitDays")} name="waitDays" type="number" min={1} max={90} required defaultValue={rule?.waitDays ?? 3} /> : null}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="font-semibold">{t("custom.if")}</legend>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("custom.ifHint")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={t("custom.departmentId")} name="departmentId" defaultValue={c?.departmentId ?? ""}>
            <option value="">{t("custom.any")}</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
          {extra.includes("stageKind") ? (
            <Select label={t("custom.stageKind")} name="stageKind" defaultValue={c?.stageKind ?? ""}>
              <option value="">{t("custom.any")}</option>
              {CONDITION_STAGE_KINDS.map((k) => <option key={k} value={k}>{t(`custom.stageKinds.${k}`)}</option>)}
            </Select>
          ) : null}
          {extra.includes("minInterview") ? <Field label={t("custom.minInterview")} name="minInterview" type="number" min={1} max={5} step={0.1} defaultValue={c?.minInterview} /> : null}
          <Field label={t("custom.minScore")} name="minScore" type="number" min={1} max={100} defaultValue={c?.minScore} />
          <Field label={t("custom.minYears")} name="minYears" type="number" min={1} max={50} defaultValue={c?.minYears} />
          <Field label={t("custom.source")} hint={t("custom.sourceHint")} name="source" maxLength={30} dir="ltr" defaultValue={c?.source} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="font-semibold">{t("custom.then")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={t("custom.action")} name="action" value={action} disabled={!ready} onChange={(e) => setAction(e.target.value as CustomRuleAction)}>
            {actions.map((a) => <option key={a} value={a}>{t(`custom.actionNames.${a}`)}</option>)}
          </Select>
          {action === "ADD_TAG" ? <Field label={t("custom.tag")} name="tag" required maxLength={40} dir="auto" defaultValue={rule?.tag ?? ""} /> : null}
          <Select label={t("mode")} name="mode" defaultValue={rule?.mode ?? "SUGGEST"}>
            {(["SUGGEST", "AUTO"] as const).map((m) => <option key={m} value={m}>{t(`modes.${m}`)}</option>)}
          </Select>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t(`custom.actionHints.${action}`)}</p>
      </fieldset>
      <button type="submit" disabled={!ready || pending} className={buttonClass}>{t("save")}</button>
    </form>
  );
}

/** التفعيل بعد رؤية التجربة. version يضمن أن ما يُفعَّل هو ما عُرض */
export function CustomRuleControls({ locale, companyId, id, version, active, current }: { locale: string; companyId: string | null; id: string; version: string; active: boolean; current: number }) {
  const t = useTranslations("Automation");
  const [state, dispatch, pending] = useActionState(setCustomRuleAction, undefined);
  const hidden = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="companyId" value={companyId ?? ""} />
      <input type="hidden" name="ruleId" value={id} />
      <input type="hidden" name="version" value={version} />
    </>
  );
  return (
    <div className="space-y-3">
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      <div className="flex flex-wrap gap-3">
        <form action={dispatch} onSubmit={submit(dispatch)} className="flex flex-wrap gap-3">
          {hidden}
          {active ? (
            <button type="submit" name="change" value="stop" disabled={pending} className={secondaryButtonClass}>{t("custom.stop")}</button>
          ) : (
            <>
              <button type="submit" name="change" value="activateNew" disabled={pending} className={buttonClass}>{t("custom.activateNew")}</button>
              {current ? <button type="submit" name="change" value="activateAll" disabled={pending} className={secondaryButtonClass}>{t("custom.activateAll", { count: current })}</button> : null}
            </>
          )}
        </form>
        <form action={dispatch} onSubmit={submit(dispatch)}>
          {hidden}
          <input type="hidden" name="change" value="archive" />
          <ConfirmButton message={t("custom.archiveConfirm")}>{t("custom.archive")}</ConfirmButton>
        </form>
      </div>
    </div>
  );
}
