"use server";

import { revalidatePath, updateTag } from "next/cache";
import { hasLocale } from "next-intl";
import { db } from "@/lib/db";
import { companyArchived, companyFor } from "@/lib/companies";
import { covers, staffOf } from "@/lib/scope";
import { requireScoped } from "@/lib/scope-guard";
import { logActivity } from "@/lib/activity";
import { approvedJobStatus, cancelApproval, findPolicy, jobFacts, jobPolicy, pendingApproval, startApproval } from "@/lib/approvals";
import { notifyApprovalNeeded, notifyApprovalStep, notifyRecruiterAssigned, notifyReviewsRequested } from "@/lib/notify";
import { endOfZonedDay, zonedLocalToUtc } from "@/lib/pipeline";
import { rescoreApplications } from "@/lib/rescore";
import { rejectApplication } from "@/lib/reject";
import { DEPARTMENTS_TAG, JOBS_TAG, isHiringDone, makeSlug, remainingWhere } from "@/lib/jobs";
import { recordClosing } from "@/lib/job-report";
import { isComplete, isPreapproved, termsChanged } from "@/lib/job-terms";
import { stageRowsFor } from "@/lib/job-admin";
import { recruiterWhere } from "@/lib/requisitions";
import { inTransaction } from "@/lib/transaction";
import { jobCities } from "@/lib/cities";
import { OFFER_VIEWERS, STAFF_ROLES, allows, can } from "@/lib/roles";
import { departmentSchema, jobSchema } from "@/lib/validation";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { Prisma } from "@/generated/prisma/client";
import type { ClosureReason, JobStatus } from "@/generated/prisma/enums";

export type JobFormState = { error?: string; field?: string } | undefined;

