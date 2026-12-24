import "server-only";
import { db } from "@/lib/db";
import { APP_TIMEZONE } from "@/lib/pipeline";
import { enqueueEmails, type EmailJob } from "@/lib/queue";
import type { EmailEvent } from "@/lib/email-templates";
import type { InterviewType } from "@/generated/prisma/enums";

type Loc = "ar" | "en";
type Recipient = { id: string; locale: Loc };

const INTERVIEW_TYPE: Record<Loc, Record<InterviewType, string>> = {
  ar: { PHONE: "مقابلة هاتفية", TECHNICAL: "مقابلة تقنية", ONSITE: "مقابلة حضورية", FINAL: "مقابلة نهائية" },
  en: { PHONE: "phone interview", TECHNICAL: "technical interview", ONSITE: "onsite interview", FINAL: "final interview" },
};

export const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

export function formatWhen(date: Date, locale: Loc) {
  const text = new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: APP_TIMEZONE,
  }).format(date);
  return `${text} (${APP_TIMEZONE})`;
}

const title = (job: { titleAr: string; titleEn: string }, locale: Loc) => (locale === "ar" ? job.titleAr : job.titleEn);

/** فريق التوظيف المعني بوظيفة: منشئها ومدراء التوظيف النشطون */
async function hiringTeam(jobId: string): Promise<Recipient[]> {
  const [job, managers] = await Promise.all([
    db.job.findUnique({ where: { id: jobId }, select: { createdBy: { select: { id: true, locale: true, isActive: true } } } }),
    db.user.findMany({ where: { role: "HR_MANAGER", isActive: true }, select: { id: true, locale: true } }),
  ]);
  const all = [...managers];
  if (job?.createdBy?.isActive) all.push(job.createdBy);
  return [...new Map(all.map((u) => [u.id, u])).values()];
}

function jobsFor(event: EmailEvent, recipients: Recipient[], vars: (locale: Loc) => Record<string, string>, interviewId?: string): EmailJob[] {
  return recipients.map((r) => ({ event, userId: r.id, vars: vars(r.locale), interviewId }));
}

async function loadApplication(applicationId: string) {
  return db.application.findUnique({
    where: { id: applicationId },
    select: {
      id: true,
      jobId: true,
      job: { select: { titleAr: true, titleEn: true } },
      profile: { select: { user: { select: { id: true, name: true, email: true, locale: true } } } },
    },
  });
}

/** بعد التقديم: تأكيد للمتقدم، وتنبيه لفريق التوظيف (أو رفض مؤجل عند الاستبعاد التلقائي) */
export async function notifyApplicationSubmitted(applicationId: string, knockedOut: boolean) {
  const app = await loadApplication(applicationId);
  if (!app) return;
  const candidate = app.profile.user;
  const name = candidate.name ?? candidate.email;
  const jobs: EmailJob[] = [
    { event: "application.received", userId: candidate.id, vars: { name, job: title(app.job, candidate.locale), link: `${appUrl()}/${candidate.locale}/account` } },
  ];
  if (!knockedOut) {
    jobs.push(
      ...jobsFor("application.new", await hiringTeam(app.jobId), (l) => ({
        candidate: name,
        job: title(app.job, l),
        link: `${appUrl()}/${l}/dashboard/applications/${app.id}`,
      })),
    );
  }
  await enqueueEmails(jobs);
  // رسالة الرفض التلقائي لا تصل فور التقديم، بل بعد يوم
  if (knockedOut) await notifyRejected(app.id, 24 * 3600);
}

export async function notifyRejected(applicationId: string, delaySeconds?: number) {
  const app = await loadApplication(applicationId);
  if (!app) return;
  const c = app.profile.user;
  await enqueueEmails(
    [{ event: "application.rejected", userId: c.id, vars: { name: c.name ?? c.email, job: title(app.job, c.locale), link: `${appUrl()}/${c.locale}/account` } }],
    { delaySeconds },
  );
}

async function loadInterview(interviewId: string) {
  return db.interview.findUnique({
    where: { id: interviewId },
    select: {
      id: true,
      type: true,
      scheduledAt: true,
      location: true,
      meetingUrl: true,
      candidateNote: true,
      interviewers: { select: { user: { select: { id: true, name: true, email: true, locale: true, isActive: true } } } },
      application: {
        select: {
          id: true,
          jobId: true,
          job: { select: { titleAr: true, titleEn: true } },
          profile: { select: { user: { select: { id: true, name: true, email: true, locale: true } } } },
        },
      },
    },
  });
}

