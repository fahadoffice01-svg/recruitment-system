"use client";

import { useOptimistic, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { moveStageAction } from "@/actions/pipeline";
import { Link } from "@/i18n/navigation";

export type KanbanCard = {
  id: string;
  stageId: string;
  name: string;
  hired: boolean;
  /** سبب منع التعيين اليدوي، أو null لمدير التوظيف بعد إرسال عرض معتمد */
  hireBlock: "hireNeedsManager" | "hireNeedsOffer" | null;
  rating: number | null;
  /** نقاط المطابقة من 100 */
  score: number | null;
  duplicate: boolean;
  submittedAt: string;
  tags: string[];
  /** مدن الوظيفة التي قبلها، إن تعددت */
  cities: string | null;
  failedAnswers: number;
  /** بنود إلزامية غير مكتملة في المراحل التي بلغها */
  missing: number;
  /** آخر رأي للمدير المباشر */
  review: "PENDING" | "ACCEPTED" | "DECLINED" | null;
  interviews: number;
  /** أيام العمل في المرحلة عند تجاوز الحد، وإلا null */
  stuckDays: number | null;
};

type Stage = { id: string; name: string; kind: string };

/**
 * لوحة المراحل: سحب البطاقة وإفلاتها في عمود آخر،
 * أو استخدام قائمة "نقل إلى" من لوحة المفاتيح والجوال. ومن يطّلع فقط يراها دون نقل.
 */
export function KanbanBoard({ locale, stages, cards, readOnly }: { locale: string; stages: Stage[]; cards: KanbanCard[]; readOnly: boolean }) {
  const t = useTranslations("Pipeline");
  const format = useFormatter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [optimistic, moveOptimistic] = useOptimistic(
    cards,
    (state, move: { id: string; stageId: string }) =>
      state.map((c) => (c.id === move.id ? { ...c, stageId: move.stageId } : c)),
  );

  function move(id: string, stageId: string) {
    const card = optimistic.find((c) => c.id === id);
    if (readOnly || !card || card.hired || card.stageId === stageId) return;
    setError(null);
    const toHired = stages.find((s) => s.id === stageId)?.kind === "HIRED";
    if (toHired && card.hireBlock) return setError(t(`errors.${card.hireBlock}`));
    if (toHired && !window.confirm(t("hireConfirm", { name: card.name }))) return;
    startTransition(async () => {
      moveOptimistic({ id, stageId });
      const fd = new FormData();
      fd.set("locale", locale);
      fd.set("applicationId", id);
      fd.set("stageId", stageId);
      const result = await moveStageAction(fd);
      if (result?.error) setError(t(`errors.${result.error}`));
    });
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p role="alert" className="mx-auto max-w-7xl rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <div className="flex gap-4 overflow-x-auto pb-4" aria-busy={pending}>
        {stages.map((stage) => {
          const inStage = optimistic.filter((c) => c.stageId === stage.id);
          return (
            <section
              key={stage.id}
              data-stage={stage.id}
              aria-label={stage.name}
              onDragOver={readOnly ? undefined : (e) => {
                e.preventDefault();
                setOver(stage.id);
              }}
              onDragLeave={() => setOver((v) => (v === stage.id ? null : v))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                move(e.dataTransfer.getData("text/plain"), stage.id);
              }}
              className={`flex w-72 shrink-0 flex-col rounded-xl border p-3 ${over === stage.id ? "border-slate-500 bg-slate-100 dark:bg-slate-800" : "border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900"}`}
            >
              <h2 className="mb-3 flex items-center justify-between text-sm font-semibold">
                <span>{stage.name}</span>
                <span className="rounded-full bg-white px-2 text-xs text-slate-600 dark:bg-slate-950 dark:text-slate-400">{inStage.length}</span>
              </h2>
              <ul className="min-h-24 space-y-2">
                {inStage.map((card) => (
                  <li
                    key={card.id}
                    data-card={card.id}
                    draggable={!readOnly && !card.hired}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", card.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    className={`space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-sm dark:border-slate-700 dark:bg-slate-950 ${readOnly || card.hired ? "" : "cursor-grab"}`}
                  >
                    <Link href={`/dashboard/applications/${card.id}`} className="block font-medium hover:underline" dir="auto">
                      {card.name}
                    </Link>
                    <p className="text-xs text-slate-500">
                      {format.dateTime(new Date(card.submittedAt), { dateStyle: "medium" })}
                      {card.rating ? ` · ${"★".repeat(card.rating)}` : ""}
                      {card.interviews ? ` · ${t("interviewsCount", { count: card.interviews })}` : ""}
                    </p>
                    {card.cities ? <p data-card-cities className="text-xs text-slate-500">{card.cities}</p> : null}
                    {card.score != null || card.duplicate || card.stuckDays || card.failedAnswers || card.missing || card.review || card.tags.length ? (
                      <div className="flex flex-wrap gap-1">
                        {card.score != null ? <span data-card-score className="rounded bg-slate-900 px-1.5 text-xs text-white dark:bg-slate-100 dark:text-slate-900">{t("scoreOf", { score: card.score })}</span> : null}
                        {card.duplicate ? <span className="rounded bg-amber-50 px-1.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">{t("possibleDuplicate")}</span> : null}
                        {card.stuckDays ? (
                          <span className="rounded bg-red-50 px-1.5 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">
                            {t("stuckFor", { count: card.stuckDays })}
                          </span>
                        ) : null}
                        {card.review ? (
                          <span
                            data-card-review={card.review}
                            className={`rounded px-1.5 text-xs ${card.review === "ACCEPTED" ? "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300" : card.review === "DECLINED" ? "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300" : "bg-slate-100 dark:bg-slate-800"}`}
                          >
                            {t(`reviewStatus.${card.review}`)}
                          </span>
                        ) : null}
                        {card.failedAnswers ? (
                          <span className="rounded bg-amber-50 px-1.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                            {t("failedAnswers", { count: card.failedAnswers })}
                          </span>
                        ) : null}
                        {card.missing ? (
                          <span data-card-missing className="rounded bg-amber-50 px-1.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">{t("missingItems", { count: card.missing })}</span>
                        ) : null}
                        {card.tags.map((tag) => (
                          <span key={tag} className="rounded bg-slate-100 px-1.5 text-xs dark:bg-slate-800" dir="auto">{tag}</span>
                        ))}
                      </div>
                    ) : null}
                    {readOnly || card.hired ? null : (
                      <label className="flex items-center gap-2 text-xs text-slate-500">
                        <span>{t("moveTo")}</span>
                        <select
                          value={card.stageId}
                          onChange={(e) => move(card.id, e.target.value)}
                          className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-900"
                        >
                          {stages.map((s) => (
                            <option key={s.id} value={s.id} disabled={s.kind === "HIRED" && !!card.hireBlock}>{s.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
