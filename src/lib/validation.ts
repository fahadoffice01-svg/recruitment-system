import { WEBHOOK_EVENTS } from "@/lib/webhook-events";
import { z } from "zod";
import { API_SCOPES, KEY_DAYS, normalizeScopes } from "@/lib/api-scopes";
import { MAX_OTHER_CITIES, canonicalCity, otherCities } from "@/lib/cities";
import { isValidAnswer } from "@/lib/screening";
import { MAX_REQUIREMENTS, requirementSchema } from "@/lib/requirement-rules";
import { PERMISSIONS, STAFF_ROLES, normalizePermissions } from "./roles";

export const emailSchema = z.email().trim().toLowerCase().max(254);

// 10 أحرف على الأقل، وحد أعلى يمنع إرهاق الخادم بالتشفير
export const passwordSchema = z.string().min(10).max(128);

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: emailSchema,
  password: passwordSchema,
  consent: z.literal("on"),
});

/** دور جاهز، أو معرّف دور أنشأته الشركة. الدور المخصص يحفظ مع INTERVIEWER الذي لا يمنح شيئًا */
const roleChoice = z.string().min(1).max(50).transform((value) => {
  const role = STAFF_ROLES.find((r) => r === value);
  return role ? { role, customRoleId: null } : { role: "INTERVIEWER" as const, customRoleId: value };
});

export const apiKeySchema = z.object({
  name: z.string().trim().min(2).max(100),
  scopes: z.array(z.string()).transform(normalizeScopes).pipe(z.array(z.enum(API_SCOPES)).min(1)),
  days: z.coerce.number().refine((d) => (KEY_DAYS as readonly number[]).includes(d)),
  companyId: z.string().max(50).default(""),
});

export const webhookSchema = z.object({
  name: z.string().trim().min(2).max(100),
  url: z.string().trim().min(1).max(500),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).transform((chosen) => WEBHOOK_EVENTS.filter((e) => chosen.includes(e))),
  companyId: z.string().max(50).default(""),
});

export const customRoleSchema = z.object({
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
  permissions: z.array(z.string()).transform(normalizePermissions).pipe(z.array(z.enum(PERMISSIONS)).min(1)),
});

export const createStaffSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: emailSchema,
  // فارغة لمن يدخل بالدخول الموحد فقط، ويتحقق الإجراء من أن ذلك متاح
  password: passwordSchema.or(z.literal("")),
  role: roleChoice,
  companyId: z.string().max(50).default(""),
});

export const updateRoleSchema = z.object({
  userId: z.string().min(1),
  role: roleChoice,
});

// ───────────── الوظائف ─────────────

const optionalInt = (max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
    z.number().int().min(0).max(max).optional(),
  );

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v),
    z.string().trim().max(max).optional(),
  );

export const screeningQuestionSchema = z
  .object({
    // معرّف السؤال المحفوظ، لنطابق به بعد قفل الأسئلة
    id: z.string().max(50).optional(),
    textAr: z.string().trim().min(2).max(300),
    textEn: z.string().trim().min(2).max(300),
    type: z.enum(["YES_NO", "NUMBER", "SHORT_TEXT", "SINGLE_CHOICE"]),
    options: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
    requiredAnswer: optionalText(100),
    isKnockout: z.boolean().default(false),
    weight: z.number().int().min(0).max(10).default(0),
  })
  .refine((q) => q.type !== "SINGLE_CHOICE" || q.options.length >= 2, {
    message: "choiceNeedsOptions",
    path: ["options"],
  })
  .refine((q) => !q.isKnockout || !!q.requiredAnswer, {
    message: "knockoutNeedsAnswer",
    path: ["requiredAnswer"],
  })
  // إجابة لا يستطيع أحد إعطاءها تجعل نقاط الجميع صفرًا
  .refine((q) => q.weight === 0 || (!!q.requiredAnswer && isValidAnswer({ ...q, requiredAnswer: q.requiredAnswer }, q.type === "YES_NO" ? q.requiredAnswer.toLowerCase() : q.requiredAnswer)), {
    message: "weightNeedsAnswer",
    path: ["requiredAnswer"],
  });

