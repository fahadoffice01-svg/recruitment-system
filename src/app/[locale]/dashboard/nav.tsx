import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { getCurrentUser } from "@/lib/dal";
import { db } from "@/lib/db";
import { JOB_VIEWERS, allows, can } from "@/lib/roles";

/** روابط لوحة التحكم حسب الدور */
export async function DashboardNav() {
  const [user, t] = await Promise.all([getCurrentUser(), getTranslations("Dashboard.nav")]);
  if (!user) return null;

  const items: { href: string; label: string }[] = [
    { href: "/dashboard", label: t("overview") },
  ];
  items.push({ href: "/dashboard/requisitions", label: t("requisitions") });
  if (allows(user, JOB_VIEWERS)) items.push({ href: "/dashboard/jobs", label: t("jobs") });
  if (can(user, "candidates.view")) items.push({ href: "/dashboard/candidates", label: t("candidates") });
  items.push({ href: "/dashboard/interviews", label: t("interviews") });
  items.push({ href: "/dashboard/availability", label: t("availability") });
  // لمن هو مدير مباشر لوظيفة
  if (await db.job.findFirst({ where: { hiringManagerId: user.id, status: { not: "REQUESTED" } }, select: { id: true } })) items.push({ href: "/dashboard/reviews", label: t("reviews") });
  items.push({ href: "/dashboard/approvals", label: t("approvals") });
  if (can(user, "reports.view")) items.push({ href: "/dashboard/reports", label: t("reports") });
  if (can(user, "settings.manage")) {
    items.push({ href: "/dashboard/departments", label: t("departments") });
    items.push({ href: "/dashboard/settings/stages", label: t("stages") });
    items.push({ href: "/dashboard/settings/automation", label: t("automation") });
    items.push({ href: "/dashboard/settings/emails", label: t("emails") });
    items.push({ href: "/dashboard/settings/messages", label: t("messageTemplates") });
  }
  if (user.role === "ADMIN") {
    items.push({ href: "/dashboard/settings/approvals", label: t("approvalPolicies") });
    items.push({ href: "/dashboard/companies", label: t("companies") });
    items.push({ href: "/dashboard/users", label: t("users") });
    items.push({ href: "/dashboard/roles", label: t("roles") });
    items.push({ href: "/dashboard/settings/privacy", label: t("privacy") });
    items.push({ href: "/dashboard/data-requests", label: t("dataRequests") });
    items.push({ href: "/dashboard/integrations", label: t("integrations") });
    items.push({ href: "/dashboard/system", label: t("system") });
  }

  items.push({ href: "/account/security", label: t("security") });

  return (
    <nav className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {items.map((item) => (
        <Link key={item.href} href={item.href} className="whitespace-nowrap text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
