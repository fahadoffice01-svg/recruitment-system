import { Suspense } from "react";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { LoginForm, SsoLogin } from "@/components/auth-forms";
import { ssoConfig } from "@/lib/sso";
import { ssoRequired } from "@/lib/sso-config";

/** إعداد الدخول الموحد يُقرأ عند الطلب لا عند البناء، فالصورة نفسها تعمل لكل شركة */
async function StaffSso() {
  await io();
  const required = ssoRequired(process.env);
  if (ssoConfig) return <SsoLogin required={required} />;
  if (!required) return null;
  const t = await getTranslations("Auth");
  return <p className="mt-8 border-t border-slate-200 pt-8 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">{t("ssoMisconfigured")}</p>;
}

export default async function LoginPage() {
  const t = await getTranslations("Auth");
  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <h1 className="text-2xl font-bold">{t("loginTitle")}</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-400">{t("loginSubtitle")}</p>
      <div className="mt-8">
        <Suspense fallback={null}>
          <LoginForm />
          <StaffSso />
        </Suspense>
      </div>
    </div>
  );
}
