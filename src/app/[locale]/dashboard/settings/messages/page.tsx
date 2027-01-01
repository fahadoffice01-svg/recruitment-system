import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { addSuggestedMessagesAction, deleteMessageTemplateAction } from "@/actions/settings";
import { ConfirmButton } from "@/components/confirm-button";
import { MessageTemplateForm } from "@/components/settings/message-template-form";
import { ScopeBadge, SettingsScope } from "@/components/settings/scope";
import { secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { MESSAGE_VARS } from "@/lib/message-rules";
import { messageTemplates } from "@/lib/messages";
import { settingsPage } from "@/lib/scope-guard";

/** قوالب رسائل المرشحين: نصوص تُدرج عند المراسلة وتُعدّل قبل الإرسال. الشركة تستخدم قوالب المجموعة وتضيف قوالبها */
export default async function MessageTemplatesPage({ searchParams }: PageProps<"/[locale]/dashboard/settings/messages">) {
  const locale = await rootLocale();
  const { companyId, companies, tabs } = await settingsPage(locale, ["settings.manage"], searchParams);
  const [t, templates] = await Promise.all([getTranslations("Settings"), messageTemplates(companyId)]);
  const ar = locale === "ar";

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("messagesTitle")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("messagesIntro")}</p>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("messagesVars", Object.fromEntries(MESSAGE_VARS.map((v) => [v, `{{${v}}}`])))}</p>
        <SettingsScope path="/dashboard/settings/messages" tabs={tabs} companies={companies} companyId={companyId} />
      </div>
      {templates.length ? null : (
        <form action={addSuggestedMessagesAction} className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-slate-300 p-6 dark:border-slate-700">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="companyId" value={companyId ?? ""} />
          <p className="text-sm text-slate-600 dark:text-slate-400">{t("messagesEmpty")}</p>
          <button type="submit" className={secondaryButtonClass}>{t("messagesSuggest")}</button>
        </form>
      )}
      {templates.map((tpl) => {
        const editable = tpl.companyId === companyId;
        return (
          <details key={`${companyId}-${tpl.id}`} data-message-template={tpl.id} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
            <summary className="cursor-pointer">
              <span className="font-semibold">{ar ? tpl.nameAr : tpl.nameEn}</span> <ScopeBadge companyId={companyId} own={editable} />
              <span className="mt-1 line-clamp-1 text-sm text-slate-600 dark:text-slate-400">{ar ? tpl.bodyAr : tpl.bodyEn}</span>
            </summary>
            <div className="mt-4 space-y-4">
              {editable ? (
                <>
                  <MessageTemplateForm locale={locale} companyId={companyId} template={{ id: tpl.id, version: tpl.updatedAt.toISOString(), nameAr: tpl.nameAr, nameEn: tpl.nameEn, bodyAr: tpl.bodyAr, bodyEn: tpl.bodyEn }} />
                  <form action={deleteMessageTemplateAction} className="border-t border-slate-200 pt-4 dark:border-slate-800">
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="companyId" value={companyId ?? ""} />
                    <input type="hidden" name="templateId" value={tpl.id} />
                    <ConfirmButton message={t("messageDeleteConfirm", { name: ar ? tpl.nameAr : tpl.nameEn })}>{t("messageDelete")}</ConfirmButton>
                  </form>
                </>
              ) : (
                <>
                  <p className="whitespace-pre-line text-sm">{ar ? tpl.bodyAr : tpl.bodyEn}</p>
                  <p className="text-sm text-slate-600 dark:text-slate-400">{t("messageGroup")}</p>
                </>
              )}
            </div>
          </details>
        );
      })}
      <Section title={t("messageNew")}>
        <MessageTemplateForm key={companyId} locale={locale} companyId={companyId} />
      </Section>
    </div>
  );
}
