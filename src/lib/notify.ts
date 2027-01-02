import "server-only";
import { cityNames, jobCities } from "@/lib/cities";
import { db } from "@/lib/db";
import { APP_TIMEZONE } from "@/lib/pipeline";
import { enqueueEmails, type EmailJob } from "@/lib/queue";
import { JOB_WORKERS, STAFF_ROLES, allows, holdersOf, isStaff, permissionsOf, type Access, type Permission } from "@/lib/roles";
import { covers, staffOf } from "@/lib/scope";
import { awaitingCandidate } from "@/lib/requirement-rules";
import { leaveToken } from "@/lib/talent-token";
import type { EmailEvent } from "@/lib/email-templates";
import type { Prisma } from "@/generated/prisma/client";
import type { InterviewType, Role } from "@/generated/prisma/enums";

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

const colleague = { select: { id: true, locale: true, isActive: true, companyId: true, role: true, customRole: { select: { permissions: true } } } } as const;
type Colleague = Recipient & { isActive: boolean; companyId: string | null };
type Author = Colleague & { role: Role; customRole: { permissions: string[] } | null };

/** زميل ما زال نشطًا ويعمل على وظائف الشركة. من نُقل إلى شركة أخرى لا تصله أخبار مرشحيها */
const reachable = (user: Colleague | null | undefined, companyId: string): user is Colleague => !!user?.isActive && covers(user, companyId);

/** كل رسالة عن وظيفة تحمل شركتها، فيظهر اسمها في الرسالة */
const send = (job: { companyId: string }, jobs: EmailJob[], options?: { delaySeconds?: number }) => enqueueEmails(jobs.map((j) => ({ ...j, companyId: job.companyId })), options);

/** من أنشأ وظيفة أو أرسل دعوة، ما دام يعمل على وظائف الشركة وله إحدى الصلاحيات. من تغيّر دوره لا تصله أسماء المرشحين */
const stillWorksOn = (user: Author | null | undefined, companyId: string, access: Access): user is Author =>
  reachable(user, companyId) && allows({ role: user.role, permissions: permissionsOf(user) }, access);

/** المعنيون بمرشحي وظيفة أو بالوظيفة نفسها: الأخصائي المسؤول عنها، ومن يعتمد في شركتها أو في المجموعة. وإن لم يوجد أحد فكل من يعمل على المرشحين */
async function hiringTeam(jobId: string, about: "candidates" | "job" = "candidates"): Promise<Recipient[]> {
  const job = await db.job.findUnique({ where: { id: jobId }, select: { companyId: true, recruiter: colleague } });
  if (!job) return [];
  const holders = (permission: Permission): Promise<Recipient[]> =>
    db.user.findMany({ where: { isActive: true, AND: [holdersOf(permission), staffOf(job.companyId)] }, select: { id: true, locale: true } });
  const all = await holders(about === "job" ? "jobs.approve" : "offers.approve");
  if (stillWorksOn(job.recruiter, job.companyId, about === "job" ? JOB_WORKERS : ["candidates.manage"])) all.push(job.recruiter);
  if (!all.length) all.push(...(await holders("candidates.manage")));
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
      job: { select: { titleAr: true, titleEn: true, companyId: true } },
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
  await send(app.job, jobs);
  // رسالة الرفض التلقائي لا تصل فور التقديم، بل بعد يوم
  if (knockedOut) await notifyRejected(app.id, 24 * 3600);
}

export async function notifyRejected(applicationId: string, delaySeconds?: number) {
  const app = await loadApplication(applicationId);
  if (!app) return;
  const c = app.profile.user;
  await send(
    app.job,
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
          job: { select: { titleAr: true, titleEn: true, companyId: true } },
          profile: { select: { user: { select: { id: true, name: true, email: true, locale: true } } } },
        },
      },
    },
  });
}

export const interviewPlace = (iv: { location: string | null; meetingUrl: string | null }) => [iv.location, iv.meetingUrl].filter(Boolean).join(" · ");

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
    place: interviewPlace(iv),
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
  await send(iv.application.job, jobs.map((j) => ({ ...j, startsAt: iv.scheduledAt.toISOString() })));
}

