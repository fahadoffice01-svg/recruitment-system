"use client";

import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname, useRouter } from "@/i18n/navigation";

export function LocaleSwitcher() {
  const t = useTranslations("Header");
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const other = locale === "ar" ? "en" : "ar";

  return (
    <Link
      href={pathname}
      locale={other}
      onClick={(e) => {
        // ما بعد ? يحدد الشركة أو البحث المعروض، فيبقى بعد تغيير اللغة. ونقرة فتح نافذة جديدة تبقى للمتصفح
        if (!window.location.search || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        router.push(`${pathname}${window.location.search}`, { locale: other });
      }}
      className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
    >
      {t("switchLocale")}
    </Link>
  );
}
