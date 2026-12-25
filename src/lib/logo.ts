import "server-only";
import { randomUUID } from "node:crypto";
import { LOGO_TYPES, MAX_LOGO_BYTES, detectLogoType, fitLogo, logoSize, type LogoType } from "@/lib/logo-type";
import { deleteObjects, getObjectStream, putObject } from "@/lib/storage";

const keyOf = (logo: string) => `logos/${logo}`;
export const logoContentType = (logo: string) => LOGO_TYPES[logo.split(".").at(-1) as LogoType];

/** يحفظ الملف ويعيد اسمه، ليُسجل بعدها في الشركة */
export async function storeLogo(file: unknown): Promise<{ logo: string } | { error: "logoType" | "logoTooLarge" | "logoStorage" }> {
  if (!(file instanceof File) || file.size === 0) return { error: "logoType" };
  if (file.size > MAX_LOGO_BYTES) return { error: "logoTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectLogoType(bytes);
  if (!type || !logoSize(bytes)) return { error: "logoType" };
  const logo = `${randomUUID()}.${type}`;
  try {
    await putObject(keyOf(logo), bytes, LOGO_TYPES[type]);
  } catch (error) {
    console.error("[logo] not stored", error);
    return { error: "logoStorage" };
  }
  return { logo };
}

export const readLogo = (logo: string) => getObjectStream(keyOf(logo));

/** ملف بقي في التخزين لا يظهر لأحد، فلا يُعد فشلًا */
export const removeLogo = (logo: string) => deleteObjects([keyOf(logo)]).catch((error) => console.error("[logo] not removed", logo, error));

/** محتوى الشعار ومقاسه في البريد، أو null إن تعذرت قراءته خلال المهلة، فلا تنتظر الرسائل التخزين */
export async function loadLogo(logo: string, timeoutMs = 5_000) {
  let timer: NodeJS.Timeout | undefined;
  try {
    const read = readLogo(logo).then(async (stream) => Buffer.from(await new Response(stream).arrayBuffer()));
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), timeoutMs); });
    const content = await Promise.race([read, late]);
    const size = logoSize(content);
    return size && { content, contentType: logoContentType(logo), ...fitLogo(size) };
  } catch (error) {
    console.error("[logo] unavailable", logo, error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
