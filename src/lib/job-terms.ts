import type { ApprovalRequestStatus, JobStatus } from "@/generated/prisma/enums";

/** ما يغيّر قرار المعتمدين. الوصف والأسئلة ومواعيد النشر لا تعيد السلسلة */
export const APPROVED_TERMS = ["titleAr", "titleEn", "companyId", "departmentId", "hiringManagerId", "employmentType", "salaryMin", "salaryMax", "openings"] as const;

type Terms = Record<(typeof APPROVED_TERMS)[number], string | number | null>;

export const termsOf = (job: Terms): Terms => Object.fromEntries(APPROVED_TERMS.map((k) => [k, job[k]])) as Terms;

export const termsChanged = (a: Terms, b: Terms) => APPROVED_TERMS.some((k) => a[k] !== b[k]);

/** الوظيفة كما اعتُمد طلب احتياجها، فتُنشر دون اعتماد ثانٍ */
export function isPreapproved(job: Terms, requisition: { approvedTerms: unknown } | null | undefined): boolean {
  const approved = requisition?.approvedTerms;
  return !!approved && typeof approved === "object" && !termsChanged(approved as Terms, job);
}

/** إعلان الوظيفة مكتمل. وظيفة جاءت من طلب احتياج تبدأ بلا وصف */
export const isComplete = (job: { descriptionAr: string; descriptionEn: string; location: string }) => !!(job.descriptionAr.trim() && job.descriptionEn.trim() && job.location.trim());

/** حالة طلب الاحتياج: قبل اعتماده من آخر سلسلة، وبعده حالة وظيفته */
export function requisitionState(status: JobStatus, approval: ApprovalRequestStatus | undefined) {
  if (status !== "REQUESTED") return status;
  return approval === "PENDING" ? "PENDING_APPROVAL" : approval === "REJECTED" ? "REJECTED" : "WITHDRAWN";
}
