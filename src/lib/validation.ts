import { z } from "zod";
import { STAFF_ROLES } from "./roles";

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

export const createStaffSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: emailSchema,
  password: passwordSchema,
  role: z.enum(STAFF_ROLES),
});

export const updateRoleSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(STAFF_ROLES),
});

// ───────────── الوظائف ─────────────

const optionalInt = (max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
    z.number().int().min(0).max(max).optional(),
  );

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(max).optional(),
  );

export const screeningQuestionSchema = z
  .object({
    textAr: z.string().trim().min(2).max(300),
    textEn: z.string().trim().min(2).max(300),
    type: z.enum(["YES_NO", "NUMBER", "SHORT_TEXT", "SINGLE_CHOICE"]),
    options: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
    requiredAnswer: optionalText(100),
    isKnockout: z.boolean().default(false),
  })
  .refine((q) => q.type !== "SINGLE_CHOICE" || q.options.length >= 2, {
    message: "choiceNeedsOptions",
    path: ["options"],
  })
  .refine((q) => !q.isKnockout || !!q.requiredAnswer, {
    message: "knockoutNeedsAnswer",
    path: ["requiredAnswer"],
  });

export const MAX_CRITERIA = 10;

export const criterionSchema = z.object({
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
});

export const jobSchema = z
  .object({
    titleAr: z.string().trim().min(2).max(150),
    titleEn: z.string().trim().min(2).max(150),
    descriptionAr: z.string().trim().min(20).max(10000),
    descriptionEn: z.string().trim().min(20).max(10000),
    requirementsAr: optionalText(10000),
    requirementsEn: optionalText(10000),
    location: z.string().trim().min(2).max(100),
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
    questions: z.array(screeningQuestionSchema).max(15),
    criteria: z.array(criterionSchema).max(MAX_CRITERIA),
  })
  .refine(
    (j) => j.salaryMin == null || j.salaryMax == null || j.salaryMin <= j.salaryMax,
    { message: "salaryRange", path: ["salaryMax"] },
  )
  // الملخص يجمع الدرجات بالاسم، فلا يتكرر اسم في الوظيفة نفسها
  .refine(
    (j) => (["nameAr", "nameEn"] as const).every((k) => new Set(j.criteria.map((c) => c[k].toLowerCase())).size === j.criteria.length),
    { message: "criterionDuplicate", path: ["criteria"] },
  );

export type JobInput = z.infer<typeof jobSchema>;
export type ScreeningQuestionInput = z.infer<typeof screeningQuestionSchema>;

export const departmentSchema = z.object({
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
});
