import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { routing } from "./routing";

export default getRequestConfig(async ({ locale }) => {
  const requested = locale ?? (await rootLocale());
  const resolved = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;

  return {
    locale: resolved,
    // كل المواعيد تُعرض بتوقيت الشركة
    timeZone: process.env.APP_TIMEZONE || "Asia/Riyadh",
    messages: (await import(`../../messages/${resolved}.json`)).default,
  };
});
