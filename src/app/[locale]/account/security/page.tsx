import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { ChangePasswordForm, EnableMfa, ManageMfa } from "@/components/security-forms";
import { Section } from "@/components/ui-extra";
import { requireAccount } from "@/lib/dal";
import { mfaRequired } from "@/lib/sso-config";

/** أمان الحساب لكل من يدخل بكلمة مرور، والتحقق بخطوتين للموظفين. هي الصفحة الوحيدة المتاحة لمن لزمه تفعيله */
export default async function SecurityPage() {
  const locale = await rootLocale();
  const [user, t] = await Promise.all([requireAccount(locale), getTranslations("Security")]);
  const required = mfaRequired(process.env);
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      {user.mfaPending ? <p role="status" className="rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm dark:border-amber-800 dark:bg-amber-950">{t("mustEnable")}</p> : null}
      {user.hasPassword ? (
        <>
          {user.staff ? (
            <Section title={t("mfaTitle")}>
              {user.mfa.enabled ? <ManageMfa codesLeft={user.mfa.codesLeft} required={required} /> : <EnableMfa />}
            </Section>
          ) : null}
          <Section title={t("passwordTitle")}>
            <ChangePasswordForm />
          </Section>
        </>
      ) : (
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("companyLogin")}</p>
      )}
    </div>
  );
}