function localeFrom(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

function parseList(raw: FormDataEntryValue | null): unknown {
  try {
    return JSON.parse(String(raw ?? "[]"));
  } catch {
    return null;
  }
}

export async function saveJobAction(
  _prev: JobFormState,
  formData: FormData,
): Promise<JobFormState> {
  const locale = localeFrom(formData);
  const user = await requireScoped(locale, ["jobs.edit"], formData);
  const jobId = String(formData.get("jobId") ?? "") || null;

  const parsed = jobSchema.safeParse({
    titleAr: formData.get("titleAr"),
    titleEn: formData.get("titleEn"),
    descriptionAr: formData.get("descriptionAr"),
    descriptionEn: formData.get("descriptionEn"),
    requirementsAr: formData.get("requirementsAr"),
    requirementsEn: formData.get("requirementsEn"),
    location: formData.get("location"),
    otherLocations: formData.getAll("otherLocations"),
    companyId: formData.get("companyId"),
    departmentId: formData.get("departmentId"),
    employmentType: formData.get("employmentType"),
    workplaceType: formData.get("workplaceType"),
    minExperience: formData.get("minExperience"),
    salaryMin: formData.get("salaryMin"),
    salaryMax: formData.get("salaryMax"),
    showSalary: formData.get("showSalary"),
    closesAt: formData.get("closesAt"),
    openings: formData.get("openings"),
    hiringManagerId: formData.get("hiringManagerId"),
    publishAt: formData.get("publishAt"),
    stageTemplateId: formData.get("stageTemplateId"),
    interviewType: formData.get("interviewType"),
    interviewMinutes: formData.get("interviewMinutes"),
    interviewLocation: formData.get("interviewLocation"),
    interviewUrl: formData.get("interviewUrl"),
    questions: parseList(formData.get("questions")),
    criteria: parseList(formData.get("criteria")),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.map(String).join(".");
    const known = ["salaryRange", "choiceNeedsOptions", "knockoutNeedsAnswer", "criterionDuplicate", "weightNeedsAnswer"];
    return {
      error: known.includes(issue?.message ?? "") ? issue!.message : "invalidField",
      field,
    };
  }
  const { questions, criteria, closesAt, publishAt: publishAtLocal, companyId: chosenCompany, departmentId, hiringManagerId, stageTemplateId, ...fields } = parsed.data;

  const closesAtDate = closesAt ? endOfZonedDay(closesAt) : null;
  const publishAt = publishAtLocal ? zonedLocalToUtc(publishAtLocal) : null;
  if (publishAtLocal && !publishAt) return { error: "invalidField", field: "publishAt" };
  if (publishAt && closesAtDate && publishAt >= closesAtDate) return { error: "publishAfterClose" };

  // الوظيفة القائمة تبقى في شركتها ولو أُرشفت، ما لم تُختر شركة أخرى
  const current = jobId ? await db.job.findUnique({ where: { id: jobId }, select: { companyId: true, requisition: { select: { id: true } } } }) : null;
  if (jobId && !current) return { error: "notFound" };
  const companyId = current && (!chosenCompany || chosenCompany === current.companyId) ? current.companyId : await companyFor(user, chosenCompany);
  if (!companyId) return { error: "invalidField", field: "companyId" };

  if (departmentId) {
    const dept = await db.department.findFirst({ where: { id: departmentId, companyId }, select: { id: true } });
    if (!dept) return { error: "invalidField", field: "departmentId" };
  }

  if (hiringManagerId) {
    const manager = await db.user.findFirst({ where: { id: hiringManagerId, isActive: true, role: { in: [...STAFF_ROLES] }, ...staffOf(companyId) }, select: { id: true } });
    if (!manager) return { error: "invalidField", field: "hiringManagerId" };
  }

  // شركة تشترط طلب الاحتياج لا تُضاف إليها وظيفة دونه، ولو بنقل وظيفة من شركة أخرى
  if (companyId !== current?.companyId && !current?.requisition && (await db.company.count({ where: { id: companyId, requireRequisition: true } }))) return { error: "requisitionRequired" };

  // الوظيفة الجديدة بلا اختيار تأخذ القالب الافتراضي، والقائمة بلا اختيار تبقي مراحلها
  const stageRows = stageTemplateId || !jobId ? await stageRowsFor(companyId, stageTemplateId) : undefined;
  if (stageRows === null) return { error: "templateMissing" };

  const data = {
    ...fields,
    companyId,
    departmentId: departmentId ?? null,
    hiringManagerId: hiringManagerId ?? null,
    requirementsAr: fields.requirementsAr ?? null,
    requirementsEn: fields.requirementsEn ?? null,
    minExperience: fields.minExperience ?? null,
    salaryMin: fields.salaryMin ?? null,
    salaryMax: fields.salaryMax ?? null,
    openings: fields.openings ?? null,
    interviewLocation: fields.interviewLocation ?? null,
    interviewUrl: fields.interviewUrl ?? null,
    publishAt,
    closesAt: closesAtDate,
  };
  const questionRows = questions.map((q, order) => ({ ...q, id: undefined, order }));
  const criterionRows = criteria.map((c, order) => ({ ...c, order }));

  let id: string;
  if (jobId) {
    const existing = await db.job.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        criteria: { orderBy: { order: "asc" }, select: { nameAr: true, nameEn: true, weight: true } },
      },
    });
    if (!existing) return { error: "notFound" };
    // تُستبدل المعايير عند تغيّرها فقط، حتى لا يفشل تقييم مفتوح بسبب تعديل آخر في الوظيفة.
    // التقييمات السابقة تحتفظ بأسماء معاييرها ودرجاتها
    const listed = (rows: typeof criteria) => rows.map((c) => [c.nameEn, c.nameAr, c.weight] as const);
    const criteriaChanged = JSON.stringify(listed(existing.criteria)) !== JSON.stringify(listed(criteria));

    let backToApproval = false;
    let requestId: string | null = null;
    let managerChanged = false;
    let weightsChanged = false;
    let oldWeights: number[] = [];
    let error = "stagesLocked";
    const saved = await inTransaction(async (tx) => {
      // قفل الوظيفة يؤخر أي طلب جديد حتى تنتهي المعاملة، فلا يصل طلب إلى مرحلة تُستبدل الآن
      await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${jobId} FOR UPDATE`;
      // ما حُذف من الطلبات بقيت أعداده لتقرير الوظيفة، فتبقى مراحلها وشركتها
      const applications = (await tx.application.count({ where: { jobId } })) + (await tx.jobArchive.count({ where: { jobId } }));
      if (stageRows && applications > 0) return false;
      const before = await tx.job.findUniqueOrThrow({ where: { id: jobId }, include: { requisition: { select: { approvedTerms: true } }, approvals: { where: { status: { in: ["PENDING", "APPROVED"] } }, select: { status: true } } } });
      // طلب لم يُعتمد يعدّله صاحبه من صفحته
      if (before.status === "REQUESTED") {
        error = "notFound";
        return false;
      }
      // المتقدمون قدموا إلى شركة بعينها، فلا تنتقل بياناتهم إلى فريق شركة أخرى
      if (before.companyId !== companyId && (applications > 0 || !covers(user, before.companyId))) {
        error = "companyLocked";
        return false;
      }
      // المدير المباشر يرى من يُرسل إليه من المرشحين وقد يعتمد عروضهم. من لا يملك ذلك لا يمنحه لنفسه دون اعتماد الوظيفة
      const reviewed = before.status !== "DRAFT" && before.status !== "SCHEDULED";
      const trusted = can(user, "jobs.approve") || (can(user, "candidates.manage") && allows(user, OFFER_VIEWERS));
      if (reviewed && !trusted && data.hiringManagerId === user.id && before.hiringManagerId !== user.id) {
        error = "managerSelf";
        return false;
      }
      const companyChanged = before.companyId !== companyId;
      if (companyChanged && (await companyArchived(tx, companyId))) {
        error = "companyLocked";
        return false;
      }
      managerChanged = before.hiringManagerId !== data.hiringManagerId;
      const changedTerms = termsChanged(before, data);
      const preapproved = isPreapproved(data, before.requisition);
      const chained = before.approvals.some((a) => a.status === "PENDING");
      // ما اعتمدته سلسلة لا يُرفع بعد النشر دونها
      const [old, next] = [jobFacts(before), jobFacts(data)];
      // ما لم يكن محددًا وقت الاعتماد يُعدّ تحديده رفعًا
      const raised = (["openings", "salary"] as const).some((k) => next[k] !== old[k] && (old[k] == null || next[k] == null || next[k] > old[k])) || (before.salaryMax != null && data.salaryMax == null);
      // تغيير النطاق لا يُسقط اعتماد عرض جُهّز متجاوزًا له
      if (before.salaryMax !== data.salaryMax && (await tx.offer.count({ where: { status: "DRAFT", rangeReason: { not: null }, application: { jobId, status: "ACTIVE" } } }))) {
        error = "offerAboveRangePending";
        return false;
      }
      // مدينة وُعد بها مرشح في عرض قائم لا تُحذف قبل تغيير عرضه
      const cities = jobCities(data);
      const several = jobCities(before).length < 2 && cities.length > 1;
      // عرض بلا مدينة هو لمدينة الوظيفة الوحيدة
      const unnamed = several && !cities.includes(before.location);
      if (await tx.offer.count({ where: { status: { in: ["DRAFT", "SENT"] }, OR: [{ location: { not: null, notIn: cities } }, ...(unnamed ? [{ location: null }] : [])], application: { jobId, status: "ACTIVE" } } })) {
        error = "offerCityPending";
        return false;
      }
      // من تقدّم أو جُهّز عرضه والوظيفة في مدينة واحدة فمدينته هي. updatedAt لا يتغير، فلا يسقط اعتماد عرض مفتوح
      if (several && before.location) await tx.$executeRaw`UPDATE "Application" SET "cities" = ARRAY[${before.location}] WHERE "jobId" = ${jobId} AND cardinality("cities") = 0`;
      // ومن عُيّن تبقى مدينته كما كانت ولو نُقلت الوظيفة بعده
      if (before.location && (several || before.location !== data.location)) {
        await tx.$executeRaw`UPDATE "Offer" SET "location" = ${before.location} FROM "Application" a WHERE a."id" = "Offer"."applicationId" AND a."jobId" = ${jobId} AND "Offer"."location" IS NULL AND (${several} OR a."status" = 'HIRED')`;
      }
      const live = before.status === "PUBLISHED" || before.status === "CLOSED";
      // الوظيفة المنشورة تظهر باسم شركتها، فلا يغيّرها من لا يملك النشر
      if (live && companyChanged && !can(user, "jobs.approve")) {
        error = "approvedTermsLocked";
        return false;
      }
      // ما نُشر باعتماد طلب احتياجه لم يراجع أحد إعلانه، فلا يغيّر أخصائيه ما اعتُمد بعد النشر
      if (live && before.requisition && changedTerms && !can(user, "jobs.approve")) {
        error = "requisitionTermsLocked";
        return false;
      }
      if (live && user.role !== "ADMIN" && (raised || companyChanged || next.departmentId !== old.departmentId)) {
        const approvedByChain = before.approvals.some((a) => a.status === "APPROVED");
        if ((approvedByChain && raised) || (await findPolicy("JOB", next, tx))) {
          error = "approvedTermsLocked";
          return false;
        }
      }
      // المجدولة معتمدة ولم تُنشر، فتعديل من لا يملك الاعتماد يعيدها إلى المدير، وتغيير ما اعتُمد يعيد السلسلة من أولها
      const waiting = before.status === "PENDING_APPROVAL" || before.status === "SCHEDULED";
      // وما طابق طلب الاحتياج المعتمد يبقى مجدولًا
      const settled = before.status === "SCHEDULED" && preapproved;
      backToApproval = before.status === "SCHEDULED" && !settled && !can(user, "jobs.approve");
      if (waiting && !settled && (backToApproval || changedTerms)) {
        const started = await startApproval(tx, { kind: "JOB", jobId }, next, data.hiringManagerId, user.id, { always: !!before.requisition });
        if ("error" in started) {
          error = started.error;
          return false;
        }
        requestId = started.requestId;
        backToApproval ||= chained || !!requestId;
      }
      // أي تغيير يُسقط ما اعتُمد، فلا يعود رقم سابق دون اعتماد. والاعتماد التالي يحفظ ما وافق عليه
      if (before.requisition && changedTerms) await tx.requisition.update({ where: { jobId }, data: { approvedTerms: Prisma.DbNull } });
      // أخصائي لا يعمل على الشركة الجديدة: يتولاها من نقلها
      const moved = companyChanged && !(before.recruiterId && (await tx.user.count({ where: { AND: [{ id: before.recruiterId }, recruiterWhere(companyId)] } })));
      await tx.job.update({ where: { id: jobId }, data: { ...data, ...(moved ? { recruiterId: user.id } : {}), ...(backToApproval ? { status: "PENDING_APPROVAL" as const } : {}) } });
      // تغيّر الشواغر أو الموعد يبدأ حسابًا جديدًا، فلا يمنع إجراء سابق القاعدة من العمل ثانية
      const reset = [
        ...(before.openings !== data.openings ? ["job_filled"] : []),
        ...(before.closesAt?.getTime() !== data.closesAt?.getTime() ? ["job_expired", "job_low_applications"] : []),
      ];
      if (reset.length) {
        await tx.$executeRaw`
          UPDATE "AutomationRun" SET "dedupeKey" = "dedupeKey" || ':' || "id"
          WHERE "jobId" = ${jobId} AND "ruleKey" = ANY(${reset}) AND "status" IN ('DONE', 'DISMISSED') AND "dedupeKey" NOT LIKE '%:' || "id"`;
      }
      if (stageRows) {
        await tx.pipelineStage.deleteMany({ where: { jobId } });
        for (const s of stageRows) await tx.pipelineStage.create({ data: { ...s, jobId } });
      }
      // أسئلة الفرز تُقفل بعد وصول أول طلب، حتى لا تختلف الإجابات عن الأسئلة
      if (applications === 0) {
        await tx.screeningQuestion.deleteMany({ where: { jobId } });
        if (questionRows.length) {
          await tx.screeningQuestion.createMany({
            data: questionRows.map((q) => ({ ...q, jobId })),
          });
        }
      } else {
        // الأوزان وحدها تُعدّل بعد وصول الطلبات، وتُحسب نقاط الجميع من جديد بالأوزان نفسها
        const asked = await tx.screeningQuestion.findMany({ where: { jobId }, orderBy: { order: "asc" } });
        // نموذج فُتح قبل وصول أول طلب قد يحمل أسئلة أخرى، فلا نضع أوزانها على غيرها
        const same = asked.length === questions.length && asked.every((q, i) => q.id === questions[i].id && QUESTION_TERMS.every((k) => String(q[k] ?? "") === String(questions[i][k] ?? "")));
        if (!same) {
          error = "questionsChanged";
          return false;
        }
        const changed = asked.flatMap((q, i) => (q.weight !== questions[i].weight ? [{ id: q.id, weight: questions[i].weight }] : []));
        for (const { id: questionId, weight } of changed) await tx.screeningQuestion.update({ where: { id: questionId }, data: { weight } });
        weightsChanged = changed.length > 0;
        oldWeights = asked.map((q) => q.weight);
        if (weightsChanged) await rescoreApplications(tx, jobId);
      }
      if (criteriaChanged) {
        await tx.jobCriterion.deleteMany({ where: { jobId } });
        await tx.jobCriterion.createMany({ data: criterionRows.map((c) => ({ ...c, jobId })) });
      }
      return true;
      // حساب نقاط آلاف الطلبات قد يتجاوز المهلة الافتراضية
    }, { timeout: 30_000 });
    if (!saved) return { error };
    id = jobId;
    await logActivity({ actorId: user.id, action: "job.updated", entityType: "Job", entityId: id });
    if (weightsChanged) await logActivity({ actorId: user.id, action: "job.weights_changed", entityType: "Job", entityId: id, metadata: { from: oldWeights, to: questions.map((q) => q.weight) } });
    if (criteriaChanged) await logActivity({ actorId: user.id, action: "job.criteria_changed", entityType: "Job", entityId: id, metadata: { from: listed(existing.criteria), to: listed(criteria) } });
    if (managerChanged) {
      // المدير الجديد يرث المرشحين الذين ينتظرون رأي سابقه
      const waiting = await db.managerReview.count({ where: { status: "PENDING", application: { jobId, status: "ACTIVE" } } });
      if (waiting) await notifyReviewsRequested(jobId, waiting, user.id);
    }
    if (requestId) await notifyApprovalStep(requestId, "requested");
    else if (backToApproval) await notifyApprovalNeeded("job", id, user.id);
  } else {
    const job = await db.job.create({
      data: {
        ...data,
        slug: makeSlug(fields.titleEn),
        createdById: user.id,
        recruiterId: user.id,
        stages: { create: stageRows! },
        questions: { create: questionRows },
        criteria: { create: criterionRows },
      },
      select: { id: true },
    });
    id = job.id;
    await logActivity({ actorId: user.id, action: "job.created", entityType: "Job", entityId: id });
  }

  updateTag(JOBS_TAG);
  return redirect({ href: `/dashboard/jobs/${id}`, locale });
}

/** ما يُقفل من السؤال بعد أول طلب. الوزن وحده يُعدّل */
const QUESTION_TERMS = ["textAr", "textEn", "type", "options", "requiredAnswer", "isKnockout"] as const;

type Transition = "submit" | "approve" | "reject" | "withdraw" | "publishNow" | "unschedule" | "reopen";

const TRANSITIONS: Record<
  Transition,
  { from: JobStatus[]; to: JobStatus; approverOnly: boolean }
> = {
  submit: { from: ["DRAFT", "PENDING_APPROVAL"], to: "PENDING_APPROVAL", approverOnly: false },
  approve: { from: ["DRAFT", "PENDING_APPROVAL"], to: "PUBLISHED", approverOnly: true },
  reject: { from: ["PENDING_APPROVAL"], to: "DRAFT", approverOnly: true },
  withdraw: { from: ["PENDING_APPROVAL"], to: "DRAFT", approverOnly: false },
  publishNow: { from: ["SCHEDULED"], to: "PUBLISHED", approverOnly: true },
  unschedule: { from: ["SCHEDULED"], to: "DRAFT", approverOnly: true },
  reopen: { from: ["CLOSED"], to: "PUBLISHED", approverOnly: true },
};

export async function changeJobStatusAction(formData: FormData) {
  const locale = localeFrom(formData);
  const user = await requireScoped(locale, ["jobs.edit", "jobs.approve"], formData);
  const jobId = String(formData.get("jobId") ?? "");
  const transition = String(formData.get("transition") ?? "") as Transition;
  const rule = TRANSITIONS[transition];
  if (!rule || !jobId) return;
  if (!can(user, rule.approverOnly ? "jobs.approve" : "jobs.edit")) return;

  const subject = { kind: "JOB", jobId } as const;
  let to: JobStatus = rule.to;
  let from: JobStatus = rule.to;
  let requestId: string | null = null;
  const changed = await inTransaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${jobId} FOR UPDATE`;
    const job = await tx.job.findUnique({ where: { id: jobId }, include: { requisition: { select: { approvedTerms: true } } } });
    if (!job || !rule.from.includes(job.status)) return false;
    if (["submit", "approve", "publishNow", "reopen"].includes(transition) && (await companyArchived(tx, job.companyId))) return false;
    if ((transition === "submit" || transition === "approve") && !isComplete(job)) return false;
    from = job.status;
    // اعتُمد طلب احتياجها ولم يتغير ما اعتُمد: تُنشر دون اعتماد ثانٍ
    const preapproved = isPreapproved(job, job.requisition);

    const pending = await pendingApproval(subject, tx);
    if (transition === "submit" && preapproved && !pending) to = approvedJobStatus(job.publishAt);
    else if (transition === "submit") {
      // وظيفة كانت تنتظر اعتمادًا عاديًا ثم أُنشئت سلسلة تنطبق عليها: تُرسل إلى معتمديها
      if (job.status === "PENDING_APPROVAL" && (pending || !(await jobPolicy(job, tx)))) return false;
      const started = await startApproval(tx, subject, jobFacts(job), job.hiringManagerId, user.id, { always: !!job.requisition });
      // الصفحة تعرض السبب بدل زر الإرسال
      if ("error" in started) return false;
      requestId = started.requestId;
    }
    if (transition === "approve") {
      // وظيفة لها سلسلة لا يعتمدها شخص واحد
      if (pending || (!preapproved && (await jobPolicy(job, tx)))) return false;
      to = approvedJobStatus(job.publishAt);
    }
    if (transition === "reopen") {
      // أُلغيت قبل نشرها: تعود مسودة، فلا تُنشر إلا باعتماد
      if (!job.publishedAt) to = "DRAFT";
      await tx.jobClosing.deleteMany({ where: { jobId } });
    }
    // طلب في سلسلة يرفضه معتمد خطوته بسبب مكتوب، ويسحبه من قدّمه فقط
    if (transition === "reject" && pending) return false;
    if (transition === "withdraw") {
      if (!pending?.submitterIds.includes(user.id)) return false;
      await cancelApproval(subject, tx);
    }
    // أعادها من يعتمد الوظائف: لا تُنشر من جديد إلا باعتماد
    if ((transition === "reject" || transition === "unschedule") && job.requisition) await tx.requisition.update({ where: { jobId }, data: { approvedTerms: Prisma.DbNull } });

    await tx.job.update({
      where: { id: jobId },
      data: { status: to, ...(to === "PUBLISHED" && !job.publishedAt ? { publishedAt: new Date() } : {}) },
    });
    return true;
  });
  if (!changed) return;
  await logActivity({
    actorId: user.id,
    action: `job.${transition}`,
    entityType: "Job",
    entityId: jobId,
    metadata: { from, to },
  });
  if (requestId) await notifyApprovalStep(requestId, "requested");
  else if (to === "PENDING_APPROVAL") await notifyApprovalNeeded("job", jobId, user.id);
  updateTag(JOBS_TAG);
}

