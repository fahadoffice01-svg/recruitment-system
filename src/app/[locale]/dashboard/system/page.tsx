import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { connection } from "next/server";
import { Section } from "@/components/ui-extra";
import { requireRole } from "@/lib/dal";
import { db } from "@/lib/db";
import { MAIL_REASONS } from "@/lib/mail-errors";
import { emailsWaiting } from "@/lib/queue";
import { storageAnswers } from "@/lib/storage";
import { FAILURE_DAYS, loadChecks, undelivered } from "@/lib/system";
import type { Check, State } from "@/lib/system-rules";
import { TestMailForm, UndeliveredForm } from "./forms";

const SHOWN = 50;
const COLOR: Record<State, string> = {
  ok: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  bad: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  unknown: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
};

/** حال أجزاء النظام بلغة غير تقنية، وما لم يصل من البريد */
export default async function SystemPage() {
  const locale = await rootLocale();
  const admin = await requireRole(locale, ["ADMIN"]);
  await connection();
  const now = new Date();
  const [t, tEvents, format, checks, storage, waiting, rows, total] = await Promise.all([
    getTranslations("System"),
    getTranslations("Settings"),
    getFormatter(),
    loadChecks(),
    storageAnswers(),
    emailsWaiting().catch(() => 0),
    undelivered(SHOWN),
    db.emailFailure.count(),
  ]);
  const time = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  const all: [keyof typeof checks | "storage", Check][] = [["mail", checks.mail], ["worker", checks.worker], ["storage", { state: storage ? "ok" : "bad", at: null }], ["backup", checks.backup], ["maintenance", checks.maintenance]];
  const eventName = (event: string) => {
    const key = `events.${event.replace(".", "_")}` as `events.${"application_new"}`;
    return tEvents.has(key) ? tEvents(key) : t("otherEvent");
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
      </div>

      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
        {all.map(([key, check]) => (
          <li key={key} data-check={key} data-state={check.state} className="space-y-1 p-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-semibold">{t(`checks.${key}.name`)}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${COLOR[check.state]}`}>{t(`states.${check.state}`)}</span>
            </div>
            <p className="text-slate-600 dark:text-slate-400">{check.state === "bad" ? (check.reason ? t(`reasons.${check.reason}`) : t(`checks.${key}.bad`)) : check.state === "ok" ? t(`checks.${key}.ok`) : t("nothingYet")}</p>
            {check.at ? <p className="text-xs text-slate-500">{t("lastTime", { time: time(check.at) })}</p> : null}
            {key === "mail" && waiting ? <p data-waiting className="text-amber-800 dark:text-amber-300">{t("waiting", { count: waiting })}</p> : null}
          </li>
        ))}
      </ul>

      <Section title={t("testTitle")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("testHint")} <bdi>{admin.email}</bdi></p>
        <TestMailForm />
      </Section>

      <Section title={t("undeliveredTitle")}>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("undeliveredHint", { days: FAILURE_DAYS })}</p>
        <UndeliveredForm
          total={total}
          seen={(rows[0]?.failedAt ?? now).toISOString()}
          rows={rows.map((r) => ({
            id: r.id,
            event: eventName(r.event),
            name: r.user.name ?? r.user.email,
            email: r.user.name ? r.user.email : null,
            when: time(r.failedAt),
            reason: t(`reasons.${MAIL_REASONS.find((x) => x === r.reason) ?? "other"}`),
          }))}
        />
        {total > rows.length ? <p className="text-xs text-slate-500">{t("showing", { shown: rows.length, total })}</p> : null}
      </Section>
    </div>
  );
}
