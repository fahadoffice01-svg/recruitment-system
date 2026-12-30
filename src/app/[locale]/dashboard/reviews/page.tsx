import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { cityName } from "@/lib/cities";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { pendingReviewsWhere } from "@/lib/manager-review";
import { STAFF_ROLES } from "@/lib/roles";
import { Link } from "@/i18n/navigation";
import { DecideReviewForm } from "@/components/pipeline/review-forms";

/** المرشحون الذين ينتظرون رأي المدير المباشر. بلا بيانات تواصل */
export default async function ReviewsPage() {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  await connection();
  const [t, format, reviews] = await Promise.all([
    getTranslations("Pipeline"),
    getFormatter(),
    db.managerReview.findMany({
      where: pendingReviewsWhere(user.id),
      orderBy: { createdAt: "asc" },
      take: 100,
      select: {
        id: true,
        createdAt: true,
        application: {
          select: {
            id: true,
            job: { select: { titleAr: true, titleEn: true } },
            resume: { select: { id: true, fileName: true } },
            profile: { select: { city: true, yearsOfExperience: true, user: { select: { name: true } } } },
            answers: { select: { id: true, value: true, question: { select: { textAr: true, textEn: true, order: true } } } },
          },
        },
      },
    }),
  ]);
  const ar = locale === "ar";

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("reviewsTitle")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("reviewsIntro")}</p>
      </div>
      {reviews.length === 0 ? <p className="text-sm text-slate-500">{t("reviewsEmpty")}</p> : null}
      {reviews.map(({ id, createdAt, application: a }) => (
        <article key={id} data-review className="space-y-4 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold">
              <Link href={`/dashboard/applications/${a.id}`} className="hover:underline" dir="auto">{a.profile.user.name ?? "—"}</Link>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {[
                ar ? a.job.titleAr : a.job.titleEn,
                cityName(a.profile.city, locale),
                a.profile.yearsOfExperience != null ? t("yearsShort", { n: a.profile.yearsOfExperience }) : null,
                format.dateTime(createdAt, { dateStyle: "medium" }),
              ].filter(Boolean).join(" · ")}
            </p>
          </div>
          {a.answers.length ? (
            <ul className="space-y-1 text-sm">
              {[...a.answers].sort((x, y) => x.question.order - y.question.order).map((x) => (
                <li key={x.id}>
                  {ar ? x.question.textAr : x.question.textEn}{" "}
                  <span className="font-medium" dir="auto">{x.value === "yes" ? t("yes") : x.value === "no" ? t("no") : x.value}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {a.resume ? <a href={`/api/resumes/${a.resume.id}`} className="text-sm underline">{t("downloadResume", { name: a.resume.fileName })}</a> : null}
          <DecideReviewForm locale={locale} reviewId={id} />
        </article>
      ))}
    </div>
  );
}
