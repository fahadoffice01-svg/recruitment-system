import { getTranslations } from "next-intl/server";
import { db } from "@/lib/db";
import { Section } from "@/components/ui-extra";
import { SuggestionsForm } from "./suggestions-form";

/** اقتراحات قواعد الشركة لمرشح واحد، في صفحته */
export async function Suggestions({ locale, applicationId }: { locale: string; applicationId: string }) {
  const [t, runs] = await Promise.all([
    getTranslations("Automation"),
    db.automationRun.findMany({ where: { applicationId, status: "SUGGESTED", customRule: { active: true } }, orderBy: { createdAt: "asc" }, include: { customRule: true } }),
  ]);
  if (!runs.length) return null;
  return (
    <Section title={t("custom.suggestions")}>
      <SuggestionsForm locale={locale} empty={false}>
        <ul className="space-y-2 text-sm">
          {runs.map(({ id, customRule }) => (
            <li key={id} data-suggestion>
              <label className="flex items-start gap-2">
                <input type="checkbox" name="runIds" value={id} defaultChecked className="mt-1" />
                <span>
                  <span className="font-medium">{t(`custom.actions.${customRule!.action}`, { tag: customRule!.tag ?? "" })}</span>
                  <span className="block text-xs text-slate-500" dir="auto">{locale === "ar" ? customRule!.nameAr : customRule!.nameEn}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </SuggestionsForm>
    </Section>
  );
}
