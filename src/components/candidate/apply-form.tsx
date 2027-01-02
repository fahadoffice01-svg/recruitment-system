"use client";

import { startTransition, useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { applyAction } from "@/actions/candidate";
import { FormError, buttonClass, inputClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { PoolField, type PoolChoice } from "@/components/candidate/pool-field";
import { ConsentField, noticeLink, type ShownNotice } from "@/components/privacy/consent-field";
import { useReady } from "@/components/use-ready";

export type ApplyQuestion = {
  id: string;
  text: string;
  type: "YES_NO" | "NUMBER" | "SHORT_TEXT" | "SINGLE_CHOICE";
  options: string[];
};

export function ApplyForm({
  slug,
  source,
  resumes,
  cities,
  questions,
  notice,
  pool,
}: {
  slug: string;
  source: string | null;
  resumes: { id: string; fileName: string }[];
  /** فارغة لوظيفة في مدينة واحدة */
  cities: { value: string; name: string }[];
  questions: ApplyQuestion[];
  notice: ShownNotice;
  pool: PoolChoice[];
}) {
  const t = useTranslations("Apply");
  const locale = useLocale();
  const [state, action, pending] = useActionState(applyAction, undefined);
  const ready = useReady();
  const [resumeChoice, setResumeChoice] = useState(resumes[0]?.id ?? "new");

  return (
    <form
      action={action}
      className="space-y-6"
      // نرسل يدويًا حتى لا تُمسح الإجابات عند ظهور خطأ
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => action(formData));
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={slug} />
      {source ? <input type="hidden" name="source" value={source} /> : null}
      <FormError message={state?.error ? t(`errors.${state.error}`) : undefined} />

      <Section title={t("resume")}>
        {ready ? null : <input type="hidden" name="resumeId" value={resumeChoice} />}
        <div className="space-y-2">
          {resumes.map((r) => (
            <label key={r.id} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="resumeId"
                value={r.id}
                checked={resumeChoice === r.id}
                disabled={!ready}
                onChange={() => setResumeChoice(r.id)}
              />
              <span dir="auto">{t("useSaved", { name: r.fileName })}</span>
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="resumeId"
              value="new"
              checked={resumeChoice === "new"}
              disabled={!ready}
              onChange={() => setResumeChoice("new")}
            />
            {t("uploadNew")}
          </label>
        </div>
        {resumeChoice === "new" ? (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t("file")}</span>
            <input
              type="file"
              name="resume"
              required
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="block text-sm"
            />
          </label>
        ) : null}
      </Section>

      {cities.length ? (
        <Section title={t("cities")}>
          <p className="text-sm text-slate-600 dark:text-slate-400">{t("citiesHint")}</p>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {cities.map((c) => (
              <label key={c.value} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="cities" value={c.value} /> <bdi>{c.name}</bdi>
              </label>
            ))}
          </div>
        </Section>
      ) : null}

      {questions.length > 0 ? (
        <Section title={t("questions")}>
          {questions.map((q) => (
            <div key={q.id} className="space-y-1.5">
              <span className="block text-sm font-medium">{q.text}</span>
              {q.type === "YES_NO" ? (
                <div className="flex gap-6 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="radio" name={`q_${q.id}`} value="yes" required /> {t("yes")}
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name={`q_${q.id}`} value="no" /> {t("no")}
                  </label>
                </div>
              ) : q.type === "SINGLE_CHOICE" ? (
                <select name={`q_${q.id}`} required defaultValue="" className={inputClass}>
                  <option value="" disabled>{t("choose")}</option>
                  {q.options.map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  name={`q_${q.id}`}
                  required
                  type={q.type === "NUMBER" ? "number" : "text"}
                  min={q.type === "NUMBER" ? 0 : undefined}
                  step={q.type === "NUMBER" ? "any" : undefined}
                  maxLength={500}
                  className={inputClass}
                />
              )}
            </div>
          ))}
        </Section>
      ) : null}

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t("coverLetter")}</span>
        <textarea name="coverLetter" maxLength={3000} className={`${inputClass} min-h-28`} />
      </label>

      <ConsentField notice={notice}>{t.rich("consent", { link: noticeLink(notice) })}</ConsentField>

      {pool.length ? (
        <Section title={t("poolTitle")}>
          <PoolField key={pool.map((o) => o.text).join()} options={pool} />
        </Section>
      ) : null}

      <button type="submit" disabled={pending} className={buttonClass}>
        {pending ? t("pending") : t("submit")}
      </button>
    </form>
  );
}
