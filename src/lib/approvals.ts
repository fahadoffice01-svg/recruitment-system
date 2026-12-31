import "server-only";
import { isOfferCity } from "@/lib/cities";
import { db } from "@/lib/db";
import { closeInvites } from "@/lib/interviews";
import { logActivity } from "@/lib/activity";
import { isAboveRange, selectPolicy, type ApprovalFacts } from "@/lib/approval-policy";
import type { CurrentUser } from "@/lib/dal";
import { notifyApprovalDecided, notifyApprovalStep, notifyOffer, notifyRecruiterAssigned } from "@/lib/notify";
import { offerExpiry } from "@/lib/offers";
import { termsOf } from "@/lib/job-terms";
import { pickRecruiter } from "@/lib/requisitions";
import { isOfferBlocked } from "@/lib/requirements";
import { covers } from "@/lib/scope";
import { can, holdersOf, permissionsOf, type Permission } from "@/lib/roles";
import { inTransaction } from "@/lib/transaction";
import { Prisma } from "@/generated/prisma/client";
import type { ApprovalKind, ApproverType, Role } from "@/generated/prisma/enums";

const KINDS = ["JOB", "OFFER"] as const satisfies readonly ApprovalKind[];
/** الصلاحية التي تخوّل البت في خطوة مدير التوظيف */
const APPROVES = { JOB: "jobs.approve", OFFER: "offers.approve" } as const satisfies Record<ApprovalKind, Permission>;

type Tx = Prisma.TransactionClient;
type Subject = { kind: "JOB"; jobId: string } | { kind: "OFFER"; applicationId: string };

const subjectWhere = (s: Subject) => (s.kind === "JOB" ? { jobId: s.jobId } : { applicationId: s.applicationId });

/** حقائق الوظيفة التي تُقارن بها السلاسل: أعلى راتب في النطاق، أو أدناه إن لم يُحدد غيره */
export function jobFacts(job: { companyId: string; departmentId: string | null; salaryMin: number | null; salaryMax: number | null; openings: number | null }): ApprovalFacts {
  return { companyId: job.companyId, departmentId: job.departmentId, salary: job.salaryMax ?? job.salaryMin, currency: "SAR", openings: job.openings, aboveRange: false };
}

type OfferJob = { companyId: string; departmentId: string | null; openings: number | null; salaryMax: number | null; salaryCurrency: string | null };
export const offerJobSelect = { companyId: true, departmentId: true, openings: true, salaryMax: true, salaryCurrency: true, location: true, otherLocations: true } satisfies Prisma.JobSelect;

export function offerFacts(job: OfferJob, offer: { salary: number; currency: string }): ApprovalFacts {
  return { companyId: job.companyId, departmentId: job.departmentId, openings: job.openings, salary: offer.salary, currency: offer.currency, aboveRange: isAboveRange(job, offer.salary, offer.currency) };
}

type Policy = { nameAr: string; nameEn: string; steps: { type: ApproverType; userId: string | null }[] };

const REQUISITION_POLICY: Policy = { nameAr: "اعتماد طلب الاحتياج", nameEn: "Hiring request approval", steps: [{ type: "HR_MANAGER", userId: null }] };

/** السلسلة التي تنطبق. تجاوز النطاق دون سلسلة تخصه يضيف خطوة مدير التوظيف، فلا يمر بلا اعتماد شخص آخر */
export async function findPolicy(kind: ApprovalKind, facts: ApprovalFacts, tx: Tx = db): Promise<Policy | null> {
  const policies = await tx.approvalPolicy.findMany({ where: { kind }, include: { steps: { orderBy: { order: "asc" } } } });
  const policy = selectPolicy(policies, facts);
  if (!facts.aboveRange || policy?.aboveRange || policy?.steps.some((s) => s.type === "HR_MANAGER")) return policy;
  return {
    nameAr: policy?.nameAr ?? "تجاوز نطاق الراتب",
    nameEn: policy?.nameEn ?? "Above the salary range",
    steps: [...(policy?.steps ?? []), { type: "HR_MANAGER", userId: null }],
  };
}

/** ما يعتمد الوظيفة قبل نشرها. ما جاء من طلب احتياج وتغيّر يحتاج دائمًا معتمدًا غير من قدّمه، ولو بلا سلسلة */
export async function jobPolicy(job: Parameters<typeof jobFacts>[0] & { requisition: object | null }, tx: Tx = db): Promise<Policy | null> {
  return (await findPolicy("JOB", jobFacts(job), tx)) ?? (job.requisition ? REQUISITION_POLICY : null);
}

