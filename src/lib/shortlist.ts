/** أقصى عدد في قائمة واحدة، حتى يراجعها الأخصائي فعلًا قبل التأكيد */
export const MAX_SHORTLIST = 50;

/** من مرحلة استقبال الطلبات إلى التي تليها. العرض والتعيين ليسا وجهة لقائمة مختصرة */
export function shortlistStages<T extends { kind: string }>(stages: T[]): { first?: T; next?: T } {
  const next = stages[1];
  return { first: stages[0], next: next && next.kind !== "OFFER" && next.kind !== "HIRED" ? next : undefined };
}

/** أعلى الطلبات نقاطًا. من يتساوى مع آخر القائمة يدخلها حتى الحد الأقصى، والصفحة تنبّه إن بقي متساوون خارجها */
export function proposeShortlist<T extends { score: number | null }>(ranked: T[], { top, min }: { top: number; min: number }): T[] {
  const eligible = ranked.filter((a) => a.score != null && a.score >= min);
  const cutoff = eligible[top - 1]?.score;
  const list = cutoff == null ? eligible : eligible.filter((a) => a.score! >= cutoff);
  return list.slice(0, MAX_SHORTLIST);
}