export async function notifyRescheduleRequested(interviewId: string) {
  const iv = await loadInterview(interviewId);
  if (!iv) return;
  const c = iv.application.profile.user;
  const team = await hiringTeam(iv.application.jobId);
  const interviewers = iv.interviewers.filter((x) => x.user.isActive).map((x) => ({ id: x.user.id, locale: x.user.locale }));
  const recipients = [...new Map([...team, ...interviewers].map((u) => [u.id, u])).values()];
  await send(
    iv.application.job,
    jobsFor("interview.reschedule_requested", recipients, (l) => ({
      candidate: c.name ?? c.email,
      job: title(iv.application.job, l),
      when: formatWhen(iv.scheduledAt, l),
      note: iv.candidateNote ?? "",
      link: `${appUrl()}/${l}/dashboard/applications/${iv.application.id}`,
    })),
  );
}

const deadlineLine = (l: Loc, expiresAt: Date | null) => (expiresAt ? (l === "ar" ? `آخر وقت للرد: ${formatWhen(expiresAt, l)}.` : `Please respond by ${formatWhen(expiresAt, l)}.`) : "");

/** العرض للمتقدم: إرساله وتذكيره وتمديده. وانتهاؤه لفريق التوظيف. بلا ذكر الراتب */
export async function notifyOffer(applicationId: string, event: "offer.sent" | "offer.reminder" | "offer.extended" | "offer.expired") {
  const [app, offer] = await Promise.all([loadApplication(applicationId), db.offer.findUnique({ where: { applicationId }, select: { expiresAt: true } })]);
  if (!app || !offer) return;
  const c = app.profile.user;
  const name = c.name ?? c.email;
  if (event === "offer.expired") {
    await send(app.job, jobsFor(event, await hiringTeam(app.jobId), (l) => ({ candidate: name, job: title(app.job, l), link: `${appUrl()}/${l}/dashboard/applications/${app.id}` })));
    return;
  }
  await send(app.job, jobsFor(event, [c], (l) => ({ name, job: title(app.job, l), deadline: deadlineLine(l, offer.expiresAt), link: `${appUrl()}/${l}/account` })).map((j) => ({ ...j, offerFor: applicationId, offerUntil: offer.expiresAt?.toISOString() })));
}

/** المستندات التي تنتظر المتقدم في المراحل التي بلغها: طلبها، ثم التذكير بالإلزامي منها */
export async function notifyDocuments(applicationId: string, reminder: boolean) {
  const [app, state] = await Promise.all([
    loadApplication(applicationId),
    db.application.findUnique({
      where: { id: applicationId },
      select: {
        stage: { select: { order: true } },
        job: { select: { stages: { orderBy: { order: "asc" }, select: { order: true, requirements: { orderBy: { order: "asc" } } } } } },
        requirements: { select: { requirementId: true, status: true } },
      },
    }),
  ]);
  if (!app || !state) return;
  const reached = state.job.stages.filter((s) => s.order <= (state.stage?.order ?? 0)).flatMap((s) => s.requirements);
  const waiting = awaitingCandidate(reached, state.requirements).filter((r) => r.mandatory || !reminder);
  if (!waiting.length) return;
  const c = app.profile.user;
  const name = (r: { nameAr: string; nameEn: string; mandatory: boolean }, l: Loc) => (l === "ar" ? r.nameAr : r.nameEn) + (r.mandatory ? "" : l === "ar" ? " (اختياري)" : " (optional)");
  await send(
    app.job,
    jobsFor(reminder ? "document.reminder" : "document.requested", [c], (l) => ({
      name: c.name ?? c.email,
      job: title(app.job, l),
      documents: waiting.map((r) => `- ${name(r, l)}`).join("\n"),
      link: `${appUrl()}/${l}/account`,
    })),
  );
}

