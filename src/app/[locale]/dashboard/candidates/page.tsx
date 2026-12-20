import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { JOB_EDITORS } from "@/lib/roles";
import { Link } from "@/i18n/navigation";
import { buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import type { Prisma } from "@/generated/prisma/client";
import type { ApplicationStatus } from "@/generated/prisma/enums";

const STATUSES: ApplicationStatus[] = ["ACTIVE", "REJECTED", "WITHDRAWN", "HIRED"];
const PAGE_SIZE = 50;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/** البحث في المرشحين: بالاسم أو البريد أو نص السيرة، مع فلترة بالوظيفة والحالة والوسم والتقييم */
export default async function CandidatesPage({ searchParams }: PageProps<"/[locale]/dashboard/candidates">) {
  const locale = await rootLocale();
  await requireRole(locale, JOB_EDITORS);
  const sp = await searchParams;
  const q = one(sp.q).slice(0, 100);
  const job = one(sp.job);
  const tag = one(sp.tag);
  const status = STATUSES.find((s) => s === one(sp.status));
  const minRating = Math.min(Math.max(Number(one(sp.rating)) || 0, 0), 5);
  const page = Math.max(Number(one(sp.page)) || 1, 1);

  const where: Prisma.ApplicationWhereInput = {
    ...(job ? { jobId: job } : {}),
    ...(status ? { status } : {}),
    ...(tag ? { tags: { some: { tag: { name: tag } } } } : {}),
    ...(minRating ? { rating: { gte: minRating } } : {}),
    ...(q
      ? {
          OR: [
            { profile: { user: { name: { contains: q, mode: "insensitive" } } } },
            { profile: { user: { email: { contains: q, mode: "insensitive" } } } },
            { resume: { extractedText: { contains: q, mode: "insensitive" } } },
            { coverLetter: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [t, tEnums, format, jobs, tags, total, rows] = await Promise.all([
    getTranslations("Pipeline"),
    getTranslations("Enums"),
    getFormatter(),
    db.job.findMany({ orderBy: { updatedAt: "desc" }, select: { id: true, titleAr: true, titleEn: true } }),
    db.tag.findMany({ orderBy: { name: "asc" }, select: { name: true } }),
    db.application.count({ where }),
    db.application.findMany({
      where,
      orderBy: { submittedAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        status: true,
        rating: true,
        submittedAt: true,
        job: { select: { titleAr: true, titleEn: true } },
        stage: { select: { nameAr: true, nameEn: true } },
        profile: { select: { city: true, yearsOfExperience: true, user: { select: { name: true, email: true } } } },
        tags: { select: { tag: { select: { name: true } } } },
      },
    }),
  ]);
  const ar = locale === "ar";
  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const pageHref = (n: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (job) params.set("job", job);
    if (status) params.set("status", status);
    if (tag) params.set("tag", tag);
    if (minRating) params.set("rating", String(minRating));
    params.set("page", String(n));
    return `/dashboard/candidates?${params.toString()}`;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("candidatesTitle")}</h1>

      <form className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-6 dark:border-slate-800" role="search">
        <input name="q" defaultValue={q} placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")} className={`${inputClass} sm:col-span-2`} />
        <select name="job" defaultValue={job} aria-label={t("filterJob")} className={inputClass}>
          <option value="">{t("allJobs")}</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>{ar ? j.titleAr : j.titleEn}</option>
          ))}
        </select>
        <select name="status" defaultValue={status ?? ""} aria-label={t("filterStatus")} className={inputClass}>
          <option value="">{t("allStatuses")}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{tEnums(`ApplicationStatus.${s}`)}</option>
          ))}
        </select>
        <select name="tag" defaultValue={tag} aria-label={t("filterTag")} className={inputClass}>
          <option value="">{t("allTags")}</option>
          {tags.map((x) => (
            <option key={x.name} value={x.name}>{x.name}</option>
          ))}
        </select>
        <div className="flex gap-2">
          <select name="rating" defaultValue={minRating ? String(minRating) : ""} aria-label={t("filterRating")} className={inputClass}>
            <option value="">{t("anyRating")}</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>{t("ratingAtLeast", { n })}</option>
            ))}
          </select>
          <button type="submit" className={buttonClass}>{t("search")}</button>
        </div>
      </form>

      <p className="text-sm text-slate-600 dark:text-slate-400">{t("resultsCount", { count: total })}</p>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700">{t("noResults")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 text-start font-medium">{t("colCandidate")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colJob")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colStage")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("rating")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colDate")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-200 dark:border-slate-800">
                  <td className="px-4 py-3">
                    <Link href={`/dashboard/applications/${r.id}`} className="font-medium hover:underline" dir="auto">
                      {r.profile.user.name ?? r.profile.user.email}
                    </Link>
                    <p className="text-xs text-slate-500">
                      {[r.profile.city, r.profile.yearsOfExperience != null ? t("yearsShort", { n: r.profile.yearsOfExperience }) : null, ...r.tags.map((x) => x.tag.name)]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </td>
                  <td className="px-4 py-3">{ar ? r.job.titleAr : r.job.titleEn}</td>
                  <td className="px-4 py-3">
                    {r.status === "ACTIVE" && r.stage ? (ar ? r.stage.nameAr : r.stage.nameEn) : tEnums(`ApplicationStatus.${r.status}`)}
                  </td>
                  <td className="px-4 py-3 text-amber-500">{r.rating ? "★".repeat(r.rating) : "-"}</td>
                  <td className="px-4 py-3">{format.dateTime(r.submittedAt, { dateStyle: "medium" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 ? (
        <nav className="flex items-center justify-center gap-3 text-sm" aria-label={t("pagination")}>
          {page > 1 ? <Link href={pageHref(page - 1)} className={secondaryButtonClass}>{t("prev")}</Link> : null}
          <span>{t("pageOf", { page, pages })}</span>
          {page < pages ? <Link href={pageHref(page + 1)} className={secondaryButtonClass}>{t("next")}</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}
