import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { deleteResumeAction } from "@/actions/candidate";
import { db } from "@/lib/db";
import { requireCandidate } from "@/lib/dal";
import { Link } from "@/i18n/navigation";
import { FormError, secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { ConsentHistory, NoticeBanner } from "@/components/privacy/notice-banner";
import { RequestsSection } from "@/components/candidate/requests-section";
import { PoolSection } from "@/components/candidate/pool-section";
import { DeleteAccountForm, ProfileForm, UploadResumeForm } from "@/components/candidate/profile-forms";

export default async function ProfilePage({ searchParams }: PageProps<"/[locale]/account/profile">) {
  const locale = await rootLocale();
  const { user, profile } = await requireCandidate(locale);
  const { export: exported } = await searchParams;
  const [t, format, resumes] = await Promise.all([
    getTranslations("Profile"),
    getFormatter(),
    db.resume.findMany({
      where: { profileId: profile.id },
      orderBy: { createdAt: "desc" },
      include: { applications: { where: { status: "ACTIVE" }, select: { id: true } } },
    }),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <NoticeBanner locale={locale} profileId={profile.id} />

      <Section title={t("title")}>
        <ProfileForm
          initial={{
            name: user.name ?? "",
            phone: profile.phone ?? "",
            city: profile.city ?? "",
            yearsOfExperience: profile.yearsOfExperience?.toString() ?? "",
            linkedinUrl: profile.linkedinUrl ?? "",
            githubUrl: profile.githubUrl ?? "",
            portfolioUrl: profile.portfolioUrl ?? "",
          }}
        />
      </Section>

      <Section title={t("resumes")}>
        {resumes.length === 0 ? (
          <p className="text-sm text-slate-500">{t("noResumes")}</p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {resumes.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <span dir="auto" className="font-medium">{r.fileName}</span>
                  <span className="ms-2 text-xs text-slate-500">
                    {format.dateTime(r.createdAt, { dateStyle: "medium" })} · {format.number(r.sizeBytes / 1024, { maximumFractionDigits: 0 })} KB
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <a href={`/api/resumes/${r.id}`} className={secondaryButtonClass}>{t("download")}</a>
                  {r.applications.length > 0 ? (
                    <span className="text-xs text-slate-500">{t("inUse")}</span>
                  ) : (
                    <form action={deleteResumeAction}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="resumeId" value={r.id} />
                      <button type="submit" className={secondaryButtonClass}>{t("delete")}</button>
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <UploadResumeForm />
      </Section>

      <PoolSection locale={locale} profileId={profile.id} />

      <Section title={t("dataTitle")}>
        <FormError message={exported === "limit" ? t("dataLimit") : undefined} />
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("dataBody")}</p>
        <a href={`/api/account/export?locale=${locale}`} className={secondaryButtonClass}>{t("dataDownload")}</a>
        <ConsentHistory locale={locale} profileId={profile.id} />
      </Section>

      <RequestsSection locale={locale} profileId={profile.id} />

      <Section title={t("securityTitle")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("securityBody")}</p>
        <Link href="/account/security" className={secondaryButtonClass}>{t("securityLink")}</Link>
      </Section>

      <Section title={t("deleteTitle")}>
        <DeleteAccountForm />
      </Section>
    </div>
  );
}
