import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { PUBLIC_MESSAGES } from "@/i18n/client-messages";
import { locale as rootLocale } from "next/root-params";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { routing, getDirection } from "@/i18n/routing";
import { Brand } from "@/components/brand";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { UserMenu } from "@/components/user-menu";
import { Link } from "@/i18n/navigation";
import { Suspense } from "react";
import "../globals.css";

const plexArabic = IBM_Plex_Sans_Arabic({
  variable: "--font-plex-arabic",
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
});

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");
  return { title: t("title"), description: t("description") };
}

export default async function LocaleLayout({
  children,
}: LayoutProps<"/[locale]">) {
  const locale = await rootLocale();
  if (!hasLocale(routing.locales, locale)) notFound();

  const [t, messages] = await Promise.all([getTranslations("Header"), getMessages()]);
  const publicMessages = Object.fromEntries(PUBLIC_MESSAGES.map((name) => [name, messages[name]]));

  return (
    <html
      lang={locale}
      dir={getDirection(locale)}
      className={`${plexArabic.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <NextIntlClientProvider messages={publicMessages}>
          <header className="border-b border-slate-200 dark:border-slate-800">
            <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
              <Link href="/" className="text-lg font-semibold">
                <Suspense fallback={t("brand")}>
                  <Brand locale={locale} fallback={t("brand")} />
                </Suspense>
              </Link>
              <div className="flex items-center gap-2">
                <Link href="/careers" className="px-2 text-sm hover:underline">
                  {t("careers")}
                </Link>
                <Suspense fallback={null}>
                  <UserMenu />
                </Suspense>
                {/* يقرأ المسار الحالي، فيُعرض داخل Suspense في الصفحات الديناميكية */}
                <Suspense fallback={null}>
                  <LocaleSwitcher />
                </Suspense>
              </div>
            </div>
          </header>
          <main className="flex-1">{children}</main>
          <footer className="mt-12 border-t border-slate-200 dark:border-slate-800">
            <div className="mx-auto max-w-5xl px-6 py-4 text-sm text-slate-600 dark:text-slate-400">
              <Link href="/privacy" className="hover:underline">{t("privacy")}</Link>
            </div>
          </footer>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