/** طلب بديل لمستند، مع السبب الذي كتبه فريق التوظيف */
export async function notifyDocumentRejected(applicationId: string, requirementId: string) {
  const [app, item] = await Promise.all([
    loadApplication(applicationId),
    db.applicationRequirement.findUnique({ where: { applicationId_requirementId: { applicationId, requirementId } }, include: { requirement: { select: { nameAr: true, nameEn: true } } } }),
  ]);
  if (!app || item?.status !== "REJECTED") return;
  const c = app.profile.user;
  await send(
    app.job,
    jobsFor("document.rejected", [c], (l) => ({
      name: c.name ?? c.email,
      job: title(app.job, l),
      document: l === "ar" ? item.requirement.nameAr : item.requirement.nameEn,
      note: item.comment ?? "",
      link: `${appUrl()}/${l}/account`,
    })),
  );
}

/** رسالة فريق التوظيف بنصها إلى المتقدم، والرد من حسابه */
export async function notifyCandidateMessage(messageId: string) {
  const message = await db.message.findUnique({ where: { id: messageId }, select: { applicationId: true } });
  const app = message && (await loadApplication(message.applicationId));
  if (!app) return;
  const c = app.profile.user;
  const jobs = jobsFor("message.to_candidate", [c], (l) => ({ name: c.name ?? c.email, job: title(app.job, l), link: `${appUrl()}/${l}/account` }));
  await send(app.job, jobs.map((j) => ({ ...j, messageId })));
}

/** رد المتقدم: إلى آخر من راسله ما دام يعمل على المرشحين، وإلا ففريق التوظيف. بلا نص الرسالة */
export async function notifyTeamMessage(applicationId: string) {
  const [app, last] = await Promise.all([
    loadApplication(applicationId),
    db.message.findFirst({ where: { applicationId, fromCandidate: false }, orderBy: { createdAt: "desc" }, select: { author: colleague } }),
  ]);
  if (!app) return;
  const c = app.profile.user;
  const to = stillWorksOn(last?.author, app.job.companyId, ["candidates.manage"]) ? [last.author] : await hiringTeam(app.jobId);
  await send(app.job, jobsFor("message.to_team", to, (l) => ({ candidate: c.name ?? c.email, job: title(app.job, l), link: `${appUrl()}/${l}/dashboard/applications/${app.id}` })));
}

export async function notifyOfferResponded(applicationId: string, accepted: boolean) {
  const app = await loadApplication(applicationId);
  if (!app) return;
  const c = app.profile.user;
  await send(
    app.job,
    jobsFor("offer.responded", await hiringTeam(app.jobId), (l) => ({
      candidate: c.name ?? c.email,
      job: title(app.job, l),
      answer: l === "ar" ? (accepted ? "قبل" : "رفض") : accepted ? "accepted" : "declined",
      link: `${appUrl()}/${l}/dashboard/applications/${app.id}`,
    })),
  );
}

/** دعوة اختيار الموعد وتذكيرها للمتقدم، وانتهاؤها لمن أرسلها (أو فريق التوظيف إن غادر) */
export async function notifyInvite(inviteId: string, event: "interview.invite" | "interview.invite_reminder" | "interview.invite_expired") {
  const invite = await db.interviewInvite.findUnique({
    where: { id: inviteId },
    select: { type: true, expiresAt: true, applicationId: true, createdBy: colleague },
  });
  const app = invite && (await loadApplication(invite.applicationId));
  if (!app) return;
  const c = app.profile.user;
  const name = c.name ?? c.email;
  if (event === "interview.invite_expired") {
    const to = stillWorksOn(invite.createdBy, app.job.companyId, ["candidates.manage"]) ? [invite.createdBy] : await hiringTeam(app.jobId);
    await send(app.job, jobsFor(event, to, (l) => ({ candidate: name, job: title(app.job, l), link: `${appUrl()}/${l}/dashboard/applications/${app.id}` })));
    return;
  }
  await send(
    app.job,
    jobsFor(event, [c], (l) => ({ name, job: title(app.job, l), type: INTERVIEW_TYPE[l][invite.type], deadline: formatWhen(invite.expiresAt, l), link: `${appUrl()}/${l}/account` })).map((j) => ({ ...j, inviteId })),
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
    await send(
    iv.application.job,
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
      select: { titleAr: true, titleEn: true, companyId: true, _count: { select: { applications: { where: { status: "ACTIVE" } } } } },
    }),
    hiringTeam(jobId, "job"),
  ]);
  if (!job) return;
  await send(
    job,
    jobsFor("job.auto_closed", team.filter((u) => u.id !== actorId), (l) => ({
      job: title(job, l),
      reason: CLOSE_REASON[l][reason],
      remaining: String(job._count.applications),
      link: `${appUrl()}/${l}/dashboard/jobs/${jobId}`,
    })),
  );
}

