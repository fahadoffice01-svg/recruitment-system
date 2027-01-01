import "server-only";
import { getFormatter, getTranslations } from "next-intl/server";
import { cityName, cityNames } from "@/lib/cities";
import { db } from "@/lib/db";
import { isOfferExpired } from "@/lib/offers";
import { entryName, renderExport, type ExportSection } from "@/lib/export-file";

export type StoredFile = { name: string; storageKey: string };

/**
 * بيانات المتقدم التي يحق له تنزيلها بنفسه. كل حقل مذكور بالاسم، فلا يدخل الملف حقل داخلي أُضيف لاحقًا.
 * لا يشمل الملاحظات والتقييمات والنقاط وسبب الرفض وأسماء الموظفين، ويذكر الملف ذلك صراحة.
 */
async function readData(profileId: string) {
  return db.candidateProfile.findUniqueOrThrow({
    where: { id: profileId },
    select: {
      phone: true,
      city: true,
      yearsOfExperience: true,
      linkedinUrl: true,
      githubUrl: true,
      portfolioUrl: true,
      privacyConsentAt: true,
      user: { select: { name: true, email: true, createdAt: true } },
      consents: { orderBy: { createdAt: "asc" }, select: { event: true, createdAt: true, notice: { select: { number: true } } } },
      dataRequests: { orderBy: { receivedAt: "asc" }, select: { number: true, type: true, details: true, receivedAt: true, dueAt: true, extensionReason: true, outcome: true, reply: true, closedAt: true } },
      talentConsents: { orderBy: { createdAt: "asc" }, select: { text: true, createdAt: true, expiresAt: true, endedAt: true, endReason: true, company: { select: { nameAr: true, nameEn: true } } } },
      talentInvites: { orderBy: { createdAt: "asc" }, select: { createdAt: true, job: { select: { titleAr: true, titleEn: true, company: { select: { nameAr: true, nameEn: true } } } } } },
      resumes: { orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, storageKey: true, createdAt: true } },
      applications: {
        orderBy: { submittedAt: "asc" },
        select: {
          resumeId: true,
          status: true,
          source: true,
          coverLetter: true,
          cities: true,
          submittedAt: true,
          closedAt: true,
          job: { select: { titleAr: true, titleEn: true, company: { select: { nameAr: true, nameEn: true } } } },
          answers: { orderBy: { question: { order: "asc" } }, select: { value: true, question: { select: { textAr: true, textEn: true, type: true } } } },
          interviews: { orderBy: { scheduledAt: "asc" }, select: { type: true, status: true, scheduledAt: true, durationMinutes: true, location: true, meetingUrl: true, candidateNote: true } },
          messages: { orderBy: { createdAt: "asc" }, select: { fromCandidate: true, body: true, createdAt: true } },
          // ما أُرسل إليه فقط، كما في صفحة حسابه
          offer: { where: { status: { not: "DRAFT" } }, select: { salary: true, currency: true, location: true, startDate: true, status: true, sentAt: true, expiresAt: true, respondedAt: true } },
          requirements: {
            where: { requirement: { type: "DOCUMENT" } },
            orderBy: { createdAt: "asc" },
            select: { status: true, comment: true, fileName: true, storageKey: true, requirement: { select: { nameAr: true, nameEn: true } } },
          },
        },
      },
    },
  });
}

