import { getFormatter, getTranslations } from "next-intl/server";

type Item = { id: string; fromCandidate: boolean; body: string; createdAt: Date; /** اسم الكاتب كما يراه القارئ */ name: string };

/** الرسائل من الأقدم إلى الأحدث. mine: أي الطرفين يقرأ */
export async function MessageList({ items, mine }: { items: Item[]; mine: "candidate" | "team" }) {
  const [t, format] = await Promise.all([getTranslations("Messages"), getFormatter()]);
  return (
    // الاتجاه المعكوس يفتح القائمة على أحدث رسالة
    <div role="region" aria-label={t("title")} tabIndex={0} className="flex max-h-96 flex-col-reverse overflow-y-auto">
      <ol className="space-y-3">
        {items.map((m) => (
          <li key={m.id} data-message={m.fromCandidate ? "candidate" : "team"} className={`max-w-[85%] rounded-lg p-3 text-sm ${m.fromCandidate === (mine === "candidate") ? "ms-auto bg-slate-100 dark:bg-slate-800" : "border border-slate-200 dark:border-slate-700"}`}>
            <p className="break-words whitespace-pre-line" dir="auto">{m.body}</p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400"><bdi>{m.name}</bdi> · {format.dateTime(m.createdAt, { dateStyle: "medium", timeStyle: "short" })}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
