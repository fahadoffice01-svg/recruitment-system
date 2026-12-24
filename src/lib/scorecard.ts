/** قواعد نماذج التقييم (Scorecards): من يرى ماذا، ومتى يُقفل التقييم، وملخص الدرجات */

type Feedback = { interviewerId: string };
type Panel<F extends Feedback> = { status: string; interviewers: { userId: string }[]; feedbacks: F[] };
type Score = { nameAr: string; nameEn: string; score: number | null };

/**
 * التقييمات التي يراها المستخدم في مقابلة: المقيّم المسند، ولو كان من فريق التوظيف،
 * يرى تقييمه فقط حتى يرسله، فلا يتأثر برأي زملائه.
 * الوصول إلى المقابلة نفسها يُتحقق منه قبل ذلك في applicationAccess.
 */
export function visibleFeedbacks<F extends Feedback>(interview: Panel<F>, userId: string): F[] {
  const pending =
    interview.interviewers.some((i) => i.userId === userId) &&
    !interview.feedbacks.some((f) => f.interviewerId === userId) &&
    interview.status !== "CANCELLED" &&
    interview.status !== "NO_SHOW";
  return pending ? [] : interview.feedbacks;
}

/** يُقفل تقييم المستخدم عندما يوجد تقييم زميل يستطيع رؤيته */
export function isFeedbackLocked(interview: { feedbacks: Feedback[] }, userId: string): boolean {
  return interview.feedbacks.some((f) => f.interviewerId === userId) && interview.feedbacks.some((f) => f.interviewerId !== userId);
}

/** متوسط المعايير المقيّمة فقط، وفارغ إن لم يُقيَّم أي معيار */
export function criterionAverage(scores: Pick<Score, "score">[]): number | null {
  const values = scores.map((s) => s.score).filter((v): v is number => v !== null);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

/** ملخص كل معيار عبر المقيّمين، بترتيب ظهوره. المعيار المعاد تسميته يُحسب معيارًا آخر */
export function summarizeScores(feedbacks: { scores: Score[] }[]) {
  const groups = new Map<string, Score[]>();
  for (const s of feedbacks.flatMap((f) => f.scores)) {
    const key = JSON.stringify([s.nameAr, s.nameEn]);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()].map((scores) => {
    const values = scores.map((s) => s.score).filter((v): v is number => v !== null);
    return {
      nameAr: scores[0].nameAr,
      nameEn: scores[0].nameEn,
      average: criterionAverage(scores),
      count: values.length,
      min: values.length ? Math.min(...values) : null,
      max: values.length ? Math.max(...values) : null,
    };
  });
}