export const MAX_CRITERIA = 10;

export const criterionSchema = z.object({
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
  weight: z.number().int().min(1).max(5).default(1),
});

export const MAX_STAGES = 12;

const uniqueNames = (rows: { nameAr: string; nameEn: string }[]) =>
  (["nameAr", "nameEn"] as const).every((k) => new Set(rows.map((r) => r[k].toLowerCase())).size === rows.length);

/** يبدأ المسار بمرحلة مراجعة وينتهي بالعرض ثم التعيين، وما بينهما مراجعة أو مقابلة بأي ترتيب */
export const stageTemplateSchema = z.object({
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
  stages: z
    .array(
      z.object({
        nameAr: z.string().trim().min(2).max(60),
        nameEn: z.string().trim().min(2).max(60),
        kind: z.enum(["SCREENING", "INTERVIEW", "OFFER", "HIRED"]),
        requirements: z.array(requirementSchema).max(MAX_REQUIREMENTS).refine(uniqueNames, { message: "requirementDuplicate" }).default([]),
      }),
    )
    .min(3)
    .max(MAX_STAGES)
    .refine(
      (s) =>
        s[0]?.kind === "SCREENING" &&
        s.at(-2)?.kind === "OFFER" &&
        s.at(-1)?.kind === "HIRED" &&
        s.slice(0, -2).every((x) => x.kind === "SCREENING" || x.kind === "INTERVIEW"),
      { message: "stageOrder" },
    )
    .refine(uniqueNames, { message: "stageDuplicate" })
    // قبول المتقدم للعرض يسجل التعيين فورًا، فالمتطلبات تكتمل قبل العرض
    .refine((s) => s.slice(-2).every((x) => x.requirements.length === 0), { message: "stageTemplateInvalid" }),
});

/** الحقل الذي تُرك فارغًا لا يُعدّ مدينة */
const otherLocationsSchema = z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => typeof x !== "string" || x.trim()) : []), z.array(z.string().trim().min(2).max(100)).max(MAX_OTHER_CITIES));
const uniqueCities = <T extends { location: string; otherLocations: string[] }>(job: T): T => ({ ...job, otherLocations: otherCities(job.location, job.otherLocations) });

export const jobSchema = z
  .object({
    titleAr: z.string().trim().min(2).max(150),
    titleEn: z.string().trim().min(2).max(150),
    descriptionAr: z.string().trim().min(20).max(10000),
    descriptionEn: z.string().trim().min(20).max(10000),
    requirementsAr: optionalText(10000),
    requirementsEn: optionalText(10000),
    location: z.string().trim().min(2).max(100).transform(canonicalCity),
    otherLocations: otherLocationsSchema,
    companyId: optionalText(50),
    departmentId: optionalText(50),
    employmentType: z.enum(["FULL_TIME", "PART_TIME", "CONTRACT", "INTERNSHIP"]),
    workplaceType: z.enum(["ONSITE", "HYBRID", "REMOTE"]),
    minExperience: optionalInt(50),
    salaryMin: optionalInt(10_000_000),
    salaryMax: optionalInt(10_000_000),
    showSalary: z.preprocess((v) => v === "on", z.boolean()),
    closesAt: z.preprocess(
      (v) => (v === "" || v == null ? undefined : v),
      z.iso.date().optional(),
    ),
    openings: z.preprocess((v) => (v === "" || v == null ? undefined : Number(v)), z.number().int().min(1).max(1000).optional()),
    publishAt: optionalText(16),
    hiringManagerId: optionalText(50),
    stageTemplateId: optionalText(50),
    interviewType: z.enum(["PHONE", "TECHNICAL", "ONSITE", "FINAL"]),
    interviewMinutes: z.coerce.number().int().min(15).max(480),
    interviewLocation: optionalText(200),
    interviewUrl: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.url({ protocol: /^https$/ }).max(500).optional()),
    questions: z.array(screeningQuestionSchema).max(15),
    criteria: z.array(criterionSchema).max(MAX_CRITERIA),
  })
  .refine(
    (j) => j.salaryMin == null || j.salaryMax == null || j.salaryMin <= j.salaryMax,
    { message: "salaryRange", path: ["salaryMax"] },
  )
  // الملخص يجمع الدرجات بالاسم، فلا يتكرر اسم في الوظيفة نفسها
  .refine(
    (j) => uniqueNames(j.criteria),
    { message: "criterionDuplicate", path: ["criteria"] },
  )
  .transform(uniqueCities);

