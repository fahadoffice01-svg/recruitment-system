import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { cityName, cityNames, jobCities } from "@/lib/cities";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { applicationScope, jobScope } from "@/lib/scope";
import { Link } from "@/i18n/navigation";
import { CityFilter } from "@/components/city-field";
import { buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { BulkForm } from "@/components/pipeline/bulk-form";
import { REJECTION_REASONS } from "@/lib/pipeline";
import { APPLICATION_STATUSES, candidateFilter, candidateWhere, filterEntries } from "@/lib/candidate-filter";
import { CANDIDATE_QUEUES } from "@/lib/overview";
import { can } from "@/lib/roles";
import { loadSla } from "@/lib/company-settings";

const PAGE_SIZE = 50;

/** البحث في المرشحين: بالاسم أو البريد أو نص السيرة، مع فلترة بالوظيفة والحالة والوسم والتقييم */
export default async function CandidatesPage({ searchParams }: PageProps<"/[locale]/dashboard/candidates">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["candidates.view"]);
  const sp = await searchParams;
  const raw = candidateFilter((key) => sp[key]);
  const chosen = raw.job ? await db.job.findFirst({ where: { id: raw.job, ...jobScope(user) }, select: { location: true, otherLocations: true } }) : null;
  const sites = chosen && chosen.otherLocations.length ? jobCities(chosen) : [];
  // اختيار بقي من وظيفة أخرى لا يفرغ النتائج
  const filter = { ...raw, site: sites.includes(raw.site) ? raw.site : "" };
  const { q, job, status, tag, city, rating: minRating, queue } = filter;
  const now = new Date();
  const page = Math.max(Number(sp.page) || 1, 1);
  const sla = await loadSla(now);
  const where = candidateWhere(user, filter, now, sla);

  const [t, tEnums, format, jobs, tags, stages, total, rows] = await Promise.all([
    getTranslations("Pipeline"),
    getTranslations("Enums"),
    getFormatter(),
    db.job.findMany({ where: jobScope(user), orderBy: { updatedAt: "desc" }, select: { id: true, titleAr: true, titleEn: true } }),
    db.tag.findMany({ where: user.companyId ? { applications: { some: { application: applicationScope(user) } } } : {}, orderBy: { name: "asc" }, select: { name: true } }),
    job
      ? db.pipelineStage.findMany({ where: { jobId: job, job: jobScope(user), kind: { not: "HIRED" } }, orderBy: { order: "asc" }, select: { id: true, nameAr: true, nameEn: true } })
      : [],
    db.application.count({ where }),
    db.application.findMany({
      where,
      orderBy: queue === "stuck"
        ? { stageEnteredAt: "asc" }
        : // النقاط تُقارن داخل الوظيفة نفسها فقط
          [...(job ? [{ score: { sort: "desc", nulls: "last" } } as const] : []), { submittedAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        status: true,
        rating: true,
        cities: true,
        score: true,
        submittedAt: true,
        stageEnteredAt: true,
        job: { select: { companyId: true, titleAr: true, titleEn: true } },
        stage: { select: { nameAr: true, nameEn: true } },
        profile: { select: { city: true, yearsOfExperience: true, user: { select: { name: true, email: true } } } },
        tags: { select: { tag: { select: { name: true } } } },
      },
    }),
  ]);
  const ar = locale === "ar";
  const scored = !!job && rows.some((r) => r.score != null);
  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const pageHref = (n: number) => {
    const params = new URLSearchParams([...filterEntries(filter), ["page", String(n)]]);
    return `/dashboard/candidates?${params.toString()}`;
  };

  const manages = can(user, "candidates.manage");
  const table = rows.length === 0 ? (
    <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700">{t("noResults")}</p>
  ) : (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-400">
          <tr>
            {manages ? <th className="w-10 px-4 py-3"><input type="checkbox" data-select-all aria-label={t("bulkSelectAll")} /></th> : null}
            <th className="px-4 py-3 text-start font-medium">{t("colCandidate")}</th>
            <th className="px-4 py-3 text-start font-medium">{t("colJob")}</th>
            <th className="px-4 py-3 text-start font-medium">{t("colStage")}</th>
            {scored ? <th className="px-4 py-3 text-start font-medium">{t("score")}</th> : null}
            <th className="px-4 py-3 text-start font-medium">{t("rating")}</th>
            <th className="px-4 py-3 text-start font-medium">{t("colDate")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => ({ ...r, stuckDays: r.status === "ACTIVE" ? sla.stuckDays(r.stageEnteredAt, r.job.companyId) : null })).map((r) => (
            <tr key={r.id} className="border-t border-slate-200 dark:border-slate-800">
              {manages ? <td className="px-4 py-3">
                <input type="checkbox" name="ids" value={r.id} aria-label={t("bulkSelectOne", { name: r.profile.user.name ?? r.profile.user.email })} />
              </td> : null}
              <td className="px-4 py-3">
                <Link href={`/dashboard/applications/${r.id}`} className="font-medium hover:underline" dir="auto">
                  {r.profile.user.name ?? r.profile.user.email}
                </Link>
                <p className="text-xs text-slate-500">
                  {[cityName(r.profile.city, locale), r.profile.yearsOfExperience != null ? t("yearsShort", { n: r.profile.yearsOfExperience }) : null, r.cities.length ? t("accepts", { cities: cityNames(r.cities, locale) }) : null, ...r.tags.map((x) => x.tag.name)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </td>
              <td className="px-4 py-3">{ar ? r.job.titleAr : r.job.titleEn}</td>
              <td className="px-4 py-3">
                {r.status === "ACTIVE" && r.stage ? (ar ? r.stage.nameAr : r.stage.nameEn) : tEnums(`ApplicationStatus.${r.status}`)}
                {r.stuckDays !== null ? (
                  <span className="ms-2 rounded bg-red-50 px-1.5 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">
                    {t("stuckFor", { count: r.stuckDays })}
                  </span>
                ) : null}
              </td>
              {scored ? <td className="px-4 py-3" data-score>{r.score ?? "-"}</td> : null}
              <td className="px-4 py-3 text-amber-500">{r.rating ? "★".repeat(r.rating) : "-"}</td>
              <td className="px-4 py-3">{format.dateTime(r.submittedAt, { dateStyle: "medium" })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-bold">{t("candidatesTitle")}</h1>
        {manages ? <Link href="/dashboard/talent-pool" className={secondaryButtonClass}>{t("talentPool")}</Link> : null}
      </div>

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
          {APPLICATION_STATUSES.map((s) => (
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
        <CityFilter label={t("filterCity")} defaultValue={city} />
        {sites.length ? (
          <select name="site" defaultValue={filter.site} aria-label={t("filterSite")} className={inputClass}>
            <option value="">{t("anySite")}</option>
            {sites.map((c) => <option key={c} value={c}>{t("siteAccepted", { city: cityName(c, locale) })}</option>)}
          </select>
        ) : null}
        <select name="queue" defaultValue={queue ?? ""} aria-label={t("filterQueue")} className={`${inputClass} sm:col-span-2`}>
          <option value="">{t("allQueues")}</option>
          {CANDIDATE_QUEUES.map((x) => (
            <option key={x} value={x}>{t(`queues.${x}`)}</option>
          ))}
        </select>
      </form>

      <p className="text-sm text-slate-600 dark:text-slate-400">{t("resultsCount", { count: total })}</p>
      {sp.export === "limit" ? <p role="alert" className="text-sm text-red-600">{t("exportLimit")}</p> : null}
      {total && can(user, "candidates.export") ? (
        <details data-export className="rounded-xl border border-slate-200 p-4 text-sm dark:border-slate-800">
          <summary className="cursor-pointer font-medium">{t("export")}</summary>
          <form action="/api/exports/candidates" className="mt-3 space-y-3">
            {[...filterEntries(filter), ["locale", locale]].map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
            <p className="text-slate-600 dark:text-slate-400">{t("exportHint")}</p>
            <label className="flex items-center gap-2"><input type="checkbox" name="contact" />{t("exportContact")}</label>
            <button type="submit" className={secondaryButtonClass}>{t("exportDownload")}</button>
          </form>
        </details>
      ) : null}

      {manages ? <BulkForm key={pageHref(page)} locale={locale} empty={rows.length === 0} reasons={REJECTION_REASONS} stages={stages.map((s) => ({ id: s.id, name: ar ? s.nameAr : s.nameEn }))}>{table}</BulkForm> : table}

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
