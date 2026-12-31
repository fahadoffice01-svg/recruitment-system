import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { CityFilter } from "@/components/city-field";
import { TalentInviteForm } from "@/components/pipeline/talent-invite";
import { buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { Link } from "@/i18n/navigation";
import { canonicalCity, cityName, cityWhere, jobCities } from "@/lib/cities";
import { logActivity } from "@/lib/activity";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { applicationScope, jobScope } from "@/lib/scope";
import { findFit, fitSelect } from "@/lib/talent-match";
import { INVITE_GAP_DAYS, invitableJob, liveConsent, poolCompanies, pooledWhere } from "@/lib/talent-pool";
import type { Prisma } from "@/generated/prisma/client";

const PAGE_SIZE = 25;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/**
 * من وافقوا على وظائف قادمة، ضمن نطاق الموظف. لا يعرض بريدًا ولا جوالًا ولا تقييمًا ولا سبب رفض،
 * والتواصل بدعوة من النظام. وكل عرض يُسجل بمن ظهر فيه.
 */
export default async function TalentPoolPage({ searchParams }: PageProps<"/[locale]/dashboard/talent-pool">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["candidates.manage"]);
  const [sp, t, format, companies] = await Promise.all([searchParams, getTranslations("TalentPool"), getFormatter(), poolCompanies(user)]);
  await connection();
  const ar = locale === "ar";
  if (!companies.length) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-6 py-12">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700 dark:text-slate-400">{t("off")}</p>
      </div>
    );
  }

  const now = new Date();
  const q = one(sp.q).slice(0, 100);
  const city = one(sp.city).slice(0, 100);
  const tag = one(sp.tag).slice(0, 100);
  const years = Math.min(Math.max(Math.trunc(Number(one(sp.years))) || 0, 0), 60);
  const page = Math.min(Math.max(Math.trunc(Number(one(sp.page))) || 1, 1), 10_000);
  const jobs = await db.job.findMany({
    where: { AND: [jobScope(user), invitableJob()] },
    orderBy: { publishedAt: "desc" },
    select: fitSelect,
  });
  const job = jobs.find((j) => j.id === one(sp.job));
  // من يناسب الوظيفة المختارة، بالقاعدة نفسها التي يُحسب بها العدد عند النشر
  const wantsFit = one(sp.fit) === "1";
  const fit = wantsFit ? job : undefined;
  const fits = fit ? await findFit(fit, now) : null;
  const contains = (value: string) => ({ contains: value, mode: "insensitive" as const });
  // المسمى والوسم من طلبات ضمن نطاق الموظف فقط
  const scoped = applicationScope(user);
  const where: Prisma.CandidateProfileWhereInput = {
    AND: [
      pooledWhere(job ? [job.companyId] : companies, now),
      // وظيفة أُغلقت بعد وصول الرسالة: لا تُعرض أسماء الجميع بدل قائمتها
      wantsFit ? { id: { in: [...(fits?.keys() ?? [])] } } : {},
      city ? cityWhere(city) : {},
      years ? { yearsOfExperience: { gte: years } } : {},
      tag ? { applications: { some: { AND: [scoped, { tags: { some: { tag: { name: tag } } } }] } } } : {},
      q
        ? {
            OR: [
              { user: { name: contains(q) } },
              { resumes: { some: { extractedText: contains(q) } } },
              { applications: { some: { AND: [scoped, { job: { OR: [{ titleAr: contains(q) }, { titleEn: contains(q) }] } }] } } },
            ],
          }
        : {},
    ],
  };
  const gap = new Date(now.getTime() - INVITE_GAP_DAYS * 24 * 3600 * 1000);
  const [total, tags, rows] = await Promise.all([
    db.candidateProfile.count({ where }),
    db.tag.findMany({ where: { applications: { some: { application: { AND: [scoped, { profile: pooledWhere(companies, now) }] } } } }, orderBy: { name: "asc" }, select: { name: true } }),
    db.candidateProfile.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        city: true,
        yearsOfExperience: true,
        user: { select: { name: true } },
        resumes: { orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true } },
        applications: { where: scoped, orderBy: { submittedAt: "desc" }, select: { jobId: true, job: { select: { titleAr: true, titleEn: true } } } },
        talentConsents: { where: { ...liveConsent(now), companyIds: { hasSome: job ? [job.companyId] : companies } }, orderBy: { expiresAt: "desc" }, select: { expiresAt: true } },
        talentInvites: { where: { OR: [{ createdAt: { gt: gap } }, ...(job ? [{ jobId: job.id }] : [])] }, orderBy: { createdAt: "desc" }, select: { jobId: true, createdAt: true } },
      },
    }),
  ]);
  if (rows.length) {
    await logActivity({ actorId: user.id, action: "talent_pool.viewed", entityType: "TalentPool", entityId: user.companyId ?? "group", metadata: { profiles: rows.map((r) => r.id), ...(job ? { jobId: job.id } : {}) } });
  }

  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const pageHref = (n: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ q, city, tag, years: years ? String(years) : "", job: job?.id ?? "", fit: fit ? "1" : "" })) if (value) params.set(key, value);
    params.set("page", String(n));
    return `/dashboard/talent-pool?${params.toString()}`;
  };
  const day = (d: Date) => format.dateTime(d, { dateStyle: "medium" });

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("staffIntro", { days: INVITE_GAP_DAYS })}</p>
      </div>

      <form className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-6 dark:border-slate-800" role="search">
        <input name="q" defaultValue={q} placeholder={t("search")} aria-label={t("search")} className={`${inputClass} sm:col-span-2`} />
        <CityFilter label={t("city")} defaultValue={city} />
        <input name="years" type="number" min={0} max={60} defaultValue={years || ""} placeholder={t("minYears")} aria-label={t("minYears")} className={inputClass} />
        <select name="tag" defaultValue={tag} aria-label={t("allTags")} className={inputClass}>
          <option value="">{t("allTags")}</option>
          {tags.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
        </select>
        <button type="submit" className={buttonClass}>{t("find")}</button>
        <label className="space-y-1.5 text-sm sm:col-span-3">
          <span className="font-medium">{t("inviteFor")}</span>
          <select name="job" defaultValue={job?.id ?? ""} className={inputClass}>
            <option value="">{t("chooseJob")}</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{ar ? j.titleAr : j.titleEn}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-3 sm:self-end sm:pb-2">
          <input type="checkbox" name="fit" value="1" defaultChecked={wantsFit} />
          {t("fitOnly")}
        </label>
      </form>

      {fit ? (
        <p data-fit-rule className="text-sm text-slate-600 dark:text-slate-400">
          {t("fitRule")} {fit.minExperience ? t("fitExperience", { years: fit.minExperience }) : ""} {t("fitLimits")}
        </p>
      ) : null}

      <p className="text-sm text-slate-600 dark:text-slate-400">{t("count", { count: total })}</p>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700 dark:text-slate-400">{t(fit ? "fitEmpty" : !wantsFit ? "empty" : one(sp.job) ? "fitClosed" : "fitNoJob")}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const titles = [...new Set(r.applications.map((a) => (ar ? a.job.titleAr : a.job.titleEn)))];
            const applied = !!job && r.applications.some((a) => a.jobId === job.id);
            const invited = !!job && r.talentInvites.find((i) => i.jobId === job.id);
            const recent = r.talentInvites.find((i) => i.createdAt > gap);
            return (
              <li key={r.id} data-talent={r.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 p-5 text-sm dark:border-slate-800">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold" dir="auto">{r.user.name ?? t("noName")}</p>
                  <p className="text-slate-600 dark:text-slate-400">
                    {r.city ? <><bdi>{cityName(r.city, locale)}</bdi>{job && jobCities(job).includes(canonicalCity(r.city)) ? ` (${t("jobCity")})` : ""} · </> : null}
                    {[r.yearsOfExperience != null ? t("years", { count: r.yearsOfExperience }) : null, t("until", { date: day(r.talentConsents[0]?.expiresAt ?? now) })].filter(Boolean).join(" · ")}
                  </p>
                  {fit ? (
                    <p data-fit className="text-slate-700 dark:text-slate-300">
                      {t("fitBecause", {
                        reasons: format.list([
                          ...(fits?.get(r.id)?.applied ? [t("fitReasons.applied")] : []),
                          ...(fits?.get(r.id)?.resume ? [t("fitReasons.resume")] : []),
                          ...(fit.minExperience ? [t(r.yearsOfExperience == null ? "fitReasons.unknown" : "fitReasons.experience")] : []),
                        ]),
                      })}
                    </p>
                  ) : null}
                  {titles.length ? <p className="text-slate-600 dark:text-slate-400">{t("appliedTo", { jobs: format.list(titles.slice(0, 5)) })}</p> : null}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {r.resumes[0] ? <a href={`/api/resumes/${r.resumes[0].id}`} className={secondaryButtonClass}>{t("resume", { date: day(r.resumes[0].createdAt) })}</a> : <span className="text-slate-500">{t("noResume")}</span>}
                  {!job ? null : applied ? (
                    <span className="text-slate-500">{t("alreadyApplied")}</span>
                  ) : invited ? (
                    <span role="status" className="text-green-700 dark:text-green-400">{t("invitedOn", { date: day(invited.createdAt) })}</span>
                  ) : recent ? (
                    <span className="text-slate-500">{t("inviteAfter", { date: day(new Date(recent.createdAt.getTime() + INVITE_GAP_DAYS * 24 * 3600 * 1000)) })}</span>
                  ) : (
                    <TalentInviteForm key={job.id} profileId={r.id} jobId={job.id} />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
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
