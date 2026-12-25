import { z } from "zod";
import type { CustomRuleAction, CustomRuleEvent } from "@/generated/prisma/enums";

/**
 * ما يمكن أن تختاره الشركة في قواعدها: لكل حدث إجراءاته وشروطه المسموحة.
 * الرفض والعرض والتعيين ليست هنا عمدًا.
 * نقل المرحلة متاح بعد حدث يبدأه إنسان فقط، فلا تستدعي قاعدة قاعدة أخرى بلا نهاية.
 */
export const CUSTOM_EVENTS = {
  APPLICATION_RECEIVED: { actions: ["NOTIFY_TEAM", "ADD_TAG", "REQUEST_REVIEW", "MOVE_NEXT"], conditions: [] },
  STAGE_ENTERED: { actions: ["NOTIFY_TEAM", "ADD_TAG", "REQUEST_REVIEW"], conditions: ["stageKind"] },
  STAGE_WAITING: { actions: ["NOTIFY_TEAM", "ADD_TAG", "REQUEST_REVIEW"], conditions: ["stageKind"] },
  REVIEW_ACCEPTED: { actions: ["MOVE_NEXT", "ADD_TAG"], conditions: [] },
  FEEDBACK_COMPLETE: { actions: ["MOVE_NEXT", "NOTIFY_TEAM", "ADD_TAG"], conditions: ["minInterview"] },
} as const satisfies Record<CustomRuleEvent, { actions: CustomRuleAction[]; conditions: ("stageKind" | "minInterview")[] }>;

export const CUSTOM_EVENT_KEYS = Object.keys(CUSTOM_EVENTS) as CustomRuleEvent[];
export const CONDITION_STAGE_KINDS = ["SCREENING", "INTERVIEW", "OFFER"] as const;

/** عدد القواعد محدود حتى تبقى الدورة سريعة والقواعد مفهومة */
export const MAX_CUSTOM_RULES = 50;

const conditionsSchema = z
  .object({
    departmentId: z.string().min(1).max(50),
    source: z.string().regex(/^[a-z0-9_-]{1,30}$/),
    minScore: z.number().int().min(1).max(100),
    minYears: z.number().int().min(1).max(50),
    stageKind: z.enum(CONDITION_STAGE_KINDS),
    minInterview: z.number().min(1).max(5),
  })
  .partial()
  .strict();

export type RuleConditions = z.infer<typeof conditionsSchema>;

export const customRuleSchema = z
  .object({
    nameAr: z.string().trim().min(2).max(100),
    nameEn: z.string().trim().min(2).max(100),
    event: z.enum(CUSTOM_EVENT_KEYS as [CustomRuleEvent, ...CustomRuleEvent[]]),
    waitDays: z.number().int().min(1).max(90).nullable(),
    conditions: conditionsSchema,
    action: z.enum(["NOTIFY_TEAM", "REQUEST_REVIEW", "MOVE_NEXT", "ADD_TAG"]),
    tag: z.string().trim().min(1).max(40).nullable(),
    mode: z.enum(["SUGGEST", "AUTO"]),
  })
  .refine((r) => (CUSTOM_EVENTS[r.event].actions as readonly CustomRuleAction[]).includes(r.action))
  .refine((r) => (r.event === "STAGE_WAITING") === (r.waitDays !== null))
  .refine((r) => (r.action === "ADD_TAG") === (r.tag !== null))
  .refine((r) => (["stageKind", "minInterview"] as const).every((c) => r.conditions[c] === undefined || (CUSTOM_EVENTS[r.event].conditions as readonly string[]).includes(c)));

export type CustomRuleInput = z.infer<typeof customRuleSchema>;

/** شروط محفوظة. شكل لا نعرفه يعيد فارغًا، فلا تعمل القاعدة بشروط أوسع مما اختير */
export function parseConditions(value: unknown): RuleConditions | null {
  const parsed = conditionsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** المرحلة التالية إن كان للقاعدة أن تنقل إليها. العرض والتعيين قرار إنسان */
export function nextOpenStage<T extends { order: number; kind: string }>(stages: T[], order: number): T | undefined {
  const next = [...stages].sort((a, b) => a.order - b.order).find((s) => s.order > order);
  return next && next.kind !== "OFFER" && next.kind !== "HIRED" ? next : undefined;
}
