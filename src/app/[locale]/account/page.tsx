import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { withdrawAction } from "@/actions/candidate";
import { db } from "@/lib/db";
import { requireCandidate } from "@/lib/dal";
import { Link } from "@/i18n/navigation";
import { buttonClass, secondaryButtonClass } from "@/components/ui";
import { StatusBadge } from "@/components/ui-extra";

// ألوان الحالة كما يراها المتقدم
const STATUS_STYLE: Record<string, string> = {
  ACTIVE: "PENDING_APPROVAL",
  HIRED: "PUBLISHED",
  REJECTED: "CLOSED",
  WITHDRAWN: "DRAFT",
};

export default async function AccountPage({ searchParams }: PageProps<"/[locale]/account">) {
  const locale = await rootLocale();
  const { user, profile } = await requireCandidate(locale);
  const { applied } = await searchParams;
  const [t, format, applications] = await Promise.all([
    getTranslations("Account"),
    getFormatter(),
    db.application.findMany({
      where: { profileId: profile.id },
      orderBy: { submittedAt: "desc" },
      include: {
        job: { select: { titleAr: true, titleEn: true, slug: true } },
        stage: { select: { nameAr: true, nameEn: true } },
      },
    }),
  ]);
  const ar = locale === "ar";

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-bold">{t("welcome", { name: user.name ?? user.email })}</h1>
        <Link href="/account/profile" className={secondaryButtonClass}>{t("profileLink")}</Link>
      </div>

      {applied ? (
        <p role="status" className="rounded-md bg-green-50 px-4 py-3 text-green-800 dark:bg-green-950 dark:text-green-300">
          {t("applied")}
        </p>
      ) : null}

      <section className="space-y-4">
        <h2 className="text-xl font-semibold">{t("applications")}</h2>
        {applications.length === 0 ? (
          <div className="space-y-4 rounded-xl border border-dashed border-slate-300 p-6 dark:border-slate-700">
            <p className="text-slate-600 dark:text-slate-400">{t("noApplications")}</p>
            <Link href="/careers" className={buttonClass}>{t("browse")}</Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {applications.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 p-5 dark:border-slate-800">
                <div className="space-y-1">
                  <Link href={`/careers/${a.job.slug}`} className="font-semibold hover:underline">
                    {ar ? a.job.titleAr : a.job.titleEn}
                  </Link>
                  <p className="text-sm text-slate-500">
                    {t("colDate")}: {format.dateTime(a.submittedAt, { dateStyle: "medium" })}
                  </p>
                  {a.status === "ACTIVE" && a.stage ? (
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {t("stage", { stage: ar ? a.stage.nameAr : a.stage.nameEn })}
                    </p>
                  ) : null}
                  {a.rejectionReason === "knockout" ? (
                    <p className="text-sm text-slate-600 dark:text-slate-400">{t("knockoutNote")}</p>
                  ) : null}
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={STATUS_STYLE[a.status]} label={t(`status.${a.status}`)} />
                  {a.status === "ACTIVE" ? (
                    <form action={withdrawAction}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="applicationId" value={a.id} />
                      <button type="submit" className={secondaryButtonClass}>{t("withdraw")}</button>
                    </form>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