/** رابط تقرير الإغلاق إلى الأخصائي والمدير المباشر ومن طلب الاحتياج. وإن لم يبقَ منهم أحد فإلى من يعتمد الوظائف */
export async function notifyJobReport(jobId: string): Promise<boolean> {
  const job = await db.job.findUnique({
    where: { id: jobId },
    select: { titleAr: true, titleEn: true, companyId: true, recruiter: colleague, hiringManager: colleague, createdBy: colleague, requisition: { select: { id: true } } },
  });
  if (!job) return true;
  const { companyId } = job;
  const to: Recipient[] = [job.hiringManager, job.requisition ? job.createdBy : null].filter((u) => reachable(u, companyId) && isStaff(u.role)) as Colleague[];
  if (stillWorksOn(job.recruiter, companyId, JOB_WORKERS)) to.push(job.recruiter);
  const all = to.length ? [...new Map(to.map((u) => [u.id, u])).values()] : await hiringTeam(jobId, "job");
  return send(job, jobsFor("job.report_ready", all, (l) => ({ job: title(job, l), link: `${appUrl()}/${l}/dashboard/jobs/${jobId}/report` })));
}

/** تنبيه فريق التوظيف بوظيفة يقترب إغلاقها وطلباتها قليلة */
export async function notifyLowApplications(jobId: string) {
  const [job, team] = await Promise.all([
    db.job.findUnique({ where: { id: jobId }, select: { titleAr: true, titleEn: true, companyId: true, closesAt: true, _count: { select: { applications: true } } } }),
    hiringTeam(jobId, "job"),
  ]);
  if (!job?.closesAt) return;
  const closesAt = job.closesAt;
  await send(
    job,
    jobsFor("job.low_applications", team, (l) => ({
      job: title(job, l),
      count: String(job._count.applications),
      date: new Intl.DateTimeFormat(l === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { dateStyle: "long", timeZone: APP_TIMEZONE }).format(closesAt),
      link: `${appUrl()}/${l}/dashboard/jobs/${jobId}`,
    })),
  );
}

/** وظيفة نُشرت وفي بنك المواهب من يناسبها. إلى الأخصائي المسؤول، أو فريق التوظيف إن لم يوجد. بلا أسماء. تعيد false إن لم تدخل الطابور */
export async function notifyTalentMatch(jobId: string, count: number): Promise<boolean> {
  const job = await db.job.findUnique({ where: { id: jobId }, select: { titleAr: true, titleEn: true, companyId: true, recruiter: colleague } });
  if (!job) return true;
  const to = stillWorksOn(job.recruiter, job.companyId, ["candidates.manage"]) ? [job.recruiter] : await hiringTeam(jobId);
  return send(job, jobsFor("job.talent_match", to, (l) => ({ job: title(job, l), count: String(count), link: `${appUrl()}/${l}/dashboard/talent-pool?job=${jobId}&fit=1` })));
}

/** قاعدة أنشأتها الشركة تنبه فريق التوظيف بمرشحين. الرابط لصفحة المرشح، أو للوحة الوظيفة إن تعددوا */
export async function notifyRuleMatched(rule: { nameAr: string; nameEn: string }, jobId: string, applicationIds: string[]) {
  const [job, team] = await Promise.all([db.job.findUnique({ where: { id: jobId }, select: { titleAr: true, titleEn: true, companyId: true } }), hiringTeam(jobId)]);
  if (!job || !applicationIds.length) return;
  await send(
    job,
    jobsFor("automation.rule_matched", team, (l) => ({
      rule: l === "ar" ? rule.nameAr : rule.nameEn,
      job: title(job, l),
      count: String(applicationIds.length),
      link: `${appUrl()}/${l}/dashboard/${applicationIds.length === 1 ? `applications/${applicationIds[0]}` : `jobs/${jobId}/pipeline`}`,
    })),
  );
}

