import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { io } from "next/cache";
import { deleteWebhookAction, retryWebhookAction, toggleWebhookAction } from "@/actions/webhooks";
import { ConfirmButton } from "@/components/confirm-button";
import { secondaryButtonClass } from "@/components/ui";
import { Section } from "@/components/ui-extra";
import { Link } from "@/i18n/navigation";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { db } from "@/lib/db";
import { MAX_ATTEMPTS, PING, eventKey } from "@/lib/webhook-events";
import { WebhookForm, WebhookTools } from "./webhook-forms";

const RECENT = 20;

/** عناوين الأنظمة التي تُبلَّغ بالأحداث، وسجل ما أُرسل إليها */
export default async function WebhooksPage() {
  const locale = await rootLocale();
  const admin = await requireRole(locale, ["ADMIN"]);
  await io();
  const now = new Date();
  const [t, format, companies, rows, failed] = await Promise.all([
    getTranslations("Webhooks"),
    getFormatter(),
    companyOptions(admin, locale),
    // السر لا يُجلب إلى الصفحة ولو مشفرًا
    db.webhookEndpoint.findMany({
      orderBy: { createdAt: "desc" },
      omit: { secret: true, oldSecret: true },
      include: { company: { select: { id: true, nameAr: true, nameEn: true } } },
    }),
    db.webhookDelivery.groupBy({ by: ["endpointId"], where: { status: "FAILED", type: { not: PING } }, _count: true }),
  ]);
  // استعلام لكل عنوان: Prisma يجلب السجل كله إلى الذاكرة إن طُلب آخر 20 لعدة عناوين معًا
  const endpoints = await Promise.all(rows.map(async (e) => ({ ...e, deliveries: await db.webhookDelivery.findMany({ where: { endpointId: e.id }, orderBy: { createdAt: "desc" }, take: RECENT }) })));
  const ar = locale === "ar";
  const time = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
        <p><Link href="/dashboard/integrations" className={secondaryButtonClass}>{t("back")}</Link></p>
      </div>

      <Section title={t("new")}>
        <WebhookForm companies={companies} />
      </Section>

      {endpoints.map((e) => {
        const company = e.company && (ar ? e.company.nameAr : e.company.nameEn);
        // شركة أُرشفت تبقى في القائمة ما دام العنوان لها، فلا يتحول إلى كل الشركات عند الحفظ
        const options = e.company && !companies.some((c) => c.id === e.companyId) ? [...companies, { id: e.company.id, name: company! }] : companies;
        const hidden = (
          <>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="endpointId" value={e.id} />
          </>
        );
        return (
          <section key={e.id} data-webhook={e.id} className="space-y-4 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 space-y-1 text-sm">
                <h2 className="text-lg font-semibold">{e.name}</h2>
                <p><code dir="ltr" className="break-all">{e.url}</code></p>
                <p>
                  <span className={e.active ? "text-green-700 dark:text-green-400" : e.failedAt ? "text-red-700 dark:text-red-400" : "text-slate-500"}>{t(`states.${e.active ? "active" : e.failedAt ? "failed" : "paused"}`)}</span>
                  {" · "}{e.lastSuccessAt ? t("lastSuccess", { date: time(e.lastSuccessAt) }) : t("neverSent")}
                </p>
                <p>{e.events.map((event) => t(`events.${eventKey(event)}`)).join(ar ? "، " : ", ")}</p>
                <p className="text-slate-600 dark:text-slate-400">
                  {company ?? (companies.length > 1 ? t("allCompanies") : null)}
                  {e.oldSecretUntil && e.oldSecretUntil > now ? ` · ${t("oldSecret", { date: time(e.oldSecretUntil) })}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <form action={toggleWebhookAction}>
                  {hidden}
                  <input type="hidden" name="active" value={String(!e.active)} />
                  <ConfirmButton message={e.active ? t("pauseConfirm", { name: e.name }) : undefined}>{t(e.active ? "pause" : "resume")}</ConfirmButton>
                </form>
                <form action={deleteWebhookAction}>
                  {hidden}
                  <ConfirmButton message={t("deleteConfirm", { name: e.name })}>{t("delete")}</ConfirmButton>
                </form>
              </div>
            </div>
            <WebhookTools endpointId={e.id} />
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">{t("edit")}</summary>
              <div className="mt-4">
                <WebhookForm companies={options} endpoint={{ id: e.id, name: e.name, url: e.url, events: e.events, companyId: e.companyId }} />
              </div>
            </details>
            {e.deliveries.length ? (
              <details className="text-sm" open={!e.active && !!e.failedAt}>
                <summary className="cursor-pointer font-medium">{t("log")}</summary>
                <div className="mt-3 space-y-3 overflow-x-auto">
                  <p className="text-xs text-slate-500">{t("logHint", { count: RECENT })}</p>
                  {e.active && failed.some((f) => f.endpointId === e.id && f._count > 0) ? (
                    <form action={retryWebhookAction}>
                      {hidden}
                      <button type="submit" className={secondaryButtonClass}>{t("retryAll")}</button>
                    </form>
                  ) : null}
                  <table className="w-full text-sm">
                    <thead className="text-slate-600 dark:text-slate-400">
                      <tr>{(["time", "event", "record", "status", "attempts", "action"] as const).map((c) => <th key={c} className="py-2 pe-4 text-start font-medium">{t(`columns.${c}`)}</th>)}</tr>
                    </thead>
                    <tbody>
                      {e.deliveries.map((d) => (
                        <tr key={d.id} data-delivery={d.status} className="border-t border-slate-200 align-top dark:border-slate-800">
                          <td className="py-2 pe-4">{time(d.createdAt)}</td>
                          <td className="py-2 pe-4">{t(`events.${eventKey(d.type)}`)}</td>
                          <td className="py-2 pe-4">{d.type === PING ? "–" : <code dir="ltr" className="break-all text-xs">{d.recordId}</code>}</td>
                          <td className="py-2 pe-4">
                            {t(`status.${d.status}`)}
                            {d.error ? <span className="block text-xs text-slate-500">{t(`reasons.${d.error}`, { status: d.httpStatus ?? "" })}</span> : null}
                            {d.status === "PENDING" && d.attempts && e.active ? <span className="block text-xs text-slate-500">{t("next", { date: time(d.nextAttemptAt) })}</span> : null}
                          </td>
                          <td className="py-2 pe-4"><bdi>{d.type === PING ? d.attempts : `${d.attempts}/${MAX_ATTEMPTS}`}</bdi></td>
                          <td className="py-2 pe-4">
                            {d.status === "FAILED" && d.type !== PING && e.active ? (
                              <form action={retryWebhookAction}>
                                {hidden}
                                <input type="hidden" name="deliveryId" value={d.id} />
                                <button type="submit" className={secondaryButtonClass}>{t("retry")}</button>
                              </form>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