const MANUAL_REASONS: ClosureReason[] = ["FILLED", "ENOUGH_APPLICANTS", "CANCELLED"];

/** إغلاق وظيفة بسبب مسجل. ما لم يُنشر بعد لا يُغلق إلا إلغاءً، والإلغاء يحتاج سببًا مكتوبًا */
export async function closeJobAction(_prev: JobFormState, formData: FormData): Promise<JobFormState> {
  const user = await requireScoped(localeFrom(formData), ["jobs.approve"], formData);
  const jobId = String(formData.get("jobId") ?? "");
  const reason = MANUAL_REASONS.find((r) => r === formData.get("reason"));
  const note = String(formData.get("note") ?? "").trim().slice(0, 1000);
  if (!reason) return { error: "closeReasonRequired" };
  const cancelled = reason === "CANCELLED";
  if (cancelled && note.length < 3) return { error: "cancelNoteRequired" };

  let from: JobStatus = "PUBLISHED";
  const closed = await inTransaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${jobId} FOR UPDATE`;
    const job = await tx.job.findUnique({ where: { id: jobId }, select: { status: true, requisition: { select: { id: true } } } });
    if (!job) return false;
    from = job.status;
    if (from !== "PUBLISHED") {
      if (!cancelled || !["DRAFT", "PENDING_APPROVAL", "SCHEDULED"].includes(from)) return false;
      await cancelApproval({ kind: "JOB", jobId }, tx);
      // إن عادت الحاجة تُعتمد من جديد
      if (job.requisition) await tx.requisition.update({ where: { jobId }, data: { approvedTerms: Prisma.DbNull } });
    }
    await tx.job.update({ where: { id: jobId }, data: { status: "CLOSED" } });
    await recordClosing(tx, jobId, { reason, note, closedById: user.id });
    return true;
  });
  if (!closed) return { error: "closeChanged" };
  // دعوة لم تُحجز لا معنى لها بعد الإلغاء. والمقابلات المحجوزة تُلغى مع الاعتذار
  if (cancelled) await db.interviewInvite.updateMany({ where: { application: { jobId }, status: { in: ["OPEN", "EXPIRED"] } }, data: { status: "CANCELLED" } });
  await logActivity({ actorId: user.id, action: cancelled ? "job.cancelled" : "job.close", entityType: "Job", entityId: jobId, metadata: { from, to: "CLOSED", reason } });
  updateTag(JOBS_TAG);
  revalidatePath("/[locale]/dashboard", "layout");
}

/** تغيير الأخصائي المسؤول عن وظيفة: لمن يعتمد الوظائف. ومن يعدّلها يستلم وظيفة بلا مسؤول */
export async function setRecruiterAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["jobs.edit", "jobs.approve"], formData);
  const jobId = String(formData.get("jobId") ?? "");
  const recruiterId = String(formData.get("recruiterId") ?? "");
  const manages = can(user, "jobs.approve");
  if (!manages && recruiterId !== user.id) return;
  const job = await db.job.findUnique({ where: { id: jobId }, select: { companyId: true, recruiterId: true } });
  if (!job || job.recruiterId === recruiterId) return;
  if (!(await db.user.count({ where: { AND: [{ id: recruiterId }, recruiterWhere(job.companyId)] } }))) return;
  const { count } = await db.job.updateMany({ where: { id: jobId, status: { not: "REQUESTED" }, companyId: job.companyId, recruiterId: manages ? job.recruiterId : null }, data: { recruiterId } });
  if (count !== 1) return;
  await logActivity({ actorId: user.id, action: "job.recruiter_changed", entityType: "Job", entityId: jobId, metadata: { from: job.recruiterId, to: recruiterId } });
  if (recruiterId !== user.id) await notifyRecruiterAssigned(jobId);
  revalidatePath("/[locale]/dashboard", "layout");
}

/** بعد اكتمال التعيين أو إلغاء الوظيفة: اعتذار لبقية المرشحين دفعة واحدة، عدا من لديه عرض */
export async function rejectRemainingAction(formData: FormData) {
  const user = await requireScoped(localeFrom(formData), ["candidates.manage"], formData);
  const jobId = String(formData.get("jobId") ?? "");
  const job = await db.job.findUnique({
    where: { id: jobId },
    select: {
      status: true,
      openings: true,
      closing: { select: { reason: true } },
      applications: { where: remainingWhere, select: { id: true } },
      _count: { select: { applications: { where: { status: "HIRED" } } } },
    },
  });
  if (!job || !isHiringDone(job, job._count.applications)) return;
  const reason = job.closing?.reason === "CANCELLED" ? "positionCancelled" : "positionFilled";
  for (const { id } of job.applications) await rejectApplication(user.id, id, reason, undefined, { ...remainingWhere, job: { status: "CLOSED" } });
  revalidatePath("/[locale]/dashboard", "layout");
}

/** إضافة قسم، أو تعديل اسمه وقطاعه. القسم لا ينتقل إلى شركة أخرى */
export async function saveDepartmentAction(
  _prev: JobFormState,
  formData: FormData,
): Promise<JobFormState & { ok?: boolean }> {
  const locale = localeFrom(formData);
  const user = await requireScoped(locale, ["settings.manage"], formData);
  const parsed = departmentSchema.safeParse({
    nameAr: formData.get("nameAr"),
    nameEn: formData.get("nameEn"),
    sector: formData.get("sector") ?? "",
  });
  if (!parsed.success) return { error: "invalidField" };

  const id = String(formData.get("departmentId") ?? "");
  if (id) {
    // تعديل زميل بعد فتح الصفحة لا يُمحى بصمت
    const version = new Date(String(formData.get("version") ?? ""));
    if (Number.isNaN(version.getTime())) return { error: "notFound" };
    const { count } = await db.department.updateMany({ where: { id, updatedAt: version, ...(user.companyId ? { companyId: user.companyId } : {}) }, data: parsed.data });
    if (count !== 1) return { error: "notFound" };
    await logActivity({ actorId: user.id, action: "department.updated", entityType: "Department", entityId: id, metadata: parsed.data });
    updateTag(DEPARTMENTS_TAG);
    // اسم القسم يظهر في إعلان وظائفه
    updateTag(JOBS_TAG);
    revalidatePath("/[locale]/dashboard", "layout");
    return { ok: true };
  }
  const companyId = await companyFor(user, String(formData.get("companyId") ?? ""));
  if (!companyId) return { error: "invalidField" };
  const dept = await db.department.create({ data: { ...parsed.data, companyId } });
  await logActivity({
    actorId: user.id,
    action: "department.created",
    entityType: "Department",
    entityId: dept.id,
  });
  updateTag(DEPARTMENTS_TAG);
  return { ok: true };
}