/** يجهز الملفات والنص. قائمة المفقود تُعرف بعد قراءة الملفات، فيُكتب النص في الآخر */
export async function prepareExport(profileId: string, locale: "ar" | "en") {
  const data = await readData(profileId);
  const ar = locale === "ar";
  const pick = (row: { nameAr: string; nameEn: string }) => (ar ? row.nameAr : row.nameEn);
  const createdAt = new Date();

  const files: StoredFile[] = [];
  const add = (folder: string, fileName: string, storageKey: string) => {
    const name = entryName(folder, files.length + 1, fileName);
    files.push({ name, storageKey });
    return name;
  };
  const resumes = data.resumes.map((r) => ({ ...r, path: add("resumes", r.fileName, r.storageKey) }));
  const applications = data.applications.map((a) => ({
    ...a,
    resumePath: resumes.find((r) => r.id === a.resumeId)?.path ?? null,
    documents: a.requirements.map((d) => ({
      name: d.requirement,
      status: d.status,
      // سبب الرفض كُتب للمتقدم، وسبب الاستثناء داخلي
      reason: d.status === "REJECTED" ? d.comment : null,
      path: d.storageKey ? add("documents", d.fileName ?? "document", d.storageKey) : null,
    })),
  }));

  const [t, tAccount, tProfile, tEnums, tPrivacy, tApply, tPool, tRequest, tMessages, format, notice] = await Promise.all([
    getTranslations({ locale, namespace: "Export" }),
    getTranslations({ locale, namespace: "Account" }),
    getTranslations({ locale, namespace: "Profile" }),
    getTranslations({ locale, namespace: "Enums" }),
    getTranslations({ locale, namespace: "Privacy" }),
    getTranslations({ locale, namespace: "Apply" }),
    getTranslations({ locale, namespace: "TalentPool" }),
    getTranslations({ locale, namespace: "DataRequests" }),
    getTranslations({ locale, namespace: "Messages" }),
    getFormatter({ locale }),
    db.privacyNotice.findFirst({ orderBy: { number: "desc" }, select: { contact: true } }),
  ]);
  const time = (d: Date | null) => (d ? format.dateTime(d, { dateStyle: "long", timeStyle: "short" }) : null);
  const day = (d: Date | null) => (d ? format.dateTime(d, { dateStyle: "long", timeZone: "UTC" }) : null);

  const json = (missing: ReadonlySet<string>) => {
    const file = (path: string | null) => (path ? { path, missing: missing.has(path) } : null);
    return JSON.stringify(
      {
        createdAt,
        excluded: t("excluded"),
        account: { ...data.user, phone: data.phone, city: data.city, yearsOfExperience: data.yearsOfExperience, linkedinUrl: data.linkedinUrl, githubUrl: data.githubUrl, portfolioUrl: data.portfolioUrl },
        consents: { registeredAt: data.privacyConsentAt, versions: data.consents.map((c) => ({ event: c.event, noticeVersion: c.notice.number, at: c.createdAt })) },
        dataRequests: data.dataRequests,
        talentPool: { consents: data.talentConsents, invitations: data.talentInvites },
        resumes: resumes.map((r) => ({ fileName: r.fileName, uploadedAt: r.createdAt, file: file(r.path) })),
        applications: applications.map((a) => ({
          job: { titleAr: a.job.titleAr, titleEn: a.job.titleEn, company: a.job.company },
          status: a.status,
          submittedAt: a.submittedAt,
          closedAt: a.closedAt,
          source: a.source,
          coverLetter: a.coverLetter,
          cities: a.cities,
          resume: file(a.resumePath),
          answers: a.answers.map((x) => ({ questionAr: x.question.textAr, questionEn: x.question.textEn, answer: x.value })),
          interviews: a.interviews,
          messages: a.messages,
          offer: a.offer,
          documents: a.documents.map((d) => ({ nameAr: d.name.nameAr, nameEn: d.name.nameEn, status: d.status, reason: d.reason, file: file(d.path) })),
        })),
      },
      null,
      2,
    );
  };

  const html = (missing: ReadonlySet<string>) => {
    const file = (path: string | null) => (path === null ? null : missing.has(path) ? t("missing") : { href: path });
    const sections: ExportSection[] = [
      {
        title: t("account"),
        rows: [
          [tProfile("name"), data.user.name],
          [t("email"), data.user.email],
          [t("registered"), time(data.user.createdAt)],
          [tProfile("phone"), data.phone],
          [tProfile("city"), cityName(data.city, locale)],
          [tProfile("years"), data.yearsOfExperience?.toString()],
          [tProfile("linkedin"), data.linkedinUrl],
          [tProfile("github"), data.githubUrl],
          [tProfile("portfolio"), data.portfolioUrl],
        ],
      },
      {
        title: t("consents"),
        rows: [
          ...(data.privacyConsentAt && !data.consents.some((c) => c.event === "REGISTERED") ? [[tPrivacy("legacy"), time(data.privacyConsentAt)] as [string, string | null]] : []),
          ...data.consents.map((c) => [`${tPrivacy(`event.${c.event}`)} · ${tPrivacy("historyRow", { number: c.notice.number })}`, time(c.createdAt)] as [string, string | null]),
        ],
      },
      {
        title: tPool("title"),
        rows: [
          ...data.talentConsents.map(
            (c) =>
              [
                c.company ? pick(c.company) : tPool("group"),
                [c.text, `${t("agreed")}: ${time(c.createdAt)}`, `${t("until")}: ${time(c.expiresAt)}`, c.endedAt && c.endReason ? `${tPool(`end.${c.endReason}`)}: ${time(c.endedAt)}` : null].filter(Boolean).join("\n"),
              ] as [string, string],
          ),
          ...data.talentInvites.map((i) => [`${t("invitation")}: ${ar ? i.job.titleAr : i.job.titleEn}`, `${pick(i.job.company)} · ${time(i.createdAt)}`] as [string, string]),
        ],
      },
      {
        title: tRequest("mine"),
        rows: data.dataRequests.map((r) => [
          tRequest("numbered", { number: r.number, type: tRequest(`type.${r.type}`) }),
          [
            r.details,
            `${tRequest("receivedAt")}: ${time(r.receivedAt)}`,
            r.outcome ? null : `${tRequest("dueAt")}: ${format.dateTime(r.dueAt, { dateStyle: "long" })}`,
            r.extensionReason ? `${tRequest("extensionReason")}: ${r.extensionReason}` : null,
            r.outcome ? `${tRequest(`outcome.${r.outcome}`)}: ${time(r.closedAt)}` : null,
            r.reply ? `${tRequest("reply")}: ${r.reply}` : null,
          ]
            .filter(Boolean)
            .join("\n"),
        ]),
      },
      { title: t("resumes"), rows: resumes.flatMap((r) => [[r.fileName, file(r.path)]]) },
      ...applications.map(
        (a): ExportSection => ({
          title: `${t("applications")}: ${ar ? a.job.titleAr : a.job.titleEn}`,
          rows: [
            [t("company"), pick(a.job.company)],
            [t("submitted"), time(a.submittedAt)],
            [t("status"), tAccount(`status.${a.status}`)],
            [t("closed"), time(a.closedAt)],
            [t("source"), a.source],
            [t("resume"), file(a.resumePath)],
            [t("coverLetter"), a.coverLetter],
            [t("acceptedCities"), cityNames(a.cities, locale) || null],
            ...a.answers.map((x) => [ar ? x.question.textAr : x.question.textEn, x.question.type === "YES_NO" ? (x.value === "yes" ? tApply("yes") : tApply("no")) : x.value] as [string, string]),
            ...a.interviews.map(
              (i) =>
                [
                  tEnums(`InterviewType.${i.type}`),
                  [time(i.scheduledAt), t("minutes", { count: i.durationMinutes }), tEnums(`InterviewStatus.${i.status}`), i.location, i.meetingUrl, i.candidateNote ? `${t("note")}: ${i.candidateNote}` : null].filter(Boolean).join("\n"),
                ] as [string, string],
            ),
            ...a.messages.map((m) => [`${tMessages(m.fromCandidate ? "you" : "team")} · ${time(m.createdAt)}`, m.body] as [string, string]),
            ...(a.offer
              ? [
                  [
                    t("offer"),
                    [
                      `${t("salary")}: ${format.number(a.offer.salary)} ${a.offer.currency}`,
                      a.offer.location ? cityName(a.offer.location, locale) : null,
                      a.offer.startDate ? `${t("start")}: ${day(a.offer.startDate)}` : null,
                      a.offer.sentAt ? `${t("sent")}: ${time(a.offer.sentAt)}` : null,
                      a.offer.expiresAt ? `${t("expires")}: ${time(a.offer.expiresAt)}` : null,
                      // عرض بقي مُرسلًا بعد انتهاء مهلته أو إغلاق الطلب لا ينتظر ردًا
                      t(`offerStatus.${a.offer.status === "SENT" && (a.status !== "ACTIVE" || isOfferExpired(a.offer, createdAt)) ? "CLOSED" : a.offer.status}`),
                      a.offer.respondedAt ? `${t("responded")}: ${time(a.offer.respondedAt)}` : null,
                    ]
                      .filter(Boolean)
                      .join("\n"),
                  ] as [string, string],
                ]
              : []),
            ...a.documents.flatMap((d): ExportSection["rows"] => [
              [`${t("document")}: ${pick(d.name)}`, [tAccount(`documentStatus.${d.status}`), d.reason ? `${t("reason")}: ${d.reason}` : null].filter(Boolean).join("\n")],
              ...(d.path ? [[t("file"), file(d.path)] as ExportSection["rows"][number]] : []),
            ]),
          ],
        }),
      ),
    ];
    return renderExport({
      lang: locale,
      title: t("title"),
      intro: [t("created", { date: time(createdAt)! })],
      excluded: { title: t("excludedTitle"), body: [t("excluded"), notice?.contact ? t("contact", { email: notice.contact }) : null].filter((x) => x !== null) },
      empty: t("none"),
      sections,
    });
  };

  return { files, json, html };
}
