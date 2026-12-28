import { connection } from "next/server";
import { getFormatter, getTranslations } from "next-intl/server";
import { submitRequestAction, withdrawRequestAction } from "@/actions/data-requests";
import { ConfirmButton } from "@/components/confirm-button";
import { RequestForm } from "@/components/privacy/request-form";
import { Section, Select, StatusBadge, TextArea } from "@/components/ui-extra";
import { MAX_OPEN } from "@/lib/data-request-rules";
import { db } from "@/lib/db";
import { DataRequestType } from "@/generated/prisma/enums";

/** طلبات المتقدم بشأن بياناته: حالتها وموعد الرد ونصه، وإرسال طلب جديد */
export async function RequestsSection({ locale, profileId }: { locale: string; profileId: string }) {
  await connection();
  const [t, format, requests] = await Promise.all([
    getTranslations("DataRequests"),
    getFormatter(),
    db.dataRequest.findMany({
      where: { profileId },
      orderBy: { receivedAt: "desc" },
      select: { id: true, number: true, type: true, details: true, receivedAt: true, dueAt: true, extensionReason: true, outcome: true, reply: true, closedAt: true },
    }),
  ]);
  const date = (d: Date) => format.dateTime(d, { dateStyle: "long" });
  return (
    <div id="data-requests" className="scroll-mt-6">
      <Section title={t("mine")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("mineIntro")}</p>
        {requests.length ? (
          <ul className="space-y-3">
            {requests.map((r) => (
              <li key={r.id} data-request={r.number} className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-medium">{t("numbered", { number: r.number, type: t(`type.${r.type}`) })}</p>
                  <StatusBadge status={r.outcome ? "CLOSED" : "PENDING_APPROVAL"} label={t(r.outcome ? `outcome.${r.outcome}` : "open")} />
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {t("receivedAt")}: {date(r.receivedAt)}
                  {r.outcome ? null : <> · {t("dueOn", { date: date(r.dueAt) })}</>}
                </p>
                {r.details ? <p dir="auto" className="whitespace-pre-line break-words">{r.details}</p> : null}
                {r.extensionReason ? <p dir="auto" className="break-words">{t("extensionReason")}: {r.extensionReason}</p> : null}
                {r.reply ? (
                  <div className="border-s-2 border-slate-300 ps-3 dark:border-slate-700">
                    <p className="font-medium">{t("reply")} · {date(r.closedAt!)}</p>
                    <p dir="auto" className="whitespace-pre-line break-words">{r.reply}</p>
                  </div>
                ) : null}
                {r.outcome ? null : (
                  <form action={withdrawRequestAction}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="requestId" value={r.id} />
                    <ConfirmButton message={t("withdrawConfirm")}>{t("withdraw")}</ConfirmButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {requests.filter((r) => !r.outcome).length < MAX_OPEN ? (
          <RequestForm action={submitRequestAction} submit={t("send")} done={t("sent")}>
            <Select label={t("typeLabel")} name="type" required defaultValue="ACCESS">
              {Object.values(DataRequestType).map((type) => <option key={type} value={type}>{t(`type.${type}`)}</option>)}
            </Select>
            <TextArea label={t("details")} name="details" required minLength={10} maxLength={3000} />
            <p className="text-xs text-slate-500">{t("detailsHint")}</p>
          </RequestForm>
        ) : null}
      </Section>
    </div>
  );
}