export function pendingApproval(subject: Subject, tx: Tx = db) {
  return tx.approvalRequest.findFirst({ where: { ...subjectWhere(subject), status: "PENDING" }, select: { id: true, submitterIds: true } });
}

export async function cancelApproval(subject: Subject, tx: Tx) {
  await tx.approvalRequest.updateMany({ where: { ...subjectWhere(subject), status: "PENDING" }, data: { status: "CANCELLED", decidedAt: new Date() } });
}

/**
 * بدء سلسلة اعتماد إن انطبقت سلسلة على الطلب. تُستدعى داخل معاملة قفلت الوظيفة أو الطلب.
 * الخطوات تُنسخ وقت البدء، فلا يغيّرها تعديل السلسلة لاحقًا.
 * always لطلب الاحتياج: بلا سلسلة منطبقة يعتمده مدير توظيف.
 * تعيد معرّف الطلب، أو null إن لم تنطبق سلسلة، أو hiringManagerMissing إن احتاجت مديرًا مباشرًا لم يُحدد.
 */
export async function startApproval(
  tx: Tx,
  subject: Subject,
  facts: ApprovalFacts,
  hiringManagerId: string | null,
  requesterId: string,
  { always = false } = {},
): Promise<{ requestId: string | null } | { error: "hiringManagerMissing" }> {
  // من قدّم الطلب سابقًا يبقى ممنوعًا من اعتماده، ولو أعاد زميل إرساله
  const previous = await tx.approvalRequest.findFirst({ where: subjectWhere(subject), orderBy: { createdAt: "desc" }, select: { submitterIds: true } });
  const submitterIds = [...new Set([...(previous?.submitterIds ?? []), requesterId])];
  await cancelApproval(subject, tx);
  const policy = (await findPolicy(subject.kind, facts, tx)) ?? (always ? REQUISITION_POLICY : null);
  if (!policy) return { requestId: null };
  if (!hiringManagerId && policy.steps.some((s) => s.type === "HIRING_MANAGER")) return { error: "hiringManagerMissing" };

  const submitters = await tx.user.findMany({ where: { id: { in: submitterIds } }, select: { id: true, manager: { select: { id: true, isActive: true, companyId: true } } } });
  const { companyId } = await tx.job.findFirstOrThrow({ where: subject.kind === "JOB" ? { id: subject.jobId } : { applications: { some: { id: subject.applicationId } } }, select: { companyId: true } });
  const request = await tx.approvalRequest.create({
    data: {
      kind: subject.kind,
      ...subjectWhere(subject),
      policyNameAr: policy.nameAr,
      policyNameEn: policy.nameEn,
      requestedById: requesterId,
      submitterIds,
      steps: {
        create: policy.steps.map((s, order) => {
          let approverId = s.type === "HIRING_MANAGER" ? hiringManagerId : s.userId;
          // لا يعتمد أحد طلبه: خطوته تنتقل إلى مديره، ما لم يكن من شركة أخرى
          const manager = submitters.find((u) => u.id === approverId)?.manager;
          if (manager?.isActive && covers(manager, companyId) && !submitterIds.includes(manager.id)) approverId = manager.id;
          return { order, type: s.type, approverId, ...(order === 0 ? { status: "PENDING" as const, activatedAt: new Date() } : {}) };
        }),
      },
    },
    select: { id: true },
  });
  return { requestId: request.id };
}

/**
 * الخطوات التي يستطيع المستخدم البت فيها الآن: المعتمد نفسه، ومن أنابه، ومن صُعّدت إليه، ومدراء التوظيف في شركة الوظيفة أو المجموعة لخطوتهم.
 * صاحب الطلب لا يعتمد طلبه، حتى بالإنابة. ومدير النظام يستطيع البت في الباقي حتى لا يتوقف طلب.
 */