/** طلب احتياج: ما يحتاجه المعتمدون فقط. وصف الوظيفة وأسئلتها يكتبها أخصائي التوظيف بعد الاعتماد */
export const requisitionSchema = z
  .object({
    titleAr: z.string().trim().min(2).max(150),
    titleEn: z.string().trim().min(2).max(150),
    companyId: optionalText(50),
    departmentId: optionalText(50),
    hiringManagerId: z.string().min(1).max(50),
    location: z.string().trim().min(2).max(100).transform(canonicalCity),
    otherLocations: otherLocationsSchema,
    employmentType: z.enum(["FULL_TIME", "PART_TIME", "CONTRACT", "INTERNSHIP"]),
    workplaceType: z.enum(["ONSITE", "HYBRID", "REMOTE"]),
    openings: z.coerce.number().int().min(1).max(1000),
    salaryMin: optionalInt(10_000_000),
    salaryMax: optionalInt(10_000_000),
    reason: z.enum(["NEW", "REPLACEMENT"]),
    justification: z.string().trim().min(10).max(2000),
    neededBy: z.iso.date(),
  })
  .refine((r) => r.salaryMin == null || r.salaryMax == null || r.salaryMin <= r.salaryMax, { message: "salaryRange", path: ["salaryMax"] })
  .transform(uniqueCities);

export type JobInput = z.infer<typeof jobSchema>;
export type ScreeningQuestionInput = z.infer<typeof screeningQuestionSchema>;

const names = { nameAr: z.string().trim().min(2).max(100), nameEn: z.string().trim().min(2).max(100) };

/** مدد بنك المواهب بالشهور، و0 يعني أن الشركة لا تستخدمه */
export const POOL_MONTHS = [0, 6, 12, 18, 24] as const;

export const companySchema = z.object({ ...names, talentPoolMonths: z.coerce.number().pipe(z.literal(POOL_MONTHS)), requireRequisition: z.preprocess((v) => v === "on", z.boolean()) });
export const departmentSchema = z.object({ ...names, sector: z.string().trim().max(100).transform((s) => s || null) });

export const privacyNoticeSchema = z.object({
  bodyAr: z.string().trim().min(200).max(30_000),
  bodyEn: z.string().trim().min(200).max(30_000),
  // إشعار بلا جهة تواصل لا يتيح للمتقدم ممارسة حقوقه
  contact: z.string().trim().toLowerCase().pipe(z.email()).pipe(z.string().max(200)),
  acknowledge: z.boolean(),
});

const requestDetails = z.string().trim().min(10).max(3000);
export const dataRequestSchema = z.object({ type: z.enum(["ACCESS", "CORRECTION", "DELETION", "OBJECTION", "OTHER"]), details: requestDetails });
export const externalRequestSchema = dataRequestSchema.extend({
  channel: z.enum(["EMAIL", "PHONE", "IN_PERSON"]),
  requester: z.string().trim().min(3).max(300),
  received: z.iso.date(),
});
export const extendRequestSchema = (max: number) => z.object({ days: z.coerce.number().int().min(1).max(max), reason: z.string().trim().min(10).max(1000) });
export const closeRequestSchema = z.object({ outcome: z.enum(["DONE", "PARTIAL", "REFUSED"]), reply: requestDetails });
