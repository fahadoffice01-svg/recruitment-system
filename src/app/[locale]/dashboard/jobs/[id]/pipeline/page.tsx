import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { cityNames } from "@/lib/cities";
import { db } from "@/lib/db";
import { findDuplicates } from "@/lib/duplicates";
import { loadSla } from "@/lib/company-settings";
import { missingMandatory } from "@/lib/requirement-rules";
import { requireRole } from "@/lib/dal";
import { jobScope } from "@/lib/scope";
import { can } from "@/lib/roles";
import { Link } from "@/i18n/navigation";
import { secondaryButtonClass } from "@/components/ui";
import { KanbanBoard, type KanbanCard } from "@/components/pipeline/kanban-board";

export default async function PipelinePage({ params }: PageProps<"/[locale]/dashboard/jobs/[id]/pipeline">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["candidates.view"]);
  const { id } = await params;
  const [t, job] = await Promise.all([
    getTranslations("Pipeline"),
    db.job.findFirst({
      where: { id, ...jobScope(user) },
      select: {
        id: true,
        companyId: true, titleAr: true,
        titleEn: true,
        stages: { orderBy: { order: "asc" }, select: { id: true, nameAr: true, nameEn: true, kind: true, order: true, requirements: { where: { mandatory: true }, select: { id: true, mandatory: true } } } },
        applications: {
          where: { status: { in: ["ACTIVE", "HIRED"] } },
          // وظيفة بلا أوزان تبقى مرتبة بتاريخ التقديم
          orderBy: [{ score: { sort: "desc", nulls: "last" } }, { submittedAt: "asc" }],
          select: {
            id: true,
            stageId: true,
            status: true,
            offer: { select: { status: true } },
            rating: true,
            cities: true,
            score: true,
            profileId: true,
            submittedAt: true,
            stageEnteredAt: true,
            profile: { select: { user: { select: { name: true, email: true } } } },
            tags: { select: { tag: { select: { name: true } } } },
            managerReviews: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true } },
            answers: { where: { passed: false }, select: { id: true } },
            stage: { select: { order: true } },
            requirements: { select: { requirementId: true, status: true } },
            _count: { select: { interviews: true } },
          },
        },
        _count: { select: { applications: { where: { status: { in: ["REJECTED", "WITHDRAWN"] } } }, questions: { where: { weight: { gt: 0 } } } } },
      },
    }),
  ]);
  if (!job) notFound();

  const duplicates = await findDuplicates(user, job.applications.map((a) => a.profileId));

  const ar = locale === "ar";
  const manages = can(user, "candidates.manage");
  const sla = await loadSla(new Date());
  const cards: KanbanCard[] = job.applications.map((a) => ({
    id: a.id,
    stageId: a.stageId ?? job.stages[0]?.id ?? "",
    name: a.profile.user.name ?? a.profile.user.email,
    hired: a.status === "HIRED",
    hireBlock: !can(user, "offers.approve") ? "hireNeedsManager" : a.offer?.status !== "SENT" ? "hireNeedsOffer" : null,
    rating: a.rating,
    score: a.score,
    duplicate: duplicates.has(a.profileId),
    submittedAt: a.submittedAt.toISOString(),
    cities: a.cities.length ? cityNames(a.cities, locale) : null,
    tags: a.tags.map((x) => x.tag.name),
    review: a.status === "ACTIVE" ? (a.managerReviews[0]?.status ?? null) : null,
    failedAnswers: a.answers.length,
    missing: a.status === "ACTIVE" ? missingMandatory(job.stages.filter((s) => s.order <= (a.stage?.order ?? 0)).flatMap((s) => s.requirements), a.requirements).length : 0,
    interviews: a._count.interviews,
    stuckDays: a.status === "ACTIVE" ? sla.stuckDays(a.stageEnteredAt, job.companyId) : null,
  }));

  return (
    <div className="space-y-6 px-6 py-10">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500">{t("title")}</p>
          <h1 className="text-2xl font-bold">{ar ? job.titleAr : job.titleEn}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {manages && job._count.questions ? <Link href={`/dashboard/jobs/${job.id}/shortlist`} className={secondaryButtonClass}>{t("shortlist")}</Link> : null}
          <Link href={`/dashboard/candidates?job=${job.id}&status=REJECTED`} className={secondaryButtonClass}>
            {t("closedCount", { count: job._count.applications })}
          </Link>
          <Link href={`/dashboard/jobs/${job.id}`} className={secondaryButtonClass}>{t("jobDetails")}</Link>
        </div>
      </div>
      <KanbanBoard
        locale={locale}
        stages={job.stages.map((s) => ({ id: s.id, name: ar ? s.nameAr : s.nameEn, kind: s.kind }))}
        cards={cards}
        readOnly={!manages}
      />
    </div>
  );
}