type InterviewEvent = "interview.scheduled" | "interview.rescheduled" | "interview.cancelled" | "interview.reminder";

/** رسالة للمتقدم ولكل مقيّم، مع ملف التقويم عند الجدولة والتذكير */
export async function notifyInterview(
  interviewId: string,
  event: InterviewEvent,
  options: { candidate?: boolean; interviewerIds?: string[] } = {},
) {
  const iv = await loadInterview(interviewId);
  if (!iv) return;
  const c = iv.application.profile.user;
  const vars = (l: Loc, name: string, link: string) => ({
    name,
    job: title(iv.application.job, l),
    type: INTERVIEW_TYPE[l][iv.type],
    when: formatWhen(iv.scheduledAt, l),
    place: [iv.location, iv.meetingUrl].filter(Boolean).join(" · "),
    link,
  });
  // ملف التقويم يُرفق دائمًا؛ في الإلغاء يحمل حالة CANCELLED فيُحذف الموعد من التقويم
  const attach = iv.id;
  const jobs: EmailJob[] = [
    ...(options.candidate === false
      ? []
      : [{ event, userId: c.id, vars: vars(c.locale, c.name ?? c.email, `${appUrl()}/${c.locale}/account`), interviewId: attach }]),
    ...iv.interviewers
      .filter((x) => x.user.isActive && (!options.interviewerIds || options.interviewerIds.includes(x.user.id)))
      .map((x) => ({
        event,
        userId: x.user.id,
        vars: vars(x.user.locale, x.user.name ?? x.user.email, `${appUrl()}/${x.user.locale}/dashboard/applications/${iv.application.id}`),
        interviewId: attach,
      })),
  ];
  await enqueueEmails(jobs);
}

export async function notifyRescheduleRequested(interviewId: string) {
  const iv = await loadInterview(interviewId);
  if (!iv) return;
  const c = iv.application.profile.user;
  const team = await hiringTeam(iv.application.jobId);
  const interviewers = iv.interviewers.filter((x) => x.user.isActive).map((x) => ({ id: x.user.id, locale: x.user.locale }));
  const recipients = [...new Map([...team, ...interviewers].map((u) => [u.id, u])).values()];
  await enqueueEmails(
    jobsFor("interview.reschedule_requested", recipients, (l) => ({
      candidate: c.name ?? c.email,
      job: title(iv.application.job, l),
      when: formatWhen(iv.scheduledAt, l),
      note: iv.candidateNote ?? "",
      link: `${appUrl()}/${l}/dashboard/applications/${iv.application.id}`,
    })),
  );
}

export async function notifyOfferSent(applicationId: string) {
  const app = await loadApplication(applicationId);
  if (!app) return;
  const c = app.profile.user;
  await enqueueEmails([
    { event: "offer.sent", userId: c.id, vars: { name: c.name ?? c.email, job: title(app.job, c.locale), link: `${appUrl()}/${c.locale}/account` } },
  ]);
}

export async function notifyOfferResponded(applicationId: string, accepted: boolean) {
  const app = await loadApplication(applicationId);
  if (!app) return;
  const c = app.profile.user;
  await enqueueEmails(
    jobsFor("offer.responded", await hiringTeam(app.jobId), (l) => ({
      candidate: c.name ?? c.email,
      job: title(app.job, l),
      answer: l === "ar" ? (accepted ? "قبل" : "رفض") : accepted ? "accepted" : "declined",
      link: `${appUrl()}/${l}/dashboard/applications/${app.id}`,
    })),
  );
}

