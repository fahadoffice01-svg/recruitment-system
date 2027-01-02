import "server-only";
import type { JobWithMetadata } from "pg-boss";
import type Mail from "nodemailer/lib/mailer";
import { archiveApplications } from "@/lib/job-report";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { EMAIL_EVENTS, isCustomizable, renderEmail } from "@/lib/email-templates";
import { processInvites } from "@/lib/interviews";
import { interviewIcs } from "@/lib/interview-ics";
import { loadLogo } from "@/lib/logo";
import { getTransporter, mailFrom } from "@/lib/mailer";
import { isOutage, isPermanent, mailReason } from "@/lib/mail-errors";
import { mark, markMail, purgeUndelivered, recordUndelivered } from "@/lib/system";
import { maintainApi } from "@/lib/api-maintenance";
import { appUrl, interviewPlace, notifyInterview } from "@/lib/notify";
import { runAutomations } from "@/lib/automation";
import { AUTOMATION_QUEUE, EMAIL_QUEUE, REMINDER_QUEUE, RETENTION_QUEUE, getBoss, type EmailJob } from "@/lib/queue";
import { startWebhooks } from "@/lib/webhooks";
import { maintainDataRequests } from "@/lib/data-requests";
import { deleteObjects } from "@/lib/storage";
import { liveConsent, maintainTalentPool, pooledWhere } from "@/lib/talent-pool";
import { purgeDocuments, retentionMonths } from "@/lib/requirements";
import { createResetToken } from "@/lib/password-reset";
import type { Prisma } from "@/generated/prisma/client";

const LINK_LABEL = { ar: "فتح النظام", en: "Open" } as const;
const LEAVE_LABEL = { ar: "مغادرة بنك المواهب", en: "Leave the talent pool" } as const;

/** خادم البريد رفض الرسالة أو لم يرد، لا خلل في قاعدة البيانات أو القالب */
class MailFailure extends Error {
  constructor(readonly reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason));
  }
}

const STANDING = ["interview.scheduled", "interview.rescheduled", "interview.reminder"];

/** رسالة تأخرت: هل تغيّر ما تتحدث عنه؟ موعد مضى أو أُلغي، ودعوة أو عرض انتهيا، ورابط كلمة مرور طُلب منذ أكثر من ساعة */
export async function isOutdated(job: EmailJob, queuedAt: Date, now = new Date()): Promise<boolean> {
  if (job.event === "auth.password_reset") return now.getTime() - queuedAt.getTime() > 3_600_000;
  if (job.inviteId) return !(await db.interviewInvite.count({ where: { id: job.inviteId, status: "OPEN", expiresAt: { gt: now }, application: { status: "ACTIVE" } } }));
  if (job.offerFor) {
    const offer = await db.offer.findUnique({ where: { applicationId: job.offerFor }, select: { status: true, expiresAt: true, application: { select: { status: true } } } });
    if (!offer || offer.status !== "SENT" || offer.application.status !== "ACTIVE") return true;
    // مُددت المهلة بعد كتابة الرسالة، وللتمديد رسالته
    return !!offer.expiresAt && (offer.expiresAt <= now || offer.expiresAt.toISOString() !== job.offerUntil);
  }
  if (!job.interviewId) return false;
  // من أُزيل من المقابلة يحتاج الإلغاء ما لم يمضِ موعده
  if (job.removed) return new Date(job.removed.start) <= now;
  const interview = await db.interview.findUnique({ where: { id: job.interviewId }, select: { scheduledAt: true, status: true, location: true, meetingUrl: true, interviewers: { select: { userId: true } }, application: { select: { status: true, profile: { select: { userId: true } } } } } });
  if (!interview || interview.scheduledAt <= now) return true;
  if (!STANDING.includes(job.event)) return interview.status !== "CANCELLED";
  if (interview.status === "CANCELLED" || interview.application.status !== "ACTIVE") return true;
  // أُزيل من المقابلة
  if (interview.application.profile.userId !== job.userId && !interview.interviewers.some((i) => i.userId === job.userId)) return true;
  // نص الرسالة يحمل الموعد أو المكان القديم، وللتعديل رسالته
  return (!!job.startsAt && job.startsAt !== interview.scheduledAt.toISOString()) || job.vars.place !== interviewPlace(interview);
}

