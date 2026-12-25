import { z } from "zod";

export const MAX_REQUIREMENTS = 10;

/** بند في مرحلة: مستند يرفعه المتقدم، أو تحقق يسجله فريق التوظيف ولا يراه المتقدم */
export const requirementSchema = z.object({
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
  type: z.enum(["DOCUMENT", "CHECK"]),
  mandatory: z.boolean(),
});
export type RequirementInput = z.infer<typeof requirementSchema>;

/** بنود محفوظة في قالب. أي بند غير صالح يُتجاهل */
export function parseRequirements(value: unknown): RequirementInput[] {
  return Array.isArray(value) ? value.flatMap((v) => requirementSchema.safeParse(v).data ?? []) : [];
}

type Item = { requirementId: string; status: string };
type Requirement = { id: string; mandatory: boolean };

const isSettled = (requirementId: string, items: Item[]) => items.some((i) => i.requirementId === requirementId && (i.status === "ACCEPTED" || i.status === "WAIVED"));

/** البنود الإلزامية التي لم تُقبل ولم تُستثنَ. المرفوع وحده لا يكفي */
export const missingMandatory = <R extends Requirement>(requirements: R[], items: Item[]): R[] => requirements.filter((r) => r.mandatory && !isSettled(r.id, items));

/** ما ينتظر المتقدم: مستند لم يُرفع أو طُلب بديل له. ما ينتظر مراجعة الفريق لا يُذكَّر به */
export const awaitingCandidate = <R extends { id: string; type: string }>(requirements: R[], items: Item[]): R[] =>
  requirements.filter((r) => r.type === "DOCUMENT" && (items.find((i) => i.requirementId === r.id)?.status ?? "REJECTED") === "REJECTED");

const DOCUMENT_TYPES = [
  { ext: "pdf", mime: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46] },
  { ext: "jpg", mime: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
  { ext: "png", mime: "image/png", magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
] as const;

/** نوع المستند من محتواه، لا من اسمه */
export const detectDocumentType = (bytes: Uint8Array) => DOCUMENT_TYPES.find((t) => t.magic.every((b, i) => bytes[i] === b)) ?? null;