/** تنبيه من يعتمد: من لهم صلاحية الاعتماد من النشطين في شركة الوظيفة أو المجموعة، أو مدراء النظام إن لم يوجد غيرهم. بلا ذكر الراتب */
export async function notifyApprovalNeeded(kind: "job" | "offer", id: string, requestedBy: string) {
  const active = (who: Prisma.UserWhereInput, companyId: string) =>
    db.user.findMany({ where: { isActive: true, id: { not: requestedBy }, AND: [who, staffOf(companyId)] }, select: { id: true, locale: true } });
  const approversOf = async (companyId: string) => {
    const managers = await active(holdersOf(kind === "job" ? "jobs.approve" : "offers.approve"), companyId);
    return managers.length ? managers : active({ role: "ADMIN" }, companyId);
  };

  if (kind === "job") {
    const job = await db.job.findUnique({ where: { id }, select: { titleAr: true, titleEn: true, companyId: true } });
    if (!job) return;
    const approvers = await approversOf(job.companyId);
    await send(job, jobsFor("job.approval_requested", approvers, (l) => ({ job: title(job, l), link: `${appUrl()}/${l}/dashboard/jobs/${id}` })));
    return;
  }
  const app = await loadApplication(id);
  if (!app) return;
  const approvers = await approversOf(app.job.companyId);
  const c = app.profile.user;
  await send(
    app.job,
    jobsFor("offer.approval_requested", approvers, (l) => ({
      candidate: c.name ?? c.email,
      job: title(app.job, l),
      link: `${appUrl()}/${l}/dashboard/applications/${app.id}`,
    })),
  );
}

type StepEvent = "requested" | "reminder" | "escalated";

/**
 * بريد لمن ينتظر منه قرار في الخطوة الحالية: المعتمد ومن أنابه، أو من صُعّدت إليه.
 * إن لم يوجد أحد نشط يستطيع البت فيها يصل إلى مدراء النظام. بلا ذكر الراتب.
 */
export async function notifyApprovalStep(requestId: string, event: StepEvent) {
  const now = new Date();
  const person = { select: { id: true, locale: true, isActive: true, companyId: true, delegateUntil: true, delegate: { select: { id: true, locale: true, isActive: true } } } } as const;
  const request = await db.approvalRequest.findUnique({
    where: { id: requestId },
    select: {
      jobId: true,
      applicationId: true,
      submitterIds: true,
      job: { select: { titleAr: true, titleEn: true, companyId: true, status: true } },
      steps: { where: { status: "PENDING" }, select: { id: true, type: true, approver: person, escalatedTo: person } },
    },
  });
  const step = request?.steps[0];
  if (!request || !step) return;
  const app = request.applicationId ? await loadApplication(request.applicationId) : null;
  const job = app?.job ?? request.job;
  if (!job) return;

  const owners =
    event === "escalated"
      ? step.escalatedTo ? [step.escalatedTo] : []
      : step.type === "HR_MANAGER" && !step.approver
        ? await db.user.findMany({ where: { AND: [holdersOf(request.jobId ? "jobs.approve" : "offers.approve"), staffOf(job.companyId)] }, ...person })
        : step.approver ? [step.approver] : [];
  const reach = (list: typeof owners) => {
    const all = list.filter((u) => reachable(u, job.companyId) && !request.submitterIds.includes(u.id)).flatMap((u) => [u, ...(u.delegate?.isActive && u.delegateUntil && u.delegateUntil > now ? [u.delegate] : [])]);
    return [...new Map(all.filter((u) => !request.submitterIds.includes(u.id)).map((u) => [u.id, { id: u.id, locale: u.locale }])).values()];
  };
  let to = reach(owners);
  if (to.length === 0) {
    to = await db.user.findMany({ where: { role: "ADMIN", isActive: true }, select: { id: true, locale: true } });
    // يظهر الطلب عندهم ضمن ما ينتظر قرارهم، دون انتظار مهلة التصعيد
    await db.approvalStep.updateMany({ where: { id: step.id, escalatedAt: null }, data: { escalatedAt: now } });
  }

  const link = (l: Loc) => `${appUrl()}/${l}/dashboard/approvals`;
  const candidate = app ? (app.profile.user.name ?? app.profile.user.email) : "";
  if (event === "requested") {
    await send(
    job,
      app
        ? jobsFor("offer.approval_requested", to, (l) => ({ candidate, job: title(job, l), link: link(l) }))
        : jobsFor(request.job?.status === "REQUESTED" ? "requisition.approval_requested" : "job.approval_requested", to, (l) => ({ job: title(job, l), link: link(l) })),
    );
    return;
  }
  await send(job, jobsFor(event === "reminder" ? "approval.reminder" : "approval.escalated", to, (l) => ({ item: approvalItem(job, candidate, l), link: link(l) })));
}