/** إرسال رسالة واحدة: قالب شركة الرسالة، ثم قالب المجموعة إن عُدّل، وإلا القالب الافتراضي */
const LOGO_CID = "company-logo";

/** تعيد false إن لم تعد الرسالة لازمة */
export async function sendEmailJob(job: EmailJob): Promise<boolean> {
  const user = await db.user.findUnique({ where: { id: job.userId }, select: { email: true, name: true, locale: true, isActive: true } });
  // المستخدم حُذف أو عُطّل بعد إضافة الرسالة
  if (!user || !user.isActive) return false;
  // تغير البريد بعد طلب الاستعادة: لا يصل الرابط إلى صندوق غير الذي طلبه
  if (job.event === "auth.password_reset" && job.vars.email && job.vars.email !== user.email) return false;
  // أُعيد إسناده بعد إزالته: رسالة الإلغاء لم تعد صحيحة
  if (job.removed && job.interviewId) {
    const back = await db.interviewerOnInterview.findUnique({ where: { interviewId_userId: { interviewId: job.interviewId, userId: job.userId } } });
    if (back) return false;
  }
  // غادر بنك المواهب أو مدّد موافقته بعد إضافة الرسالة
  if (job.pool && !(await stillPooled(job.userId, job.pool))) return false;
  // حُذفت مع الطلب أو الحساب قبل أن يصل دورها
  const written = job.messageId ? await db.message.findUnique({ where: { id: job.messageId }, select: { body: true } }) : null;
  if (job.messageId && !written) return false;
  const locale = user.locale;
  const defaults = EMAIL_EVENTS[job.event];
  const { event, companyId } = job;
  const own = isCustomizable(event) && companyId ? await db.companyEmailTemplate.findUnique({ where: { companyId_event: { companyId, event } } }) : null;
  const custom = own ?? (isCustomizable(event) ? await db.emailTemplate.findUnique({ where: { event } }) : null);
  const template = {
    subject: (locale === "ar" ? custom?.subjectAr : custom?.subjectEn) || (locale === "ar" ? defaults.subjectAr : defaults.subjectEn),
    body: (locale === "ar" ? custom?.bodyAr : custom?.bodyEn) || (locale === "ar" ? defaults.bodyAr : defaults.bodyEn),
  };
  // قالب عدّلته الشركة قبل إضافة المهلة: لا تغيب عن المتقدم
  if (job.vars.deadline && !template.body.includes("{{deadline}}")) template.body += "\n\n{{deadline}}";
  const { name: company, logo } = await sender(job.companyId, locale);
  // رابط إعادة التعيين يُنشأ لحظة الإرسال، فلا يُحفظ الرمز في طابور المهام
  const vars =
    job.event === "auth.password_reset"
      ? { name: user.name ?? user.email, link: `${appUrl()}/${locale}/reset-password?token=${await createResetToken(job.userId)}` }
      : written
        ? { ...job.vars, message: written.body }
        : job.vars;
  // الشعار مرفق داخل الرسالة، فلا يطلبه برنامج البريد من الخادم ولا يكشف وقت فتحها. إن تعذرت قراءته تصل الرسالة باسم الشركة
  const image = logo ? await loadLogo(logo) : null;
  const message = renderEmail(template, vars, locale, { company, linkLabel: LINK_LABEL[locale], leaveLabel: LEAVE_LABEL[locale], logo: image && { cid: LOGO_CID, width: image.width, height: image.height } });

  const attachments: Mail.Attachment[] = image && logo ? [{ cid: LOGO_CID, filename: logo, content: image.content, contentType: image.contentType, contentDisposition: "inline" }] : [];
  if (job.interviewId) {
    const result = await interviewIcs(job.interviewId, !(await isStaff(job.userId)), job.removed);
    if (result) {
      attachments.push({
        filename: "interview.ics",
        content: result.ics,
        contentType: `text/calendar; charset=utf-8; method=${result.cancelled ? "CANCEL" : "PUBLISH"}`,
      });
    }
  }

  await getTransporter().sendMail({ from: mailFrom(), to: user.email, subject: message.subject, text: message.text, html: message.html, attachments }).catch((error: unknown) => {
    throw new MailFailure(error);
  });
  return true;
}

