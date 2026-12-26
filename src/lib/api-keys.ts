import { createHash, randomBytes } from "node:crypto";

// مفاتيح واجهة الربط ومعاملات قوائمها: دوال خالصة بلا قاعدة بيانات، فتُختبر وحدها

/** ما يُعرض من المفتاح بعد إنشائه، ليميّزه المدير */
const SHOWN = 10;

/** 256 بت عشوائية، فتكفيها بصمة سريعة: لا يمكن تخمينها ولو تسربت القاعدة */
export function newApiKey() {
  const key = `ats_${randomBytes(32).toString("base64url")}`;
  return { key, prefix: key.slice(0, SHOWN), hash: hashApiKey(key) };
}

export const hashApiKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** المفتاح من ترويسة Authorization، أو null إن لم يكن بالشكل المعروف */
export const bearerKey = (header: string | null) => /^Bearer (ats_[\w-]{43})$/i.exec(header ?? "")?.[1] ?? null;

export type Position = { at: Date; id: string };

/** مؤشر الصفحة: وقت آخر سجل ومعرّفه. يحمل المعرّف لأن سجلات كثيرة قد تتغير في اللحظة نفسها */
export const encodeCursor = ({ at, id }: Position) => Buffer.from(`${at.toISOString()}|${id}`).toString("base64url");

/** وقت صالح ضمن مدى معقول. JavaScript يقلب 30 فبراير إلى مارس بصمت، فنتحقق من وجود اليوم نفسه */
function realTime(value: string): Date | null {
  const day = value.slice(0, 10);
  const midnight = new Date(`${day}T00:00:00Z`);
  const at = new Date(value);
  if (Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day || Number.isNaN(at.getTime())) return null;
  return at.getUTCFullYear() >= 1970 && at.getUTCFullYear() < 2200 ? at : null;
}

/** معرّف قد يوجد في قاعدة البيانات */
export const isRecordId = (id: string) => /^[\w-]{1,64}$/.test(id);

/** موضع نهاية القائمة: كل ما استقر حتى الآن قُرئ. يتقدم مع كل مزامنة ولو لم يتغير شيء، فلا يتقادم مؤشر من يزامن بانتظام */
export const endOfList = (after: Position | null, until: Date): Position => (after && after.at > until ? after : { at: until, id: "" });

export function decodeCursor(value: string): Position | null {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\|([\w-]{0,64})$/.exec(Buffer.from(value, "base64url").toString());
  const at = match && realTime(match[1]);
  return match && at ? { at, id: match[2] } : null;
}

export type ListQuery = { limit: number; after: Position | null };

/** يقرأ معاملات القوائم. الاسم الخاطئ خطأ صريح، فلا يظن المستدعي أن التصفية طُبقت */
export function parseListQuery(params: URLSearchParams): ListQuery | { error: string } {
  for (const name of params.keys()) if (!["limit", "cursor", "updated_since"].includes(name)) return { error: `Unknown parameter: ${name.slice(0, 40)}` };
  const limit = params.get("limit") ?? "50";
  if (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 100) return { error: "limit must be a whole number from 1 to 100" };
  const cursor = params.get("cursor");
  const since = params.get("updated_since");
  if (cursor !== null && since !== null) return { error: "Use either cursor or updated_since, not both" };
  if (cursor !== null) {
    const after = decodeCursor(cursor);
    return after ? { limit: Number(limit), after } : { error: "cursor is not valid" };
  }
  if (since === null) return { limit: Number(limit), after: null };
  // المنطقة الزمنية إلزامية، وإلا اختلف المعنى بين الخادمين
  const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(since) ? realTime(since) : null;
  if (!at) return { error: "updated_since must be an ISO 8601 time with a time zone, such as 2026-01-31T09:00:00Z" };
  // معرّف فارغ يسبق كل معرّف، فيدخل ما تغير في اللحظة نفسها
  return { limit: Number(limit), after: { at, id: "" } };
}