const approvalItem = (job: { titleAr: string; titleEn: string }, candidate: string, l: Loc) =>
  candidate ? (l === "ar" ? `عرض ${candidate}، ${job.titleAr}` : `Offer for ${candidate}, ${job.titleEn}`) : title(job, l);

/** وظيفة صارت من مسؤولية أخصائي. وبلا أخصائي تصل إلى من يعتمد الوظائف ليسندها */
export async function notifyRecruiterAssigned(jobId: string) {
  const job = await db.job.findUnique({ where: { id: jobId }, select: { titleAr: true, titleEn: true, companyId: true, recruiter: { select: { id: true, locale: true } } } });
  if (!job) return;
  await send(job, jobsFor("job.assigned", job.recruiter ? [job.recruiter] : await hiringTeam(jobId, "job"), (l) => ({ job: title(job, l), link: `${appUrl()}/${l}/dashboard/jobs/${jobId}` })));
}

/** نتيجة السلسلة لكل من قدّم الطلب. سبب الرفض يبقى داخل النظام. وطلب الاحتياج قد يقدّمه أي موظف */
export async function notifyApprovalDecided(requestId: string, approved: boolean, requisition = false) {
  const request = await db.approvalRequest.findUnique({
    where: { id: requestId },
    select: { jobId: true, applicationId: true, job: { select: { titleAr: true, titleEn: true, companyId: true } }, submitterIds: true },
  });
  if (!request) return;
  const app = request.applicationId ? await loadApplication(request.applicationId) : null;
  const job = app?.job ?? request.job;
  if (!job) return;
  const submitters = (await db.user.findMany({ where: { id: { in: request.submitterIds } }, ...colleague })).filter((u) => stillWorksOn(u, job.companyId, app ? ["candidates.manage"] : requisition ? STAFF_ROLES : JOB_WORKERS));
  const candidate = app ? (app.profile.user.name ?? app.profile.user.email) : "";
  await send(
    job,
    jobsFor(approved ? "approval.approved" : "approval.rejected", submitters, (l) => ({
      item: approvalItem(job, candidate, l),
      link: `${appUrl()}/${l}/dashboard/${app ? `applications/${app.id}` : `${requisition ? "requisitions" : "jobs"}/${request.jobId}`}`,
    })),
  );
}

const reviewJob = (jobId: string) =>
  db.job.findUnique({
    where: { id: jobId },
    select: {
      titleAr: true,
      titleEn: true,
      companyId: true,
      hiringManager: { select: { id: true, locale: true, isActive: true } },
      _count: { select: { applications: { where: { status: "ACTIVE", managerReviews: { some: { status: "PENDING" } } } } } },
    },
  });

