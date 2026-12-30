import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { ShortlistForm } from "@/components/pipeline/shortlist-form";
import { inputClass, secondaryButtonClass } from "@/components/ui";
import { cityName } from "@/lib/cities";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { jobScope } from "@/lib/scope";
import { findDuplicates } from "@/lib/duplicates";
import { MAX_SHORTLIST, proposeShortlist, shortlistStages } from "@/lib/shortlist";
import { can } from "@/lib/roles";
import { Link } from "@/i18n/navigation";

const DEFAULT_TOP = 10;

function whole(value: string | string[] | undefined, fallback: number, min: number, max: number) {
  const raw = Array.isArray(value) ? value[0] : value;
  const n = raw?.trim() ? Math.trunc(Number(raw)) : NaN;
  return Number.isNaN(n) ? fallback : Math.min(Math.max(n, min), max);
}

/** القائمة المختصرة: يقترح النظام أعلى الطلبات نقاطًا، ويؤكدها الأخصائي */
export default async function ShortlistPage({ params, searchParams }: PageProps<"/[locale]/dashboard/jobs/[id]/shortlist">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, ["candidates.manage"]);
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const top = whole(sp.top, DEFAULT_TOP, 1, MAX_SHORTLIST);
  const min = whole(sp.min, 0, 0, 100);

  const [t, format, job] = await Promise.all([
    getTranslations("Pipeline"),
    getFormatter(),
    db.job.findFirst({
      where: { id, ...jobScope(user) },
      select: {
        id: true,
        titleAr: true,
        titleEn: true,
        hiringManager: { select: { name: true, email: true, isActive: true } },
        stages: { orderBy: { order: "asc" }, select: { id: true, nameAr: true, nameEn: true, kind: true } },
        _count: { select: { questions: { where: { weight: { gt: 0 } } } } },
      },
    }),
  ]);
  if (!job) notFound();
  const { first, next } = shortlistStages(job.stages);
  const weighted = job._count.questions > 0;
  const ready = weighted && first && next;
  const waiting = ready
    ? await db.application.findMany({
        where: { jobId: id, status: "ACTIVE", stageId: first.id, score: { not: null } },
        orderBy: [{ score: "desc" }, { submittedAt: "asc" }],
        take: MAX_SHORTLIST,
        select: { id: true, score: true, submittedAt: true, profileId: true, managerReviews: { where: { isLatest: true }, select: { status: true } }, profile: { select: { city: true, yearsOfExperience: true, user: { select: { name: true, email: true } } } } },
      })
    : [];
  const list = proposeShortlist(waiting, { top, min });
  const lowest = list.at(-1)?.score;
  // متساوون مع آخر القائمة لم تتسع لهم: الأسئلة لا تكفي للتفريق بينهم
  const tied =
    list.length === MAX_SHORTLIST && lowest != null
      ? await db.application.count({ where: { jobId: id, status: "ACTIVE", stageId: first!.id, score: lowest } }) - list.filter((a) => a.score === lowest).length
      : 0;
  const duplicates = await findDuplicates(user, list.map((a) => a.profileId));

  const ar = locale === "ar";
  const manager = job.hiringManager?.isActive ? (job.hiringManager.name ?? job.hiringManager.email) : null;
  const stageName = next ? (ar ? next.nameAr : next.nameEn) : "";

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500">{ar ? job.titleAr : job.titleEn}</p>
          <h1 className="text-2xl font-bold">{t("shortlist")}</h1>
        </div>
        <Link href={`/dashboard/jobs/${job.id}/pipeline`} className={secondaryButtonClass}>{t("backToPipeline")}</Link>
      </div>

      {!ready ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700 dark:text-slate-400">
          {t(weighted ? "shortlistNoStage" : "shortlistNoWeights")}{" "}
          {weighted || !can(user, "jobs.edit") ? null : <Link href={`/dashboard/jobs/${job.id}/edit`} className="underline">{t("shortlistSetWeights")}</Link>}
        </p>
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-3">
            <label className="space-y-1.5 text-sm">
              <span className="block font-medium">{t("shortlistTop")}</span>
              <input type="number" name="top" min={1} max={MAX_SHORTLIST} defaultValue={top} className={`${inputClass} !w-28`} />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="block font-medium">{t("shortlistMin")}</span>
              <input type="number" name="min" min={0} max={100} defaultValue={min} className={`${inputClass} !w-28`} />
            </label>
            <button type="submit" className={secondaryButtonClass}>{t("shortlistPropose")}</button>
          </form>
          <ShortlistForm
            locale={locale}
            jobId={job.id}
            empty={list.length === 0}
            effect={manager ? t("shortlistEffect", { stage: stageName, manager }) : t("shortlistEffectNoManager", { stage: stageName })}
          >
            {tied > 0 ? (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                {t("shortlistTied", { count: tied, score: lowest!, max: MAX_SHORTLIST })}
              </p>
            ) : null}
            {list.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700 dark:text-slate-400">{t("shortlistEmpty")}</p>
            ) : (
              <ol className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {list.map((a) => {
                  const review = a.managerReviews[0]?.status;
                  const name = a.profile.user.name ?? a.profile.user.email;
                  return (
                    <li key={a.id} data-shortlist={a.id} className="flex items-center gap-4 p-4 text-sm">
                      <input type="checkbox" name="ids" value={a.id} defaultChecked={review !== "DECLINED"} aria-label={t("bulkSelectOne", { name })} />
                      <div className="flex-1">
                        <Link href={`/dashboard/applications/${a.id}`} className="font-medium hover:underline" dir="auto">{name}</Link>
                        <p className="text-xs text-slate-500">
                          {[cityName(a.profile.city, locale), a.profile.yearsOfExperience != null ? t("yearsShort", { n: a.profile.yearsOfExperience }) : null, format.dateTime(a.submittedAt, { dateStyle: "medium" })].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      {review ? <span className="rounded bg-slate-100 px-1.5 text-xs dark:bg-slate-800">{t(`reviewStatus.${review}`)}</span> : null}
                      {duplicates.has(a.profileId) ? (
                        <span className="rounded bg-amber-50 px-1.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">{t("possibleDuplicate")}</span>
                      ) : null}
                      <span className="font-semibold">{t("scoreOf", { score: a.score! })}</span>
                    </li>
                  );
                })}
              </ol>
            )}
          </ShortlistForm>
        </>
      )}
    </div>
  );
}
