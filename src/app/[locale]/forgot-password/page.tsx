import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { ForgotPasswordForm } from "@/components/auth-forms";

export default async function ForgotPasswordPage() {
  const t = await getTranslations("Auth");
  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <h1 className="text-2xl font-bold">{t("forgotTitle")}</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-400">{t("forgotSubtitle")}</p>
      <div className="mt-8">
        <Suspense fallback={null}>
          <ForgotPasswordForm />
        </Suspense>
      </div>
    </div>
  );
}
