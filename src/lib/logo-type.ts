export const MAX_LOGO_BYTES = 512 * 1024;

export const LOGO_TYPES = { png: "image/png", jpg: "image/jpeg" } as const;
export type LogoType = keyof typeof LOGO_TYPES;

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

/** النوع من محتوى الملف نفسه. SVG مرفوض لأنه قد يحمل سكربتًا، وWebP لأن بعض برامج البريد لا تعرضه */
export function detectLogoType(bytes: Uint8Array): LogoType | null {
  const starts = (signature: number[]) => signature.every((b, i) => bytes[i] === b);
  return starts(PNG) ? "png" : starts(JPEG) ? "jpg" : null;
}

/** اسم الملف وحده في الرابط، وهو عشوائي ويتغير مع كل شعار، فيُخزَّن في المتصفح دون أن يبقى القديم */
export const logoUrl = (logo: string) => `/api/logos/${logo}`;

type Size = { width: number; height: number };

/** مقاس الصورة من ترويستها، أو null إن كانت ناقصة */
export function logoSize(bytes: Uint8Array): Size | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = (width: number, height: number) => (width && height ? { width, height } : null);
  if (detectLogoType(bytes) === "png") return bytes.length < 24 ? null : size(view.getUint32(16), view.getUint32(20));
  // JPEG مقاطع متتابعة، والمقاس في مقطع SOF
  for (let at = 2; at + 9 <= bytes.length && bytes[at] === 0xff; ) {
    const marker = bytes[at + 1];
    if (marker === 0xff) at++; // حشو
    else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return size(view.getUint16(at + 7), view.getUint16(at + 5));
    else at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** أكبر مقاس يناسب ترويسة البريد دون تغيير النسبة. بعض برامج البريد تتجاهل max-width، فالمقاس يُكتب صريحًا */
export function fitLogo({ width, height }: Size): Size {
  const scale = Math.min(48 / height, 240 / width);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
