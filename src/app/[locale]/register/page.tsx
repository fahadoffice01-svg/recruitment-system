import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { RegisterForm } from "@/components/auth-forms";

export default async function RegisterPage() {
  const t = await getTranslations("Auth");
  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <h1 className="text-2xl font-bold">{t("registerTitle")}</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-400">{t("registerSubtitle")}</p>
      <div className="mt-8">
        <Suspense fallback={null}>
          <RegisterForm />
        </Suspense>
      </div>
    </div>
  );
}