export async function decidableSteps(user: CurrentUser, scope: "mine" | "all" = "all"): Promise<Prisma.ApprovalStepWhereInput> {
  const now = new Date();
  const isAdmin = user.role === "ADMIN";
  const [delegators, otherAdmins, managers] = await Promise.all([
    db.user.findMany({ where: { delegateId: user.id, delegateUntil: { gt: now }, isActive: true }, select: { id: true, role: true, customRole: { select: { permissions: true } }, companyId: true } }),
    isAdmin ? db.user.count({ where: { role: "ADMIN", isActive: true, id: { not: user.id } } }) : 1,
    Promise.all(
      KINDS.map(async (kind) => ({
        kind,
        companies: isAdmin ? await db.user.findMany({ where: { ...holdersOf(APPROVES[kind]), isActive: true }, distinct: ["companyId"], select: { companyId: true } }) : [],
      })),
    ),
  ]);
  const ofCompanies = (job: Prisma.JobWhereInput): Prisma.ApprovalRequestWhereInput => ({ OR: [{ job }, { application: { job } }] });
  // وظائف لا أحد نشطًا يعتمد هذا النوع لشركتها ولا للمجموعة
  const unmanaged: Prisma.ApprovalStepWhereInput[] = managers.flatMap(({ kind, companies }) =>
    companies.some((m) => !m.companyId) ? [] : [{ request: { kind, ...ofCompanies({ companyId: { notIn: companies.flatMap((m) => m.companyId ?? []) } }) } }],
  );
  // خطوة مدير التوظيف لمن له صلاحية اعتماد نوعها. مدير النظام يراها ضمن الكل لا ضمن ما ينتظره
  const kindsOf = (owner: { role: Role; permissions: readonly Permission[] }) => (owner.role === "ADMIN" ? [] : KINDS.filter((kind) => can(owner, APPROVES[kind])));
  const direct: Prisma.ApprovalStepWhereInput[] = [
    ...[user, ...delegators.map((d) => ({ ...d, permissions: permissionsOf(d) }))].map((owner) => ({
      AND: [
        // لا ينيب أحد غيره لاعتماد طلب قدّمه بنفسه
        ...(owner.id === user.id ? [] : [{ request: { NOT: { submitterIds: { has: owner.id } } } }]),
        // معتمد نُقل إلى شركة أخرى لا يرى طلبات شركته السابقة، وتصل خطوته إلى مدراء النظام
        ...(owner.companyId ? [{ request: ofCompanies({ companyId: owner.companyId }) }] : []),
      ],
      OR: [{ approverId: owner.id }, { escalatedToId: owner.id }, { type: "HR_MANAGER" as const, request: { kind: { in: kindsOf(owner) } } }],
    })),
    // ما صُعّد ولا مدير لصاحبه يصل إلى مدراء النظام
    ...(isAdmin ? [{ escalatedAt: { not: null }, escalatedToId: null }] : []),
  ];
  const notMine: Prisma.ApprovalStepWhereInput = { request: { NOT: { submitterIds: { has: user.id } } } };
  // المدير الوحيد للنظام مستثنى حتى لا يتعطل طلبه نهائيًا، إلا خطوة يستطيع مدير توظيف آخر البت فيها ولم تُصعّد
  const ownRequests: Prisma.ApprovalStepWhereInput =
    isAdmin && otherAdmins === 0 ? { OR: [notMine, { type: { not: "HR_MANAGER" } }, { escalatedAt: { not: null } }, ...unmanaged] } : notMine;
  return {
    status: "PENDING",
    AND: [
      {
        request: {
          status: "PENDING",
          OR: [{ kind: "JOB" }, { application: { status: "ACTIVE" } }],
        },
      },
      ownRequests,
      ...(isAdmin && scope === "all" ? [] : [{ OR: direct }]),
    ],
  };
}

/** إرسال العرض: ينقل المرشح إلى مرحلة العرض. على المستدعي قفل الطلب والتحقق من المتطلبات قبله. seen يضمن أن الشروط المُرسلة هي التي رآها المعتمد */
export async function sendOffer(tx: Tx, applicationId: string, seen?: Date): Promise<boolean> {
  const app = await tx.application.findUnique({ where: { id: applicationId }, select: { jobId: true, job: { select: { companyId: true } } } });
  if (!app) return false;
  const now = new Date();
  const stage = await tx.pipelineStage.findFirst({ where: { jobId: app.jobId, kind: "OFFER" }, orderBy: { order: "asc" }, select: { id: true } });
  const active = await tx.application.updateMany({
    where: { id: applicationId, status: "ACTIVE" },
    data: stage ? { stageId: stage.id, stageEnteredAt: new Date() } : { status: "ACTIVE" },
  });
  const claimed = await tx.offer.updateMany({
    where: { applicationId, status: "DRAFT", ...(seen ? { updatedAt: seen } : {}) },
    data: { status: "SENT", sentAt: now, expiresAt: await offerExpiry(tx, app.job.companyId, now) },
  });
  await closeInvites(tx, applicationId);
  return active.count === 1 && claimed.count === 1;
}

/** الحالة بعد اكتمال الاعتماد: قبل موعد النشر المحدد تُجدول الوظيفة، والأتمتة تنشرها في موعدها */
export function approvedJobStatus(publishAt: Date | null) {
  return publishAt && publishAt > new Date() ? ("SCHEDULED" as const) : ("PUBLISHED" as const);
}

type StepError = "offerCity" | "stepChanged" | "rangeChanged" | "requirementsMissing";

