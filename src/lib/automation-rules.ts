import type { AutomationMode } from "@/generated/prisma/enums";

/**
 * القواعد الجاهزة: لكل قاعدة حدث وشرط (في findMatches)، وإجراء، وأوضاعها المسموحة وإعداداتها الافتراضية وحدودها.
 * الشركة تعدّلها من لوحة التحكم، ويُحفظ التعديل في جدول AutomationRule.
 */
export const AUTOMATION_RULES = {
  job_expired: {
    action: "close_job",
    modes: ["OFF", "SUGGEST", "DELAYED", "AUTO"],
    mode: "AUTO",
    params: { delayHours: { value: 24, min: 1, max: 720 } },
  },
  job_filled: {
    action: "close_job",
    modes: ["OFF", "SUGGEST", "DELAYED", "AUTO"],
    mode: "AUTO",
    params: { delayHours: { value: 24, min: 1, max: 720 } },
  },
  job_low_applications: {
    action: "alert_low_applications",
    modes: ["OFF", "AUTO"],
    mode: "AUTO",
    params: { days: { value: 3, min: 1, max: 30 }, minApplications: { value: 5, min: 1, max: 1000 } },
  },
  // عند أول نشر، للشركة التي تستخدم بنك المواهب. تنبّه الأخصائي ولا تدعو أحدًا
  talent_match: {
    action: "suggest_talent",
    modes: ["OFF", "AUTO"],
    mode: "AUTO",
    params: { minPeople: { value: 1, min: 1, max: 100 } },
  },
  review_overdue: {
    action: "chase_reviews",
    modes: ["OFF", "AUTO"],
    mode: "AUTO",
    params: { remindHours: { value: 48, min: 1, max: 720 } },
  },
  // بعد قبول المدير المباشر. تعمل للوظائف التي حُدد مكان مقابلتها أو رابطها
  invite_accepted: {
    action: "send_invite",
    modes: ["OFF", "SUGGEST", "DELAYED", "AUTO"],
    mode: "SUGGEST",
    params: { rangeDays: { value: 14, min: 2, max: 60 }, deadlineDays: { value: 5, min: 1, max: 30 }, delayHours: { value: 2, min: 1, max: 720 } },
  },
  feedback_overdue: {
    action: "chase_feedback",
    modes: ["OFF", "AUTO"],
    mode: "AUTO",
    params: { remindHours: { value: 24, min: 1, max: 240 }, alertHours: { value: 72, min: 1, max: 480 } },
  },
  // إيقافها يجعل العروض التي تُرسل بعدها بلا مهلة
  offer_expiry: {
    action: "chase_offer",
    modes: ["OFF", "AUTO"],
    mode: "AUTO",
    params: { validDays: { value: 5, min: 1, max: 60 } },
  },
  // عند بلوغ مرحلة تطلب مستندات، ثم تذكير بالإلزامي منها
  documents_missing: {
    action: "chase_documents",
    modes: ["OFF", "AUTO"],
    mode: "AUTO",
    params: { remindDays: { value: 2, min: 1, max: 30 }, maxReminders: { value: 3, min: 1, max: 10 } },
  },
  approval_overdue: {
    action: "chase_approval",
    modes: ["OFF", "AUTO"],
    mode: "AUTO",
    params: { remindHours: { value: 24, min: 1, max: 720 }, escalateHours: { value: 72, min: 1, max: 1440 } },
  },
} as const satisfies Record<string, { action: string; modes: AutomationMode[]; mode: AutomationMode; params: Record<string, { value: number; min: number; max: number }> }>;

export type RuleKey = keyof typeof AUTOMATION_RULES;
export const RULE_KEYS = Object.keys(AUTOMATION_RULES) as RuleKey[];
export type RuleConfig = { mode: AutomationMode; params: Record<string, number> };

export function isRuleKey(value: string): value is RuleKey {
  return Object.hasOwn(AUTOMATION_RULES, value);
}

/** يدمج المحفوظ مع الافتراضي، ويتجاهل أي قيمة خارج الحدود */
export function ruleConfig(key: RuleKey, saved?: { mode: AutomationMode; params: unknown } | null): RuleConfig {
  const rule = AUTOMATION_RULES[key];
  const stored = (saved?.params ?? {}) as Record<string, unknown>;
  const params: Record<string, number> = {};
  for (const [name, p] of Object.entries(rule.params)) params[name] = isValidParam(p, stored[name]) ? stored[name] : p.value;
  const modes: readonly AutomationMode[] = rule.modes;
  return { mode: saved && modes.includes(saved.mode) ? saved.mode : rule.mode, params };
}

export function isValidParam(limits: { min: number; max: number }, value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= limits.min && value <= limits.max;
}