/** مرشحون جدد ينتظرون رأي المدير المباشر. من أرسل إلى نفسه لا يحتاج بريدًا */
export async function notifyReviewsRequested(jobId: string, count: number, requestedBy: string | null) {
  const job = await reviewJob(jobId);
  if (!job?.hiringManager?.isActive || job.hiringManager.id === requestedBy) return;
  await send(
    job,
    jobsFor("review.requested", [job.hiringManager], (l) => ({ job: title(job, l), count: String(count), link: `${appUrl()}/${l}/dashboard/reviews` })),
  );
}

export async function notifyReviewsOverdue(jobId: string) {
  const job = await reviewJob(jobId);
  if (!job?.hiringManager?.isActive || !job._count.applications) return;
  await send(
    job,
    jobsFor("review.reminder", [job.hiringManager], (l) => ({ job: title(job, l), count: String(job._count.applications), link: `${appUrl()}/${l}/dashboard/reviews` })),
  );
}

const REVIEW_DECISION = {
  ar: { ACCEPTED: "قبول المرشح", DECLINED: "الاعتذار عن المرشح", PENDING: "" },
  en: { ACCEPTED: "accepted", DECLINED: "declined", PENDING: "" },
} as const;

/** رأي المدير المباشر لمن أرسل إليه المرشح */
export async function notifyReviewDecided(reviewId: string) {
  const review = await db.managerReview.findUnique({
    where: { id: reviewId },
    select: { applicationId: true, status: true, decidedById: true, application: { select: { jobId: true, job: { select: { companyId: true } } } }, requestedBy: colleague },
  });
  if (!review) return;
  // من أرسل المرشح، أو فريق التوظيف إن غادر
  const to = stillWorksOn(review.requestedBy, review.application.job.companyId, ["candidates.manage"]) ? [review.requestedBy] : await hiringTeam(review.application.jobId);
  const app = await loadApplication(review.applicationId);
  if (!app) return;
  const c = app.profile.user;
  await send(
    app.job,
    jobsFor("review.decided", to.filter((u) => u.id !== review.decidedById), (l) => ({
      candidate: c.name ?? c.email,
      job: title(app.job, l),
      decision: REVIEW_DECISION[l][review.status],
      link: `${appUrl()}/${l}/dashboard/applications/${app.id}`,
    })),
  );
}

/** تأخر التقييم: تذكير لكل مقيّم لم يرسله، أو تنبيه لفريق التوظيف بأسمائهم */
export async function notifyFeedbackLate(interviewId: string, alert: boolean) {
  const iv = await loadInterview(interviewId);
  if (!iv) return;
  const sent = new Set((await db.interviewFeedback.findMany({ where: { interviewId }, select: { interviewerId: true } })).map((f) => f.interviewerId));
  const late = iv.interviewers.map((x) => x.user).filter((u) => !sent.has(u.id));
  if (!late.length) return;
  const link = (l: Loc) => `${appUrl()}/${l}/dashboard/applications/${iv.application.id}`;
  if (!alert) {
    await send(iv.application.job, jobsFor("feedback.reminder", late.filter((u) => u.isActive), (l) => ({ job: title(iv.application.job, l), when: formatWhen(iv.scheduledAt, l), link: link(l) })));
    return;
  }
  const c = iv.application.profile.user;
  await send(
    iv.application.job,
    jobsFor("feedback.overdue", await hiringTeam(iv.application.jobId), (l) => ({
      candidate: c.name ?? c.email,
      job: title(iv.application.job, l),
      when: formatWhen(iv.scheduledAt, l),
      names: late.map((u) => u.name ?? u.email).join(l === "ar" ? "، " : ", "),
      link: link(l),
    })),
  );
}

const longDate = (date: Date, locale: Loc) => new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { dateStyle: "long", timeZone: APP_TIMEZONE }).format(date);
const leaveUrl = (profileId: string, locale: Loc) => `${appUrl()}/${locale}/talent-pool/leave?p=${profileId}&t=${leaveToken(profileId, process.env.AUTH_SECRET ?? "")}`;
const companyName = (company: { nameAr: string; nameEn: string }, locale: Loc) => (locale === "ar" ? company.nameAr : company.nameEn);

