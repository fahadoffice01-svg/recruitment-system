import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { secondaryButtonClass } from "@/components/ui";

/** رقم الصفحة من الرابط، وما ليس رقمًا يعني الأولى */
export const pageOf = (value: unknown) => Math.min(Math.max(Math.trunc(Number(value)) || 1, 1), 10_000);

export async function Pagination({ page, pages, href }: { page: number; pages: number; href: (page: number) => string }) {
  // صفحة بعد الأخيرة (رابط قديم بعد نقص النتائج) يبقى فيها طريق للرجوع
  if (pages <= 1 && page === 1) return null;
  const t = await getTranslations("Pipeline");
  return (
    <nav className="flex items-center justify-center gap-3 text-sm" aria-label={t("pagination")}>
      {page > 1 ? <Link href={href(Math.min(page - 1, pages))} className={secondaryButtonClass}>{t("prev")}</Link> : null}
      <span>{t("pageOf", { page, pages })}</span>
      {page < pages ? <Link href={href(page + 1)} className={secondaryButtonClass}>{t("next")}</Link> : null}
    </nav>
  );
}
