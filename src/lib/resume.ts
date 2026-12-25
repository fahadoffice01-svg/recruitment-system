import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { putObject } from "@/lib/storage";

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;

const TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

/** نتحقق من محتوى الملف نفسه (magic bytes) ولا نثق بالاسم أو النوع الذي يرسله المتصفح */
export function detectResumeType(bytes: Uint8Array, fileName: string): keyof typeof TYPES | null {
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  if (isPdf) return "pdf";
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04; // PK..
  if (isZip && fileName.toLowerCase().endsWith(".docx")) return "docx";
  return null;
}

export const safeFileName = (name: string, fallback: string) => name.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || fallback;

export type ResumeUploadError = "resumeMissing" | "resumeTooLarge" | "resumeType";

export async function saveResume(
  profileId: string,
  file: File,
): Promise<{ id: string } | { error: ResumeUploadError }> {
  if (!file || file.size === 0) return { error: "resumeMissing" };
  if (file.size > MAX_RESUME_BYTES) return { error: "resumeTooLarge" };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectResumeType(bytes, file.name);
  if (!type) return { error: "resumeType" };

  // اسم التخزين عشوائي ولا يحمل أي بيانات شخصية
  const storageKey = `${profileId}/${randomUUID()}.${type}`;
  await putObject(storageKey, bytes, TYPES[type]);

  const extractedText = await extractResumeText(bytes, type);
  const resume = await db.resume.create({
    data: { profileId, fileName: safeFileName(file.name, `resume.${type}`), storageKey, mimeType: TYPES[type], sizeBytes: file.size, extractedText },
    select: { id: true },
  });
  return resume;
}

const MAX_TEXT_CHARS = 100_000;

/**
 * استخراج نص السيرة داخل الخادم نفسه (بدون أي خدمة خارجية) لتمكين البحث.
 * أي فشل في الاستخراج لا يمنع حفظ السيرة.
 */
export async function extractResumeText(
  bytes: Uint8Array,
  type: keyof typeof TYPES,
): Promise<string | null> {
  try {
    let text: string;
    if (type === "pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      text = (await extractText(pdf, { mergePages: true })).text;
    } else {
      const mammoth = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    }
    const clean = text.replace(/\u0000/g, "").replace(/\s+/g, " ").trim();
    return clean ? clean.slice(0, MAX_TEXT_CHARS) : null;
  } catch {
    return null;
  }
}
