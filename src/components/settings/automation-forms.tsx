"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { runNowAction, saveRuleAction } from "@/actions/automation";
import { Field, FormError, buttonClass, secondaryButtonClass } from "@/components/ui";
import { Select } from "@/components/ui-extra";
import type { AutomationMode } from "@/generated/prisma/enums";
import { useReady } from "@/components/use-ready";

/** إرسال يدوي حتى لا تُمسح الحقول بعد الحفظ */
const submit = (dispatch: (formData: FormData) => void) => (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const formData = new FormData(event.currentTarget);
  startTransition(() => dispatch(formData));
};

type RuleValues = { modes: AutomationMode[]; mode: AutomationMode; params: { name: string; value: number; min: number; max: number }[] };

export function RuleForm({
  locale,
  companyId,
  ruleKey,
  modes,
  mode,
  params,
}: {
  locale: string;
  companyId: string | null;
  ruleKey: string;
} & RuleValues) {
  const t = useTranslations("Automation");
  const ready = useReady();
  const [state, dispatch, pending] = useActionState(saveRuleAction, undefined);
  return (
    <form action={dispatch} data-rule={ruleKey} onSubmit={submit(dispatch)} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="companyId" value={companyId ?? ""} />
      <input type="hidden" name="key" value={ruleKey} />
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />
      {state?.ok ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{t("saved")}</p> : null}
      {/* تبدأ الحقول من جديد إن تغيّر المحفوظ، كالرجوع إلى إعداد المجموعة، وتبقى رسالة النجاح */}
      <RuleFields key={JSON.stringify([mode, params])} modes={modes} mode={mode} params={params} />
      <button type="submit" disabled={!ready || pending} className={buttonClass}>{t("save")}</button>
    </form>
  );
}

function RuleFields({ modes, mode: savedMode, params }: RuleValues) {
  const t = useTranslations("Automation");
  const ready = useReady();
  const [mode, setMode] = useState(savedMode);
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Select label={t("mode")} name="mode" value={mode} disabled={!ready} onChange={(e) => setMode(e.target.value as AutomationMode)}>
        {modes.map((m) => (
          <option key={m} value={m}>{t(`modes.${m}`)}</option>
        ))}
      </Select>
      {params.map((p) => {
        // المهلة لا معنى لها إلا في وضع التنفيذ بمهلة، وتُرسل قيمتها مخفية في غيره
        const hidden = p.name === "delayHours" && mode !== "DELAYED";
        return hidden ? (
          <input key={p.name} type="hidden" name={p.name} value={p.value} />
        ) : (
          <Field key={p.name} label={t(`params.${p.name}`)} name={p.name} type="number" required min={p.min} max={p.max} defaultValue={p.value} />
        );
      })}
    </div>
  );
}

export function RunNowForm({ locale }: { locale: string }) {
  const t = useTranslations("Automation");
  const [state, dispatch, pending] = useActionState(runNowAction, undefined);
  return (
    <form action={dispatch} onSubmit={submit(dispatch)} className="flex items-center gap-3">
      <input type="hidden" name="locale" value={locale} />
      <span role="status" className="text-sm">
        {state?.ok ? t("ranNow", { count: state.done ?? 0 }) : state?.error ? t(`errors.${state.error}`) : null}
      </span>
      <button type="submit" disabled={pending} className={secondaryButtonClass}>{t("runNow")}</button>
    </form>
  );
}
