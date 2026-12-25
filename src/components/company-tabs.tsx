import { Link } from "@/i18n/navigation";

/** التنقل بين المجموعة وشركاتها */
export function CompanyTabs({ label, all, companies, current, href }: { label: string; all: string; companies: { id: string; name: string }[]; current: string | null | undefined; href: (company?: string) => string }) {
  return (
    <nav className="flex w-full flex-wrap gap-2" aria-label={label}>
      {[{ id: undefined, name: all }, ...companies].map((c) => (
        <Link
          key={c.id ?? "all"}
          href={href(c.id)}
          aria-current={c.id === (current ?? undefined) ? "page" : undefined}
          className={`rounded-full px-3 py-1 text-sm ${c.id === (current ?? undefined) ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"}`}
        >
          {c.name}
        </Link>
      ))}
    </nav>
  );
}
