import { getFormatter, getTranslations } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { io } from "next/cache";
import { revokeApiKeyAction } from "@/actions/api-keys";
import { Link } from "@/i18n/navigation";
import { secondaryButtonClass } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import { Section } from "@/components/ui-extra";
import { normalizeScopes, scopeKey } from "@/lib/api-scopes";
import { companyOptions } from "@/lib/companies";
import { requireRole } from "@/lib/dal";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/notify";
import { ssoConfig } from "@/lib/sso";
import { ApiKeyForm } from "./key-form";

const RECENT = 20;

/** مفاتيح ربط الأنظمة الأخرى، وما قرأه كل مفتاح */
export default async function IntegrationsPage() {
  const locale = await rootLocale();
  const admin = await requireRole(locale, ["ADMIN"]);
  await io();
  const now = new Date();
  const [t, format, companies, keys] = await Promise.all([
    getTranslations("Integrations"),
    getFormatter(),
    companyOptions(admin, locale),
    db.apiKey.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        company: { select: { nameAr: true, nameEn: true } },
        createdBy: { select: { name: true, email: true } },
        accesses: { orderBy: { createdAt: "desc" }, take: RECENT },
      },
    }),
  ]);
  const ar = locale === "ar";
  const time = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-12">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("intro")}</p>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t("address")} <code dir="ltr">{appUrl()}/api/v1</code></p>
        {ssoConfig ? <p className="text-sm text-slate-600 dark:text-slate-400">{t("scimAddress")} <code dir="ltr">{appUrl()}/api/scim/v2</code></p> : null}
        <p><Link href="/dashboard/integrations/webhooks" className={secondaryButtonClass}>{t("webhooksLink")}</Link></p>
      </div>

      <Section title={t("new")}>
        <ApiKeyForm companies={companies} sso={!!ssoConfig} />
      </Section>

      {keys.map((key) => {
        const state = key.revokedAt ? "revoked" : key.expiresAt <= now ? "expired" : "active";
        return (
          <section key={key.id} data-key={key.id} className="space-y-4 rounded-xl border border-slate-200 p-6 dark:border-slate-800">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 text-sm">
                <h2 className="text-lg font-semibold">{key.name}</h2>
                <p>
                  <span className={state === "active" ? "text-green-700 dark:text-green-400" : "text-slate-500"}>{t(`states.${state}`)}</span>
                  {" · "}<code dir="ltr">{key.prefix}…</code>
                </p>
                <p>{normalizeScopes(key.scopes).map((s) => t(`scopes.${scopeKey(s)}.title`)).join(ar ? "، " : ", ")}</p>
                <p className="text-slate-600 dark:text-slate-400">
                  {key.company ? `${ar ? key.company.nameAr : key.company.nameEn} · ` : companies.length > 1 ? `${t("allCompanies")} · ` : ""}
                  {t("expires", { date: format.dateTime(key.expiresAt, { dateStyle: "medium" }) })}
                  {" · "}{key.lastUsedAt ? t("lastUsed", { date: time(key.lastUsedAt) }) : t("neverUsed")}
                  {key.createdBy ? ` · ${t("createdBy", { name: key.createdBy.name ?? key.createdBy.email })}` : ""}
                </p>
              </div>
              {state === "active" ? (
                <form action={revokeApiKeyAction}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="keyId" value={key.id} />
                  <ConfirmButton message={t("revokeConfirm", { name: key.name })}>{t("revoke")}</ConfirmButton>
                </form>
              ) : null}
            </div>
            {key.accesses.length ? (
              <details>
                <summary className="cursor-pointer text-sm">{t("recent")}</summary>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-slate-600 dark:text-slate-400">
                      <tr>{(["time", "resource", "status", "records", "ip"] as const).map((c) => <th key={c} className="py-2 pe-4 text-start font-medium">{t(`columns.${c}`)}</th>)}</tr>
                    </thead>
                    <tbody>
                      {key.accesses.map((a) => (
                        <tr key={a.id} className="border-t border-slate-200 dark:border-slate-800">
                          <td className="py-2 pe-4">{time(a.createdAt)}</td>
                          <td className="py-2 pe-4"><code dir="ltr">{a.resource}{a.recordId ? `/${a.recordId}` : ""}</code></td>
                          <td className="py-2 pe-4">{a.status}</td>
                          <td className="py-2 pe-4">{a.records}</td>
                          <td className="py-2 pe-4"><span dir="ltr">{a.ip ?? "–"}</span></td>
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
