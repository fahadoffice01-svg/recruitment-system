import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { cityName, jobCities } from "@/lib/cities";
import { db } from "@/lib/db";
import { getCurrentUser, requireCandidate } from "@/lib/dal";
import { getOpenJob } from "@/lib/jobs";
import { redirect, Link } from "@/i18n/navigation";
import { buttonClass } from "@/components/ui";
import { ApplyForm } from "@/components/candidate/apply-form";
import { currentNotice } from "@/lib/privacy";
import { cleanSource } from "@/lib/source";
import { poolOptions, uncovered } from "@/lib/talent-options";
import { GROUP, liveConsents } from "@/lib/talent-pool";

export default async function ApplyPage({ params, searchParams }: PageProps<"/[locale]/careers/[slug]/apply">) {
  const { slug } = await params;
  const source = cleanSource((await searchParams).source);
  const locale = await rootLocale();

  // الزائر يسجل الدخول أو ينشئ حسابًا ثم يعود إلى هنا
  const current = await getCurrentUser();
  if (!current) redirect({ href: `/login?next=${encodeURIComponent(`/careers/${slug}/apply${source ? `?source=${source}` : ""}`)}`, locale });

  const [{ profile }, job, t] = await Promise.all([
    requireCandidate(locale),
    getOpenJob(slug),
    getTranslations("Apply"),
  ]);
  if (!job) notFound();

  const ar = locale === "ar";
  const places = jobCities(job);
  const title = ar ? job.titleAr : job.titleEn;

  const [existing, resumes, notice, pool, live] = await Promise.all([
    db.application.findUnique({
      where: { jobId_profileId: { jobId: job.id, profileId: profile.id } },
      select: { id: true },
    }),
    db.resume.findMany({
      where: { profileId: profile.id },
      orderBy: { createdAt: "desc" },
      select: { id: true, fileName: true },
    }),
    currentNotice(),
    poolOptions(locale),
    liveConsents(profile.id),
  ]);
  const poolChoices = uncovered(pool, live).filter((o) => o.target === GROUP || o.target === job.companyId);

  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-bold">{t("title", { job: title })}</h1>
      <div className="mt-8">
        {existing ? (
          <div className="space-y-4 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
            <p>{t("alreadyApplied")}</p>
            <Link href="/account" className={buttonClass}>{t("viewApplications")}</Link>
          </div>
        ) : (
          <ApplyForm
            slug={job.slug}
            source={source}
            resumes={resumes}
            pool={poolChoices.some((o) => o.target === job.companyId) ? poolChoices : []}
            notice={{ id: notice.id, number: notice.number }}
            cities={places.length > 1 ? places.map((value) => ({ value, name: cityName(value, locale) })) : []}
            questions={job.questions.map((q) => ({
              id: q.id,
              text: ar ? q.textAr : q.textEn,
              type: q.type,
              options: q.options,
            }))}
          />
        )}
      </div>
    </div>
  );
}
