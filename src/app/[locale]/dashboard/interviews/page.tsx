import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/dal";
import { STAFF_ROLES, canEditJobs } from "@/lib/roles";
import { feedbackDueWhere } from "@/lib/overview";
import { Link } from "@/i18n/navigation";
import type { Prisma } from "@/generated/prisma/client";

/** المقابلات: كل المقابلات لفريق التوظيف، والمسندة فقط للمقيّم */
export default async function InterviewsPage({ searchParams }: PageProps<"/[locale]/dashboard/interviews">) {
  const locale = await rootLocale();
  const user = await requireRole(locale, STAFF_ROLES);
  await connection();
  const { view } = await searchParams;
  const past = view === "past";
  const feedback = view === "feedback";
  const now = new Date();

  const where: Prisma.InterviewWhereInput = feedback ? feedbackDueWhere(user.id, now) : {
    ...(canEditJobs(user.role) ? {} : { interviewers: { some: { userId: user.id } } }),
    ...(past
      ? { OR: [{ scheduledAt: { lt: now } }, { status: { in: ["COMPLETED", "CANCELLED", "NO_SHOW"] } }] }
      : { scheduledAt: { gte: now }, status: { in: ["SCHEDULED", "CONFIRMED", "RESCHEDULE_REQUESTED"] } }),
  };

  const [t, tEnums, format, interviews] = await Promise.all([
    getTranslations("Pipeline"),
    getTranslations("Enums"),
    getFormatter(),
    db.interview.findMany({
      where,
      orderBy: { scheduledAt: past ? "desc" : "asc" },
      take: 100,
      include: {
        interviewers: { include: { user: { select: { name: true, email: true } } } },
        feedbacks: { where: { interviewerId: user.id }, select: { id: true } },
        application: {
          select: {
            id: true,
            job: { select: { titleAr: true, titleEn: true } },
            profile: { select: { user: { select: { name: true, email: true } } } },
          },
        },
      },
    }),
  ]);
  const ar = locale === "ar";
  const tab = (href: string, label: string, on: boolean) => (
    <Link
      href={href}
      className={`rounded-full px-3 py-1 text-sm ${on ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("interviewsTitle")}</h1>
      <div className="flex gap-2">
        {tab("/dashboard/interviews", t("upcoming"), !past && !feedback)}
        {tab("/dashboard/interviews?view=past", t("past"), past)}
        {tab("/dashboard/interviews?view=feedback", t("needsMyFeedback"), feedback)}
      </div>
      {interviews.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700">{t("noInterviews")}</p>
      ) : (
        <ul className="space-y-3">
          {interviews.map((iv) => {
            const assigned = iv.interviewers.some((x) => x.userId === user.id);
            const candidate = iv.application.profile.user;
            return (
              <li key={iv.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="space-y-1">
                  <Link href={`/dashboard/applications/${iv.application.id}`} className="font-medium hover:underline" dir="auto">
                    {candidate.name ?? (canEditJobs(user.role) ? candidate.email : "—")}
                  </Link>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {ar ? iv.application.job.titleAr : iv.application.job.titleEn} · {tEnums(`InterviewType.${iv.type}`)} ·{" "}
                    {format.dateTime(iv.scheduledAt, { dateStyle: "medium", timeStyle: "short" })}
                  </p>
                  <p className="text-xs text-slate-500">
                    {t("interviewersList", { names: iv.interviewers.map((x) => x.user.name ?? x.user.email).join("، ") })}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 dark:bg-slate-800">{tEnums(`InterviewStatus.${iv.status}`)}</span>
                  {assigned && iv.feedbacks.length === 0 && iv.status !== "CANCELLED" && iv.status !== "NO_SHOW" ? (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-800 dark:bg-amber-950 dark:text-amber-300">{t("feedbackDue")}</span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