/** محاولة واحدة لرسالة من الطابور. ما تعذر نهائيًا يُسجل لمدير النظام بدل أن يختفي */
export async function deliverEmail({ data: job, retryCount, retryLimit, createdOn }: { data: EmailJob; retryCount: number; retryLimit: number; createdOn: Date }) {
  const queuedAt = job.resentFrom ? new Date(job.resentFrom) : createdOn;
  if ((retryCount > 0 || job.resentFrom) && (await isOutdated(job, queuedAt))) return;
  try {
    if (await sendEmailJob(job)) await markMail(null);
  } catch (error) {
    const cause = error instanceof MailFailure ? error.reason : null;
    const reason = mailReason(cause);
    if (isOutage(cause)) await markMail(reason);
    if (!isPermanent(cause) && retryCount < retryLimit) throw error;
    console.error("[worker] email not delivered", job.event, error);
    await recordUndelivered(job, queuedAt, cause);
  }
}

async function stillPooled(userId: string, { consentId, companyId }: NonNullable<EmailJob["pool"]>) {
  if (consentId) return (await db.talentConsent.count({ where: { id: consentId, ...liveConsent() } })) > 0;
  return (await db.candidateProfile.count({ where: { AND: [{ userId }, pooledWhere(companyId ? [companyId] : [])] } })) > 0;
}

/** اسم الشركة التي تخصها الرسالة وشعارها. رسائل الحساب، ككلمة المرور، باسم المجموعة أو الشركة الوحيدة */
async function sender(companyId: string | undefined, locale: "ar" | "en") {
  const companies = await db.company.findMany({ where: companyId ? { id: companyId } : { archivedAt: null }, select: { nameAr: true, nameEn: true, logo: true }, take: 2 });
  if (companies.length === 1) return { name: locale === "ar" ? companies[0].nameAr : companies[0].nameEn, logo: companies[0].logo };
  return { name: process.env.COMPANY_NAME || (locale === "ar" ? "نظام التوظيف" : "Recruitment"), logo: null };
}

async function isStaff(userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  return !!u && u.role !== "CANDIDATE";
}

