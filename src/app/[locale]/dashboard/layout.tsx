import { Suspense } from "react";
import { NextIntlClientProvider } from "next-intl";
import { DashboardNav } from "./nav";

export default function DashboardLayout({ children }: LayoutProps<"/[locale]/dashboard">) {
  return (
    <div>
      <div className="border-b border-slate-200 dark:border-slate-800">
        <div className="mx-auto flex min-h-12 max-w-5xl items-center px-6 py-3">
          <Suspense fallback={null}>
            <DashboardNav />
          </Suspense>
        </div>
      </div>
      {/* نماذج اللوحة تحتاج النصوص كلها، والتخطيط العام يرسل نصوص الصفحات العامة وحدها */}
      <NextIntlClientProvider>{children}</NextIntlClientProvider>
    </div>
  );
}
