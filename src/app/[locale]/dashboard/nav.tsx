import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { getCurrentUser } from "@/lib/dal";

/** روابط لوحة التحكم حسب الدور */
export async function DashboardNav() {
  const [user, t] = await Promise.all([getCurrentUser(), getTranslations("Dashboard.nav")]);
  if (!user) return null;

  const items: { href: string; label: string }[] = [
    { href: "/dashboard", label: t("overview") },
  ];
  if (user.role === "ADMIN") items.push({ href: "/dashboard/users", label: t("users") });

  return (
    <nav className="flex gap-4 text-sm">
      {items.map((item) => (
        <Link key={item.href} href={item.href} className="text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
