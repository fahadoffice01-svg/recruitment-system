import type { QuestionType } from "@/generated/prisma/enums";

export type QuestionRule = {
  type: QuestionType;
  options: string[];
  requiredAnswer: string | null;
};

/** يتحقق أن الإجابة صالحة لنوع السؤال */
export function isValidAnswer(q: QuestionRule, value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 500) return false;
  switch (q.type) {
    case "YES_NO":
      return v === "yes" || v === "no";
    case "NUMBER":
      return /^\d{1,6}(\.\d{1,2})?$/.test(v);
    case "SINGLE_CHOICE":
      return q.options.includes(v);
    case "SHORT_TEXT":
      return true;
  }
}

/** هل تطابق الإجابة المطلوبة؟ null إن لم تكن للسؤال إجابة مطلوبة */
export function answerPasses(q: QuestionRule, value: string): boolean | null {
  const required = q.requiredAnswer?.trim();
  if (!required) return null;
  const v = value.trim();
  switch (q.type) {
    case "YES_NO":
      return v === required.toLowerCase();
    case "NUMBER":
      return Number(v) >= Number(required);
    case "SINGLE_CHOICE":
      return v === required;
    case "SHORT_TEXT":
      return v.toLowerCase() === required.toLowerCase();
  }
}

export type WeightedQuestion = QuestionRule & { weight: number };

/** نصيب الإجابة من وزن سؤالها، من 0 إلى 1. الرقم الأقل من المطلوب يأخذ نصيبه بالنسبة */
export function answerShare(q: QuestionRule, value: string): number {
  if (answerPasses(q, value)) return 1;
  if (q.type !== "NUMBER") return 0;
  const share = Number(value) / Number(q.requiredAnswer);
  return share > 0 && share < 1 ? share : 0;
}

/**
 * نقاط المطابقة من 100، من إجابات الأسئلة ذات الوزن فقط. null لوظيفة بلا أوزان.
 * لا تدخل فيها السيرة ولا أي بيانات من الملف، ولا يُرفض أحد بسببها.
 */
export function screeningScore(answers: { question: WeightedQuestion; value: string }[]): number | null {
  const weighted = answers.filter((a) => a.question.weight > 0);
  const total = weighted.reduce((sum, a) => sum + a.question.weight, 0);
  if (!total) return null;
  return Math.round((100 * weighted.reduce((sum, a) => sum + a.question.weight * answerShare(a.question, a.value), 0)) / total);
}