/** تذكير قبل 24 ساعة من المقابلة، مرة واحدة لكل مقابلة */
export async function sendDueReminders(now = new Date()) {
  const due = await db.interview.findMany({
    where: {
      reminderSentAt: null,
      status: { in: ["SCHEDULED", "CONFIRMED"] },
      scheduledAt: { gt: now, lte: new Date(now.getTime() + 24 * 3600 * 1000) },
      application: { status: "ACTIVE" },
    },
    select: { id: true },
  });
  for (const { id } of due) {
    // نعلّم المقابلة أولًا حتى لا يتكرر التذكير عند تشغيل متزامن
    const claimed = await db.interview.updateMany({ where: { id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (claimed.count === 1) await notifyInterview(id, "interview.reminder");
  }
  return due.length;
}

/**
 * سياسة الاحتفاظ: حذف مستندات الطلبات المغلقة بعد أيام (افتراضيًا 30)، ثم حذف الطلبات المرفوضة والمنسحبة بعد مدة (افتراضيًا 12 شهرًا)،
 * والسير الذاتية القديمة غير المرتبطة بأي طلب، مع ملفاتها من التخزين. وتبقى سيرة من وافق على بنك المواهب ما دامت موافقته.
 */
export async function applyRetention(now = new Date()) {
  const documents = await purgeDocuments(now);
  if (documents) await logActivity({ actorId: null, action: "retention.applied", entityType: "System", entityId: "retention", metadata: { documents } });
  const months = retentionMonths();
  if (!months) return { applications: 0, resumes: 0 };
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);

  // من الإغلاق لا من آخر تعديل، فتقييم مرفوض قديم لا يمدد بقاء بياناته. وقت الإغلاق قد يغيب عن طلبات قديمة
  const closed = { status: { in: ["REJECTED", "WITHDRAWN"] }, OR: [{ closedAt: { lt: cutoff } }, { closedAt: null, updatedAt: { lt: cutoff } }] } satisfies Prisma.ApplicationWhereInput;
  // مدة المستندات قد تكون أطول أو موقوفة، فلا تبقى ملفات بلا سجل
  const files = await db.applicationRequirement.findMany({ where: { storageKey: { not: null }, application: closed }, select: { storageKey: true } });
  await deleteObjects(files.map((f) => f.storageKey!));
  const old = await db.application.findMany({ where: closed, select: { id: true, jobId: true } });
  let removed = 0;
  // تبقى أعداد كل وظيفة في تقريرها بعد حذف طلباتها
  for (const jobId of new Set(old.map((a) => a.jobId))) {
    const ids = old.flatMap((a) => (a.jobId === jobId ? [a.id] : []));
    removed += await db.$transaction(async (tx) => {
      const still = await archiveApplications(tx, { AND: [closed, { id: { in: ids } }] });
      return (await tx.application.deleteMany({ where: { id: { in: still } } })).count;
    }, { timeout: 60_000 });
  }
  const resumes = await db.resume.findMany({
    where: { createdAt: { lt: cutoff }, applications: { none: {} }, profile: { talentConsents: { none: liveConsent(now) } } },
    select: { id: true, storageKey: true },
  });
  if (resumes.length) {
    await deleteObjects(resumes.map((r) => r.storageKey));
    await db.resume.deleteMany({ where: { id: { in: resumes.map((r) => r.id) } } });
  }
  if (removed || resumes.length) {
    await logActivity({
      actorId: null,
      action: "retention.applied",
      entityType: "System",
      entityId: "retention",
      metadata: { applications: removed, resumes: resumes.length, months },
    });
  }
  return { applications: removed, resumes: resumes.length };
}

/** تشغيل العمال والمهام المجدولة داخل خادم التطبيق نفسه */
export async function startWorker() {
  const boss = await getBoss();
  // رسالة واحدة لكل مهمة، حتى لا تتكرر رسائل ناجحة عند إعادة محاولة رسالة فاشلة
  // خمسة عمال معًا: رفض 50 مرشحًا دفعة واحدة لا يؤخر بقية الرسائل دقائق
  await boss.work(EMAIL_QUEUE, { localConcurrency: 5, pollingIntervalSeconds: 1, includeMetadata: true }, async ([job]: JobWithMetadata<EmailJob>[]) => {
    await deliverEmail(job);
  });
  await boss.work(REMINDER_QUEUE, async () => {
    await sendDueReminders();
    await processInvites();
  });
  await boss.work(RETENTION_QUEUE, async () => {
    // خلل في مهمة لا يوقف ما بعدها، ومهلة طلبات البيانات نظامية فهي الأولى
    const failed: unknown[] = [];
    for (const task of [maintainDataRequests, maintainTalentPool, applyRetention, maintainApi, purgeUndelivered]) await task().catch((error: unknown) => failed.push(error));
    await mark(failed.length ? "maintenance_error" : "maintenance_ok");
    if (failed.length) throw new AggregateError(failed, "daily maintenance failed");
  });
  await boss.work(AUTOMATION_QUEUE, async () => {
    await mark("worker");
    await runAutomations();
  });
  const tz = process.env.APP_TIMEZONE || "Asia/Riyadh";
  await boss.schedule(REMINDER_QUEUE, "*/15 * * * *", null, { tz });
  await boss.schedule(AUTOMATION_QUEUE, "* * * * *", null, { tz });
  await boss.schedule(RETENTION_QUEUE, "0 3 * * *", null, { tz });
  startWebhooks();
  console.log("[worker] started");
}
