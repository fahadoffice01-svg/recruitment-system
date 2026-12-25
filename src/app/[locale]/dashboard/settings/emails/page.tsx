import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { resetEmailTemplateAction } from "@/actions/settings";
import { db } from "@/lib/db";
import { requireGroup } from "@/lib/scope-guard";
import { EMAIL_EVENTS, isCustomizable, type EmailEvent } from "@/lib/email-templates";
import { JOB_APPROVERS } from "@/lib/roles";
import { secondaryButtonClass } from "@/components/ui";
import { TemplateForm } from "@/components/settings/template-form";

/** قوالب البريد: تعديل نص كل رسالة بالعربية والإنجليزية */
export default async function EmailTemplatesPage() {
  const locale = await rootLocale();
  await requireGroup(locale, JOB_APPROVERS);
  const [t, custom] = await Promise.all([getTranslations("Settings"), db.emailTemplate.findMany()]);
  const byEvent = new Map(custom.map((c) => [c.event, c]));

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("emailsTitle")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("emailsIntro")}</p>
      </div>
      {(Object.keys(EMAIL_EVENTS) as EmailEvent[]).filter(isCustomizable).map((event) => {
        const d = EMAIL_EVENTS[event];
        const c = byEvent.get(event);
        return (
          <details key={event} data-event={event} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{t(`events.${event.replace(".", "_")}`)}</span>
              <span className="text-xs text-slate-500">
                {t(`audience.${d.audience}`)}
                {c ? ` · ${t("customized")}` : ""}
              </span>
            </summary>
            <div className="mt-4 space-y-3">
              <p className="text-xs text-slate-500" dir="ltr">
                {t("variables")}: {d.vars.map((v) => `{{${v}}}`).join("  ")}
              </p>
              <TemplateForm
                locale={locale}
                event={event}
                values={{
                  subjectAr: c?.subjectAr ?? d.subjectAr,
                  subjectEn: c?.subjectEn ?? d.subjectEn,
                  bodyAr: c?.bodyAr ?? d.bodyAr,
                  bodyEn: c?.bodyEn ?? d.bodyEn,
                }}
              />
              {c ? (
                <form action={resetEmailTemplateAction}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="event" value={event} />
                  <button type="submit" className={secondaryButtonClass}>{t("reset")}</button>
                </form>
              ) : null}
            </div>
          </details>
        );
      })}
    </div>
  );
}
