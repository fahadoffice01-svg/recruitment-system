/** حروف تحذفها search_key في قاعدة البيانات: التشكيل والتطويل وعلامات الاتجاه. ومعها الحرف الصفري الذي لا تقبله القاعدة */
const DROPPED = /[\0\u0610-\u061A\u0640\u064B-\u065F\u0670\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const MAX_WORDS = 8;
/** ما دونها لا تكفي للفهرس، وتظهر داخل أغلب الكلمات (hr في through) */
const SHORT = 3;
/** أقل عدد أرقام يُعد بحثًا برقم الجوال */
const PHONE_DIGITS = 4;

export type SearchWord = { like: string; whole: string | null };

/** كلمات البحث كما تُمرر إلى search_key: الترتيب لا يهم، وعلى النتيجة أن تحويها كلها */
export function searchWords(q: string): SearchWord[] {
  const words = q.normalize("NFKC").replace(DROPPED, "").split(/\s+/).filter(Boolean);
  return [...new Set(words)].slice(0, MAX_WORDS).map((word) => ({
    like: `%${word.replace(/[\\%_]/g, "\\$&")}%`,
    // الكلمة القصيرة تُطلب كاملة في النصوص الطويلة، وقد تتصل بها الواو والباء واللام وأل (وHR)
    whole: [...word].length < SHORT ? `(^|[^[:alnum:]])[وف]?[بكل]?(ال)?${word.replace(/[^\p{L}\p{N}]/gu, "\\$&")}([^[:alnum:]]|$)` : null,
  }));
}

/** أرقام الجوال كما تقارنها phone_key: بلا رمز الدولة ولا الصفر الأول. null إن لم يكن البحث رقمًا */
export function phoneDigits(q: string): string | null {
  const text = q.normalize("NFKC").replace(DROPPED, "").replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 15));
  if (!/^\+?[\d\s()-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length < PHONE_DIGITS) return null;
  return digits.length >= 9 ? digits.slice(-9) : digits.replace(/^0+/, "") || null;
}

const FOLDED: Record<string, string> = { أ: "ا", إ: "ا", آ: "ا", ٱ: "ا", ة: "ه", ى: "ي", ی: "ي", ک: "ك" };
/** توحيد الكتابة كما في search_key، لتصفية قائمة قصيرة في المتصفح */
const fold = (text: string) => text.normalize("NFKC").replace(DROPPED, "").toLowerCase().replace(/[أإآٱةىیک]/g, (c) => FOLDED[c]);

/** في النص كل كلمات البحث بأي ترتيب. وبحث فارغ يطابق كل نص */
export function matchesText(text: string, q: string): boolean {
  const key = fold(text);
  return fold(q).split(/\s+/).every((word) => key.includes(word));
}
