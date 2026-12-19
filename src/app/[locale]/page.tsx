import { getTranslations } from "next-intl/server";

export default async function HomePage() {
  const t = await getTranslations("Home");

  const cards = [
    { title: t("careersTitle"), body: t("careersBody") },
    { title: t("dashboardTitle"), body: t("dashboardBody") },
  ];

  return (
    <div className="mx-auto max-w-5xl px-6 py-16">
      <h1 className="text-4xl font-bold">{t("title")}</h1>
      <p className="mt-4 max-w-2xl text-lg text-slate-600 dark:text-slate-400">
        {t("subtitle")}
      </p>

      <div className="mt-12 grid gap-6 sm:grid-cols-2">
        {cards.map((card) => (
          <section
            key={card.title}
            className="rounded-xl border border-slate-200 p-6 text-start dark:border-slate-800"
          >
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-semibold">{card.title}</h2>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {t("comingSoon")}
              </span>
            </div>
            <p className="mt-3 text-slate-600 dark:text-slate-400">
              {card.body}
            </p>
          </section>
        ))}
      </div>
    </div>
  );
}
