import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { Prisma } from "@/generated/prisma/client";

const person = { select: { name: true, email: true } } as const;

/** آخر سلسلة اعتماد لوظيفة أو عرض، مع خطواتها */
export const latestApproval = {
  orderBy: { createdAt: "desc" },
  take: 1,
  include: { steps: { orderBy: { order: "asc" }, include: { approver: person, decidedBy: person, escalatedTo: person } } },
} satisfies Prisma.Job$approvalsArgs;

type Request = Prisma.ApprovalRequestGetPayload<{ include: (typeof latestApproval)["include"] }>;

/** أين وصل الطلب في سلسلة الاعتماد، ومن قرر ومتى */
export async function ApprovalProgress({ request }: { request: Request }) {
  const [t, format, locale] = await Promise.all([getTranslations("Approvals"), getFormatter(), getLocale()]);
  const who = (u: { name: string | null; email: string }) => u.name ?? u.email;
  return (
    <div className="space-y-2 text-sm" data-approval={request.status}>
      <p className="font-medium">{locale === "ar" ? request.policyNameAr : request.policyNameEn}</p>
      <ol className="list-decimal space-y-1 ps-5">
        {request.steps.map((s) => (
          <li key={s.id} data-step={s.status}>
            {s.approver ? who(s.approver) : t(`types.${s.type}`)}
            {" · "}
            {t(`stepStatus.${s.status}`)}
            {s.decidedAt ? ` · ${format.dateTime(s.decidedAt, { dateStyle: "medium", timeStyle: "short" })}` : ""}
            {s.decidedBy && s.decidedById !== s.approverId ? ` · ${t("decidedBy", { name: who(s.decidedBy) })}` : ""}
            {s.status === "PENDING" && s.escalatedAt ? ` · ${s.escalatedTo ? t("escalatedTo", { name: who(s.escalatedTo) }) : t("escalatedToAdmins")}` : ""}
            {s.comment ? <span className="block whitespace-pre-line text-slate-600 dark:text-slate-400" dir="auto">{s.comment}</span> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