/** قرار في خطوة. الموافقة الأخيرة تنشر الوظيفة أو ترسل العرض، والرفض يعيد الطلب إلى صاحبه */
export async function decideStep(user: CurrentUser, stepId: string, approve: boolean, comment: string | null): Promise<{ error?: StepError }> {
  const step = await db.approvalStep.findFirst({
    where: { AND: [{ id: stepId }, await decidableSteps(user)] },
    select: { id: true, order: true, request: { select: { id: true, kind: true, jobId: true, applicationId: true } } },
  });
  if (!step) return { error: "stepChanged" };
  const { id: requestId, jobId, applicationId } = step.request;
  let finished = !approve;
  let error: StepError = "stepChanged";
  let requisition = false;

  const ok = await inTransaction(async (tx) => {
    // القفل نفسه الذي يأخذه تعديل الوظيفة أو العرض، فلا يُعتمد محتوى يتغير الآن
    if (jobId) await tx.$queryRaw`SELECT "id" FROM "Job" WHERE "id" = ${jobId} FOR UPDATE`;
    else await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
    const now = new Date();
    const claimed = await tx.approvalStep.updateMany({
      where: { id: stepId, status: "PENDING", request: { status: "PENDING" } },
      data: { status: approve ? "APPROVED" : "REJECTED", decidedById: user.id, decidedAt: now, comment },
    });
    if (claimed.count !== 1) return false;
    if (approve) {
      const next = await tx.approvalStep.findFirst({ where: { requestId, status: "WAITING" }, orderBy: { order: "asc" }, select: { id: true } });
      if (next) {
        await tx.approvalStep.update({ where: { id: next.id }, data: { status: "PENDING", activatedAt: now } });
        return true;
      }
      finished = true;
    }
    await tx.approvalRequest.update({ where: { id: requestId }, data: { status: approve ? "APPROVED" : "REJECTED", decidedAt: now } });
    if (jobId) {
      const job = await tx.job.findUniqueOrThrow({ where: { id: jobId }, include: { requisition: { select: { id: true } } } });
      requisition = job.status === "REQUESTED";
      if (requisition) {
        // الاعتماد يحوّل الطلب إلى مسودة لدى أخصائي، ويحفظ ما اعتُمد. والرفض يبقيه عند صاحبه
        if (approve) {
          await tx.requisition.update({ where: { jobId }, data: { approvedTerms: termsOf(job), approvedAt: now } });
          await tx.job.update({ where: { id: jobId }, data: { status: "DRAFT", recruiterId: await pickRecruiter(tx, job) } });
        }
        return true;
      }
      if (job.requisition) await tx.requisition.update({ where: { jobId }, data: { approvedTerms: approve ? termsOf(job) : Prisma.DbNull } });
      const status = approve ? approvedJobStatus(job.publishAt) : "DRAFT";
      const moved = await tx.job.updateMany({
        where: { id: jobId, status: "PENDING_APPROVAL" },
        data: { status, ...(status === "PUBLISHED" && !job.publishedAt ? { publishedAt: now } : {}) },
      });
      return moved.count === 1;
    }
    if (!approve) return true;
    // خُفض نطاق الوظيفة بعد تجهيز العرض: يُحفظ من جديد بسبب مكتوب واعتماد أعلى
    const app = await tx.application.findUniqueOrThrow({ where: { id: applicationId! }, select: { jobId: true, offer: true, job: { select: offerJobSelect } } });
    const { offer, job } = app;
    if (offer && !offer.rangeReason && offerFacts(job, offer).aboveRange) {
      error = "rangeChanged";
      return false;
    }
    if (offer && !isOfferCity(offer.location, job)) {
      error = "offerCity";
      return false;
    }
    if (await isOfferBlocked(tx, applicationId!, app.jobId)) {
      error = "requirementsMissing";
      return false;
    }
    return sendOffer(tx, applicationId!);
  });
  if (!ok) return { error };

  await logActivity({
    actorId: user.id,
    action: approve ? "approval.approved" : "approval.rejected",
    entityType: jobId ? "Job" : "Application",
    entityId: (jobId ?? applicationId)!,
    metadata: { step: step.order + 1, final: finished },
  });
  if (!finished) await notifyApprovalStep(requestId, "requested");
  else {
    if (approve && applicationId) {
      await logActivity({ actorId: user.id, action: "offer.sent", entityType: "Application", entityId: applicationId });
      await notifyOffer(applicationId, "offer.sent");
    }
    await notifyApprovalDecided(requestId, approve, requisition);
    if (requisition && approve) await notifyRecruiterAssigned(jobId!);
  }
  return {};
}
