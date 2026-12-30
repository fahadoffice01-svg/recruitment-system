import { connection } from "next/server";
import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { assignRequestAction, closeRequestAction, eraseRequestAction, extendRequestAction, recordRequestAction, verifyRequestAction } from "@/actions/data-requests";
import { ConfirmButton } from "@/components/confirm-button";
import { RequestForm } from "@/components/privacy/request-form";
import { Field, secondaryButtonClass } from "@/components/ui";
import { Section, Select, StatusBadge, TextArea } from "@/components/ui-extra";
import { Link } from "@/i18n/navigation";
import { requireRole } from "@/lib/dal";
import { MAX_EXTENSION_DAYS, canExtend, isOverdue } from "@/lib/data-request-rules";
import { zonedDay } from "@/lib/zoned-time";
import { db } from "@/lib/db";
import { DataRequestType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const PAGE_SIZE = 20;
const EVENTS = ["submitted", "recorded", "assigned", "verified", "extended", "closed", "withdrawn", "erased"] as const;
const include = {
  profile: { select: { user: { select: { name: true, email: true } } } },
  assignee: { select: { id: true, name: true, email: true } },
} satisfies Prisma.DataRequestInclude;
type Request = Prisma.DataRequestGetPayload<{ include: typeof include }>;

/** سجل طلبات أصحاب البيانات: لمدير النظام فقط، لأنه يخص كل الشركات ويحمل بيانات أصحابه */
export default async function DataRequestsPage({ searchParams }: PageProps<"/[locale]/dashboard/data-requests">) {
  const locale = await rootLocale();
  await requireRole(locale, ["ADMIN"]);
  await connection();
  const now = new Date();
  const page = Math.min(Math.max(Math.trunc(Number((await searchParams).page)) || 1, 1), 10_000);
  const [t, format, open, closed, total, admins, exports] = await Promise.all([
    getTranslations("DataRequests"),
    getFormatter(),
    db.dataRequest.findMany({ where: { outcome: null }, orderBy: { dueAt: "asc" }, include }),
    db.dataRequest.findMany({ where: { outcome: { not: null } }, orderBy: [{ closedAt: "desc" }, { id: "asc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include }),
    db.dataRequest.count({ where: { outcome: { not: null } } }),
    db.user.findMany({ where: { role: "ADMIN", isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true } }),
    db.activityLog.findMany({ where: { entityType: "Export", action: "candidates.exported" }, orderBy: { createdAt: "desc" }, take: PAGE_SIZE, select: { id: true, createdAt: true, metadata: true, actor: { select: { name: true, email: true } } } }),
  ]);
  const history = await db.activityLog.findMany({
    where: { entityType: "DataRequest", entityId: { in: [...open, ...closed].map((r) => r.id) } },
    orderBy: { createdAt: "asc" },
    select: { id: true, entityId: true, action: true, createdAt: true, actor: { select: { role: true, name: true, email: true } } },
  });
  const date = (d: Date) => format.dateTime(d, { dateStyle: "long" });
  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  const card = (r: Request) => {
    const overdue = isOverdue(r, now);
    const who = r.profile ? (r.profile.user.name ? `${r.profile.user.name} (${r.profile.user.email})` : r.profile.user.email) : r.requester;
    const events = history.filter((h) => h.entityId === r.id).flatMap((h) => {
      const event = EVENTS.find((e) => h.action === `data_request.${e}`);
      return event ? [{ ...h, event }] : [];
    });
    return (
      <details key={r.id} data-request={r.number} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
        <summary className="cursor-pointer">
          <span className="font-semibold">{t("numbered", { number: r.number, type: t(`type.${r.type}`) })}</span>
          <span className="ms-2"><StatusBadge status={r.outcome ? "CLOSED" : overdue ? "REJECTED" : "PENDING_APPROVAL"} label={t(r.outcome ? `outcome.${r.outcome}` : overdue ? "overdue" : "open")} /></span>
          <span className="mt-1 block text-sm text-slate-600 dark:text-slate-400">
            {t(`channel.${r.channel}`)} · {r.outcome ? date(r.closedAt!) : t("dueOn", { date: date(r.dueAt) })}
            {r.extendedAt ? ` · ${t("extended")}` : ""}
            {r.outcome ? "" : ` · ${r.assignee ? (r.assignee.name ?? r.assignee.email) : t("nobody")}`}
          </span>
          {/* ظاهر والبطاقة مطوية، فالطلب ينتقل إلى المغلقة بعد الرد */}
          {r.mailFailedAt && !r.clearedAt ? <span className="mt-1 block text-sm text-amber-800 dark:text-amber-300">{t("tellYourself")}</span> : null}
        </summary>
        <div className="mt-4 space-y-4 text-sm">
          {r.clearedAt ? (
            <p className="text-slate-500">{t("cleared")}</p>
          ) : (
            <div className="space-y-2">
              {who ? <p>{t("byLabel")}: <bdi>{who}</bdi></p> : null}
              <p dir="auto" className="whitespace-pre-line break-words rounded-lg bg-slate-50 p-3 dark:bg-slate-900">{r.details}</p>
              {r.extensionReason ? <p dir="auto" className="break-words">{t("extensionReason")}: {r.extensionReason}</p> : null}
              {r.reply ? <p dir="auto" className="whitespace-pre-line break-words">{t("reply")}: {r.reply}</p> : null}
            </div>
          )}
          <p className="text-slate-600 dark:text-slate-400">{t("receivedAt")}: {date(r.receivedAt)} · {t(r.channel === "ACCOUNT" ? "signedIn" : r.verifiedAt ? "verified" : "unverified")}</p>
          {r.channel !== "ACCOUNT" && !r.clearedAt ? <p className="text-amber-800 dark:text-amber-300">{t("tellThem")}</p> : null}
          {r.outcome && r.channel !== "ACCOUNT" && !r.clearedAt ? (
            <form action={eraseRequestAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="requestId" value={r.id} />
              <ConfirmButton message={t("eraseConfirm")}>{t("erase")}</ConfirmButton>
            </form>
          ) : null}
          {r.outcome ? null : <Actions r={r} admins={admins} now={now} t={t} />}
          <details>
            <summary className="cursor-pointer font-medium">{t("history")}</summary>
            <ul className="mt-2 space-y-1 text-slate-600 dark:text-slate-400">
              {events.map((h) => (
                <li key={h.id}>
                  {format.dateTime(h.createdAt, { dateStyle: "medium", timeStyle: "short" })} · {t(`events.${h.event}`)}
                  {/* اسم صاحب الطلب لا يتكرر في السجل */}
                  {h.actor && h.actor.role !== "CANDIDATE" ? <> · <bdi>{h.actor.name ?? h.actor.email}</bdi></> : null}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </details>
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
      </div>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("openTitle", { count: open.length })}</h2>
        {open.length ? open.map(card) : <p className="text-sm text-slate-500">{t("none")}</p>}
      </section>
      <Section title={t("record")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("recordHint")}</p>
        <RequestForm action={recordRequestAction} submit={t("add")} done={t("added")} primary>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label={t("typeLabel")} name="type">
              {Object.values(DataRequestType).map((type) => <option key={type} value={type}>{t(`type.${type}`)}</option>)}
            </Select>
            <Select label={t("channelLabel")} name="channel">
              {(["EMAIL", "PHONE", "IN_PERSON"] as const).map((channel) => <option key={channel} value={channel}>{t(`channel.${channel}`)}</option>)}
            </Select>
            <Field label={t("received")} name="received" type="date" required max={zonedDay(now)} />
          </div>
          <Field label={t("requester")} name="requester" required minLength={3} maxLength={300} dir="auto" autoComplete="off" />
          <TextArea label={t("details")} name="details" required minLength={10} maxLength={3000} />
        </RequestForm>
      </Section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("closedTitle")}</h2>
        {closed.length ? closed.map(card) : <p className="text-sm text-slate-500">{t("noneClosed")}</p>}
        {pages > 1 ? (
          <nav className="flex items-center justify-center gap-3 text-sm" aria-label={t("pagination")}>
            {page > 1 ? <Link href={`/dashboard/data-requests?page=${page - 1}`} className={secondaryButtonClass}>{t("prev")}</Link> : null}
            <span>{t("pageOf", { page, pages })}</span>
            {page < pages ? <Link href={`/dashboard/data-requests?page=${page + 1}`} className={secondaryButtonClass}>{t("next")}</Link> : null}
          </nav>
        ) : null}
      </section>
      <section className="space-y-3" data-exports>
        <h2 className="text-lg font-semibold">{t("exportsTitle")}</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("exportsHint")}</p>
        {exports.length ? (
          <ul className="space-y-1 text-sm">
            {exports.map(({ id, createdAt, metadata, actor }) => {
              const { count, contact } = metadata as { count: number; contact: boolean };
              return (
                <li key={id}>
                  {format.dateTime(createdAt, { dateStyle: "medium", timeStyle: "short" })} · <bdi>{actor ? (actor.name ?? actor.email) : t("deletedUser")}</bdi> · {t(contact ? "exportWithContact" : "exportNoContact", { count })}
                </li>
              );
            })}
          </ul>
        ) : <p className="text-sm text-slate-500">{t("noExports")}</p>}
      </section>
    </div>
  );
}

function Actions({ r, admins, now, t }: { r: Request; admins: { id: string; name: string | null; email: string }[]; now: Date; t: Awaited<ReturnType<typeof getTranslations<"DataRequests">>> }) {
  const version = r.updatedAt.toISOString();
  const request = { id: r.id, version };
  return (
    // لا مفتاح بالنسخة: ما كُتب في الرد يبقى حين يتغير المسؤول
    <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
      <div data-assign>
        <RequestForm key={r.assigneeId} action={assignRequestAction} request={request} submit={t("save")} done={t("saved")}>
          <Select label={t("assignee")} name="assigneeId" defaultValue={admins.some((a) => a.id === r.assigneeId) ? r.assigneeId! : ""}>
            <option value="">{t("nobody")}</option>
            {admins.map((a) => <option key={a.id} value={a.id}>{a.name ?? a.email}</option>)}
          </Select>
        </RequestForm>
      </div>
      {r.verifiedAt ? null : (
        <div data-verify>
          <RequestForm action={verifyRequestAction} request={request} submit={t("verify")} done={t("saved")}>
            <p className="text-xs text-slate-500">{t("verifyHint")}</p>
          </RequestForm>
        </div>
      )}
      {canExtend(r, now) ? (
        <details data-extend>
          <summary className="cursor-pointer font-medium">{t("extend")}</summary>
          <div className="mt-3">
            <RequestForm action={extendRequestAction} request={request} submit={t("extend")} done={t("saved")}>
              <p className="text-xs text-slate-500">{t("extendHint")}</p>
              <Field label={t("days")} name="days" type="number" required min={1} max={MAX_EXTENSION_DAYS} defaultValue={MAX_EXTENSION_DAYS} />
              <TextArea label={t("reason")} name="reason" required minLength={10} maxLength={1000} />
            </RequestForm>
          </div>
        </details>
      ) : null}
      <div data-close>
        <RequestForm action={closeRequestAction} request={request} submit={t("close")} done={t("saved")} primary>
          <Select label={t("outcomeLabel")} name="outcome">
            {(["DONE", "PARTIAL", "REFUSED"] as const).map((o) => <option key={o} value={o}>{t(`outcome.${o}`)}</option>)}
          </Select>
          <TextArea label={t("replyLabel")} name="reply" required minLength={10} maxLength={3000} />
          <p className="text-xs text-slate-500">{t("replyHint")}</p>
        </RequestForm>
      </div>
    </div>
  );
}
