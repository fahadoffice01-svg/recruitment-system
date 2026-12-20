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
