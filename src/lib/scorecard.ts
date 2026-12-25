/** قواعد نماذج التقييم (Scorecards): من يرى ماذا، ومتى يُقفل التقييم، وملخص الدرجات */

type Feedback = { interviewerId: string };
type Panel<F extends Feedback> = { status: string; interviewers: { userId: string }[]; feedbacks: F[] };
type Score = { nameAr: string; nameEn: string; weight: number; score: number | null };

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

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const isNumber = (v: number | null): v is number => v !== null;

/** نتيجة مقيّم واحد: متوسط المعايير المقيّمة فقط حسب أوزانها، وفارغ إن لم يُقيَّم أي معيار */
export function weightedAverage(scores: Pick<Score, "score" | "weight">[]): number | null {
  const rated = scores.filter((s) => s.score !== null);
  const total = rated.reduce((sum, s) => sum + s.weight, 0);
  return total ? rated.reduce((sum, s) => sum + s.score! * s.weight, 0) / total : null;
}

/** نتيجة المرشح: متوسط نتائج المقيّمين، فلا يرجح رأي من قيّم معايير أكثر */
export function overallScore(feedbacks: { scores: Pick<Score, "score" | "weight">[] }[]): number | null {
  return mean(feedbacks.map((f) => weightedAverage(f.scores)).filter(isNumber));
}

/** ملخص كل معيار عبر المقيّمين، بترتيب ظهوره. المعيار المعاد تسميته يُحسب معيارًا آخر */
export function summarizeScores(feedbacks: { scores: Score[] }[]) {
  const groups = new Map<string, Score[]>();
  for (const s of feedbacks.flatMap((f) => f.scores)) {
    const key = JSON.stringify([s.nameAr, s.nameEn]);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()].map((scores) => {
    const values = scores.map((s) => s.score).filter(isNumber);
    return {
      nameAr: scores[0].nameAr,
      nameEn: scores[0].nameEn,
      // الوزن في آخر تقييم
      weight: scores.at(-1)!.weight,
      average: mean(values),
      count: values.length,
      min: values.length ? Math.min(...values) : null,
      max: values.length ? Math.max(...values) : null,
    };
  });
}
