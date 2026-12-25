import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { deletePolicyAction } from "@/actions/approvals";
import { companyOptions } from "@/lib/companies";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { departmentOptions, staffOptions } from "@/lib/job-admin";
import { PolicyForm } from "@/components/approval-forms";
import { ConfirmButton } from "@/components/confirm-button";
import { Section } from "@/components/ui-extra";

/** سلاسل الاعتماد: لمدير النظام فقط، لأنها تضبط صلاحيات مدير التوظيف نفسه */
export default async function ApprovalPoliciesPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["ADMIN"]);
  const [t, policies, staff] = await Promise.all([
    getTranslations("Approvals"),
    db.approvalPolicy.findMany({
      orderBy: [{ kind: "asc" }, { priority: "asc" }, { createdAt: "asc" }],
      include: { company: { select: { nameAr: true, nameEn: true } }, department: { select: { nameAr: true, nameEn: true } }, steps: { orderBy: { order: "asc" }, include: { user: { select: { id: true, name: true, email: true, isActive: true } } } } },
    }),
    staffOptions(),
  ]);
  const companies = await companyOptions(user, locale);
  const departments = await departmentOptions(user, locale, { withCompany: true, selected: policies.map((p) => p.departmentId) });
  const ar = locale === "ar";

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("policiesTitle")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("policiesIntro")}</p>
      </div>
      {policies.map((p) => {
        // معتمد عُطّل حسابه يبقى ظاهرًا حتى يستبدله المدير
        const inactive = p.steps.flatMap((s) => (s.user && !s.user.isActive ? [{ id: s.user.id, name: t("inactiveUser", { name: s.user.name ?? s.user.email }) }] : []));
        const scope = p.department ?? p.company;
        return (
          <details key={p.id} data-policy={p.id} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
            <summary className="cursor-pointer">
              <span className="font-semibold">{ar ? p.nameAr : p.nameEn}</span>
              <span className="ms-2 text-xs text-slate-500">{t(`kinds.${p.kind}`)} · {t("priorityN", { n: p.priority })}{scope ? ` · ${ar ? scope.nameAr : scope.nameEn}` : ""}</span>
              <span className="mt-1 block text-sm text-slate-600 dark:text-slate-400">
                {p.steps.map((s) => (s.user ? (s.user.name ?? s.user.email) : t(`types.${s.type}`))).join(ar ? " ← " : " → ")}
              </span>
            </summary>
            <div className="mt-4 space-y-4">
              <PolicyForm
                key={p.updatedAt.toISOString()}
                locale={locale}
                companies={companies}
                departments={departments}
                staff={[...staff, ...inactive]}
                initial={{
                  id: p.id,
                  version: p.updatedAt.toISOString(),
                  kind: p.kind,
                  nameAr: p.nameAr,
                  nameEn: p.nameEn,
                  priority: p.priority,
                  companyId: p.companyId ?? "",
                  departmentId: p.departmentId ?? "",
                  minSalary: p.minSalary?.toString() ?? "",
                  minOpenings: p.minOpenings?.toString() ?? "",
                  aboveRange: p.aboveRange,
                  steps: p.steps.map((s) => ({ type: s.type, userId: s.userId })),
                }}
              />
              <form action={deletePolicyAction}>
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="policyId" value={p.id} />
                <ConfirmButton message={t("deleteConfirm")}>{t("deletePolicy")}</ConfirmButton>
              </form>
            </div>
          </details>
        );
      })}
      <Section title={t("newPolicy")}>
        <PolicyForm
          key={policies.length}
          locale={locale}
          companies={companies}
          departments={departments}
          staff={staff}
          initial={{ kind: "JOB", nameAr: "", nameEn: "", priority: 10, companyId: "", departmentId: "", minSalary: "", minOpenings: "", aboveRange: false, steps: [{ type: "HIRING_MANAGER", userId: null }, { type: "HR_MANAGER", userId: null }] }}
        />
      </Section>
    </div>
  );
}
