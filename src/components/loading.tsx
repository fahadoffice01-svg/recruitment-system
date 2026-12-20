import { getTranslations } from "next-intl/server";

export async function PageLoading() {
  const t = await getTranslations("Dashboard");
  return (
    <div className="mx-auto max-w-5xl px-6 py-16 text-slate-500">{t("loading")}</div>
  );
}