/** دعوة من بنك المواهب. تعيد false إن لم تدخل الطابور */
export async function notifyTalentInvite(inviteId: string): Promise<boolean> {
  const invite = await db.talentInvite.findUnique({
    where: { id: inviteId },
    select: {
      profileId: true,
      job: { select: { slug: true, titleAr: true, titleEn: true, location: true, otherLocations: true, companyId: true, company: { select: { nameAr: true, nameEn: true } } } },
      profile: { select: { user: { select: { id: true, name: true, email: true, locale: true } } } },
    },
  });
  if (!invite) return false;
  const { job, profile: { user } } = invite;
  return send(job, [
    {
      event: "pool.invited",
      userId: user.id,
      pool: { companyId: job.companyId },
      vars: {
        name: user.name ?? user.email,
        job: title(job, user.locale),
        company: companyName(job.company, user.locale),
        location: cityNames(jobCities(job), user.locale),
        link: `${appUrl()}/${user.locale}/careers/${job.slug}?source=talent-pool`,
        leave: leaveUrl(invite.profileId, user.locale),
      },
    },
  ]);
}

/** قرب انتهاء موافقة بنك المواهب. المهمة ليلية، فتصل الرسالة في الصباح */
export async function notifyTalentExpiring(consentId: string): Promise<boolean> {
  const consent = await db.talentConsent.findUnique({
    where: { id: consentId },
    select: { profileId: true, companyId: true, expiresAt: true, company: { select: { nameAr: true, nameEn: true } }, profile: { select: { user: { select: { id: true, name: true, email: true, locale: true } } } } },
  });
  if (!consent) return true;
  const { user } = consent.profile;
  const l = user.locale;
  const date = longDate(consent.expiresAt, l);
  const job: EmailJob = {
    event: "pool.expiring",
    userId: user.id,
    pool: { consentId },
    companyId: consent.companyId ?? undefined,
    vars: {
      name: user.name ?? user.email,
      company: consent.company ? companyName(consent.company, l) : l === "ar" ? "كل شركات المجموعة" : "all companies in the group",
      date,
      link: `${appUrl()}/${l}/account/profile#talent-pool`,
      leave: leaveUrl(consent.profileId, l),
    },
  };
  return enqueueEmails([job], { delaySeconds: 6 * 3600 });
}

/** إلى مسؤول الطلب ما دام مدير نظام نشطًا، وإلا كل مدراء النظام. بلا اسم صاحبه ولا نصه */
export async function notifyDataRequestStaff(requestId: string, event: "data_request.received" | "data_request.due" | "data_request.overdue"): Promise<boolean> {
  const request = await db.dataRequest.findUnique({ where: { id: requestId }, select: { number: true, dueAt: true, assigneeId: true } });
  if (!request) return true;
  const admins = await db.user.findMany({ where: { role: "ADMIN", isActive: true }, select: { id: true, locale: true } });
  const assignee = admins.filter((a) => a.id === request.assigneeId);
  return enqueueEmails(
    jobsFor(event, assignee.length ? assignee : admins, (l) => ({ number: String(request.number), date: longDate(request.dueAt, l), link: `${appUrl()}/${l}/dashboard/data-requests` })),
  );
}

/** إلى صاحب الطلب إن أرسله من حسابه. نص الرد لا يخرج في البريد. تعيد false إن لم تُرسل رسالة، فيبلغه المدير بنفسه */
export async function notifyDataRequestCandidate(requestId: string, event: "data_request.extended" | "data_request.closed"): Promise<boolean> {
  const request = await db.dataRequest.findUnique({
    where: { id: requestId },
    select: { number: true, dueAt: true, extensionReason: true, profile: { select: { user: { select: { id: true, name: true, email: true, locale: true } } } } },
  });
  const user = request?.profile?.user;
  if (!user) return false;
  const vars: Record<string, string> = { name: user.name ?? user.email, number: String(request.number), link: `${appUrl()}/${user.locale}/account/profile#data-requests` };
  if (event === "data_request.extended") Object.assign(vars, { date: longDate(request.dueAt, user.locale), reason: request.extensionReason ?? "" });
  return enqueueEmails([{ event, userId: user.id, vars }]);
}
