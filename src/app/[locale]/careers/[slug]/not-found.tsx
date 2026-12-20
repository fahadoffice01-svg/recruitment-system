import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

export default async function JobNotFound() {
  const t = await getTranslations("Careers");
  return (
    <div className="mx-auto max-w-3xl px-6 py-24 text-center">
      <h1 className="text-2xl font-bold">{t("notFoundTitle")}</h1>
      <Link href="/careers" className="mt-6 inline-block underline">{t("back")}</Link>
    </div>
  );
}