/** بعد تعديل مقابلة: التفاصيل الجديدة لمن بقي، ودعوة لمن أُضيف، وإلغاء لمن أُزيل */
export async function notifyInterviewChanged(
  interviewId: string,
  change: { detailsChanged: boolean; added: string[]; removed: string[]; previous: { start: Date; durationMinutes: number } },
) {
  const iv = await loadInterview(interviewId);
  if (!iv) return;
  if (change.detailsChanged) {
    const kept = iv.interviewers.map((x) => x.user.id).filter((id) => !change.added.includes(id));
    await notifyInterview(interviewId, "interview.rescheduled", { interviewerIds: kept });
  }
  if (change.added.length) await notifyInterview(interviewId, "interview.scheduled", { candidate: false, interviewerIds: change.added });
  if (change.removed.length) {
    const users = await db.user.findMany({ where: { id: { in: change.removed }, isActive: true }, select: { id: true, name: true, email: true, locale: true } });
    await enqueueEmails(
      users.map((u) => ({
        event: "interview.cancelled",
        userId: u.id,
        interviewId,
        removed: { start: change.previous.start.toISOString(), durationMinutes: change.previous.durationMinutes },
        vars: {
          name: u.name ?? u.email,
          job: title(iv.application.job, u.locale),
          type: INTERVIEW_TYPE[u.locale][iv.type],
          when: formatWhen(change.previous.start, u.locale),
          link: `${appUrl()}/${u.locale}/dashboard/interviews`,
        },
      })),
    );
  }
}

const CLOSE_REASON = {
  ar: { filled: "اكتمل عدد الشواغر", expired: "انتهى موعد التقديم" },
  en: { filled: "all openings are filled", expired: "the closing date has passed" },
} as const;

/** إبلاغ فريق التوظيف بإغلاق وظيفة عبر الأتمتة، ما عدا من نفّذه بنفسه */
export async function notifyJobClosed(jobId: string, reason: "filled" | "expired", actorId: string | null) {
  const [job, team] = await Promise.all([
    db.job.findUnique({
      where: { id: jobId },
      select: { titleAr: true, titleEn: true, _count: { select: { applications: { where: { status: "ACTIVE" } } } } },
    }),
    hiringTeam(jobId),
  ]);
  if (!job) return;
  await enqueueEmails(
    jobsFor("job.auto_closed", team.filter((u) => u.id !== actorId), (l) => ({
      job: title(job, l),
      reason: CLOSE_REASON[l][reason],
      remaining: String(job._count.applications),
      link: `${appUrl()}/${l}/dashboard/jobs/${jobId}`,
    })),
  );
}

/** تنبيه فريق التوظيف بوظيفة يقترب إغلاقها وطلباتها قليلة */
export async function notifyLowApplications(jobId: string) {
  const [job, team] = await Promise.all([
    db.job.findUnique({ where: { id: jobId }, select: { titleAr: true, titleEn: true, closesAt: true, _count: { select: { applications: true } } } }),
    hiringTeam(jobId),
  ]);
  if (!job?.closesAt) return;
  const closesAt = job.closesAt;
  await enqueueEmails(
    jobsFor("job.low_applications", team, (l) => ({
      job: title(job, l),
      count: String(job._count.applications),
      date: new Intl.DateTimeFormat(l === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { dateStyle: "long", timeZone: APP_TIMEZONE }).format(closesAt),
      link: `${appUrl()}/${l}/dashboard/jobs/${jobId}/edit`,
    })),
  );
}

/** تنبيه من يعتمد: مدراء التوظيف النشطون، أو مدراء النظام إن لم يوجد مدير توظيف. بلا ذكر الراتب */
export async function notifyApprovalNeeded(kind: "job" | "offer", id: string, requestedBy: string) {
  const active = (role: "HR_MANAGER" | "ADMIN") =>
    db.user.findMany({ where: { role, isActive: true, id: { not: requestedBy } }, select: { id: true, locale: true } });
  let approvers = await active("HR_MANAGER");
  if (approvers.length === 0) approvers = await active("ADMIN");

  if (kind === "job") {
    const job = await db.job.findUnique({ where: { id }, select: { titleAr: true, titleEn: true } });
    if (!job) return;
    await enqueueEmails(jobsFor("job.approval_requested", approvers, (l) => ({ job: title(job, l), link: `${appUrl()}/${l}/dashboard/jobs/${id}` })));
    return;
  }
  const app = await loadApplication(id);
  if (!app) return;
  const c = app.profile.user;
  await enqueueEmails(
    jobsFor("offer.approval_requested", approvers, (l) => ({
      candidate: c.name ?? c.email,
      job: title(app.job, l),
      link: `${appUrl()}/${l}/dashboard/applications/${app.id}`,
    })),
  );
}
