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
