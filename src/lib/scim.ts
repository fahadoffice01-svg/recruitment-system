import "server-only";
import { findKey, recordAccess } from "@/lib/api";
import { isRecordId } from "@/lib/api-keys";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/notify";
import { dropResetTokens } from "@/lib/password-reset";
import { allowHit } from "@/lib/rate-limit";
import { releaseJobs } from "@/lib/requisitions";
import { STAFF_ROLES } from "@/lib/roles";
import { ScimError, discovery, errorBody, listBody, onlyDisable, parseFilter, parsePage, parsePatch, parseUser, userResource, type Changes, type Member } from "@/lib/scim-protocol";
import { ssoConfig } from "@/lib/sso";
import { isEmergencyAccount } from "@/lib/sso-config";
import type { ApiKey, Prisma } from "@/generated/prisma/client";

/** جهات الهوية ترسل دفعات سريعة: Entra ID يتوقع 25 طلبًا في الثانية */
const PER_MINUTE = 1500;
const MAX_BODY = 64 * 1024;

const memberSelect = { id: true, email: true, name: true, externalId: true, isActive: true, createdAt: true, updatedAt: true } satisfies Prisma.UserSelect;
const notFound = () => new ScimError(404, "No such user");
const taken = () => new ScimError(409, "This email or externalId already belongs to another account", "uniqueness");

/** الموظفون الذين يراهم المفتاح: المجموعة كلها، أو موظفو شركته وحدها. حسابات المتقدمين لا تظهر أبدًا */
const members = (key: ApiKey) =>
  ({ role: { in: [...STAFF_ROLES] }, deprovisionedAt: null, ...(key.companyId ? { companyId: key.companyId } : {}) }) satisfies Prisma.UserWhereInput;

const baseUrl = () => `${appUrl()}/api/scim/v2`;

/** بريد أو معرّف سبق استخدامه: يحسمه قيد التفرد ولو تزامن طلبان */
const ifTaken = (error: unknown): never => {
  throw (error as { code?: string }).code === "P2002" ? taken() : error;
};

const log = (tx: Prisma.TransactionClient, key: ApiKey, userId: string, action: string, metadata: Record<string, string | boolean | null> = {}) =>
  tx.activityLog.create({ data: { actorId: null, action, entityType: "User", entityId: userId, metadata: { ...metadata, keyId: key.id } } });

async function find(key: ApiKey, id: string): Promise<Member> {
  const user = isRecordId(id) ? await db.user.findFirst({ where: { AND: [members(key), { id }] }, select: memberSelect }) : null;
  if (!user) throw notFound();
  return user;
}

/** موظف جديد بلا كلمة مرور وبلا أي صلاحية: يدخل بحساب الشركة، ويسند له مدير النظام دورًا */
async function create(key: ApiKey, { email, name, externalId, active = true }: Changes & { email: string }): Promise<Member> {
  return db
    .$transaction(async (tx) => {
      // من له حساب تجده جهة الهوية بالبحث ثم تعدّله، ولا تنشئه من جديد: قيد البريد يرفضه
      const user = await tx.user.create({
        data: { email, name: name ?? email.split("@")[0], externalId: externalId ?? null, isActive: active, companyId: key.companyId, role: "INTERVIEWER", provisionedAt: new Date() },
        select: memberSelect,
      });
      await log(tx, key, user.id, "user.provisioned", { active });
      return user;
    })
    .catch(ifTaken);
}

/** بريد حساب حُذف: يحرر البريد الأصلي لمن يأتي بعده، ولا يصل إليه شيء */
const removedEmail = (id: string) => `removed-${id}@deleted.invalid`;

/**
 * تعديل أو حذف. الحذف تعطيل نهائي يبقي السجل، فقرارات الموظف ومقابلاته لا تضيع.
 * ويُفصل عنه بريده وهويته، فمن عاد أو أخذ البريد يبدأ بحساب جديد لا يرث وصول السابق.
 */
async function change(key: ApiKey, id: string, { email, name, externalId, active }: Changes, removed = false): Promise<Member> {
  if (!isRecordId(id)) throw notFound();
  const now = new Date();
  const user = await db
    .$transaction(async (tx) => {
      // قفل بترتيب ثابت: حذفان متزامنان لا يتركان النظام بلا مدير
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "role" = 'ADMIN' OR "id" = ${id} ORDER BY "id" FOR UPDATE`;
      const before = await tx.user.findFirst({ where: { AND: [members(key), { id }] }, select: { ...memberSelect, role: true, provisionedAt: true, passwordHash: true } });
      if (!before) throw notFound();

      const stops = before.isActive && (removed || active === false);
      if (before.role === "ADMIN" && (stops || removed)) {
        const others = await tx.user.count({ where: { role: "ADMIN", isActive: true, id: { not: id } } });
        if (isEmergencyAccount(before, process.env) || !others) throw new ScimError(400, "The emergency account and the last active administrator cannot be disabled here", "mutability");
      }
      // تعطيل المغادر لا يتوقف على بريد لا يُقبل تغييره
      const renamed = email !== undefined && email !== before.email && !(before.role === "ADMIN" && active === false);
      // بريد مدير النظام يستعيد به كلمة مروره، فلا يغيّره مفتاح
      if (renamed && before.role === "ADMIN") throw new ScimError(400, "The email of a system administrator can only be changed inside the system", "mutability");

      const user = await tx.user.update({
        where: { id },
        data: {
          ...(renamed ? { email } : {}),
          ...(name === undefined ? {} : { name }),
          ...(externalId === undefined ? {} : { externalId }),
          ...(active === undefined ? {} : { isActive: active }),
          ...(before.provisionedAt ? {} : { provisionedAt: now }),
          // البريد الجديد يؤكده الدخول الموحد لا كلمة المرور القديمة، ولا يصلح رابط أُرسل إلى البريد السابق
          ...(renamed && before.passwordHash ? { passwordHash: null, passwordChangedAt: now } : {}),
          // إن فُعّل الحساب لاحقًا لا تعود جلسة فُتحت قبل إيقافه
          ...(stops ? { passwordChangedAt: now } : {}),
          ...(removed ? { email: removedEmail(id), isActive: false, externalId: null, passwordHash: null, deprovisionedAt: now } : {}),
        },
        select: memberSelect,
      });
      if (renamed || stops) await dropResetTokens(id, tx);
      if (removed) await tx.account.deleteMany({ where: { userId: id } });
      const fields = (["email", "name", "externalId"] as const).filter((f) => !removed && before[f] !== user[f]);
      if (fields.length) await log(tx, key, id, "user.updated", { fields: fields.join(","), ...(renamed ? { from: before.email, to: user.email } : {}) });
      if (!before.provisionedAt) await log(tx, key, id, "user.sync_started");
      if (removed) await log(tx, key, id, "user.deprovisioned", { email: before.email });
      else if (before.isActive !== user.isActive) await log(tx, key, id, user.isActive ? "user.activated" : "user.deactivated");
      return user;
    })
    .catch(ifTaken);
  // كما في التعطيل من صفحة المستخدمين: وظائفه المفتوحة تعود لمن يعتمد. وتُعاد مع كل طلب لاحق إن تعذرت
  if (!user.isActive) await releaseJobs({ id });
  return user;
}

/** تعديل من نص الطلب. إن رُفض وفيه تعطيل يُنفذ التعطيل وحده */
async function edit(key: ApiKey, id: string, request: Request, parse: (body: unknown) => Changes): Promise<Member> {
  const body = await readBody(request);
  try {
    return await change(key, id, parse(body));
  } catch (error) {
    const disable = error instanceof ScimError && (error.scimType === "invalidValue" || error.scimType === "uniqueness") ? onlyDisable(body) : null;
    if (!disable) throw error;
    return change(key, id, disable);
  }
}

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new ScimError(413, "The request body is too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new ScimError(400, "The body is not valid JSON", "invalidSyntax");
  }
}

type Answer = { status: number; body?: unknown; records: number; recordId?: string; location?: string };

async function answer(request: Request, key: ApiKey, path: string[]): Promise<Answer> {
  const [name, id] = path;
  const { method } = request;
  const base = baseUrl();
  if (name !== "Users") {
    const body = method === "GET" && path.length === 1 ? discovery(name, base) : null;
    if (!body) throw new ScimError(404, "No such endpoint. Only Users is supported");
    return { status: 200, body, records: 0 };
  }
  if (path.length > 2) throw new ScimError(404, "No such endpoint");
  const one = (user: Member, status = 200): Answer => {
    const body = userResource(user, base);
    return { status, body, records: 1, recordId: user.id, location: body.meta.location };
  };

  if (id === undefined) {
    if (method === "POST") return one(await create(key, parseUser(await readBody(request))), 201);
    if (method !== "GET") throw new ScimError(405, "Method not allowed");
    const params = new URL(request.url).searchParams;
    const filter = parseFilter(params.get("filter"));
    const { start, count } = parsePage(params);
    const where = { AND: [members(key), filter ? { [filter.field]: filter.value } : {}] } satisfies Prisma.UserWhereInput;
    const [total, rows] = await Promise.all([
      db.user.count({ where }),
      count ? db.user.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: start - 1, take: count, select: memberSelect }) : [],
    ]);
    return { status: 200, body: listBody(rows.map((u) => userResource(u, base)), total, start), records: rows.length };
  }

  switch (method) {
    case "GET":
      return one(await find(key, id));
    case "PUT":
      return one(await edit(key, id, request, parseUser));
    case "PATCH":
      return one(await edit(key, id, request, parsePatch));
    case "DELETE":
      await change(key, id, {}, true);
      return { status: 204, records: 1, recordId: id };
    default:
      throw new ScimError(405, "Method not allowed");
  }
}

/** طلب واحد من جهة الهوية: المفتاح، ثم الحد، ثم الصلاحية، ثم التنفيذ، ثم السجل */
export async function serveScim(request: Request, path: string[]): Promise<Response> {
  const headers = { "Content-Type": "application/scim+json", "Cache-Control": "no-store" };
  const refuse = (error: ScimError, extra: Record<string, string> = {}) => new Response(JSON.stringify(errorBody(error)), { status: error.status, headers: { ...headers, ...extra } });
  const now = new Date();
  const key = await findKey(request, now);
  if (!key) return refuse(new ScimError(401, "The key is missing, unknown, expired or revoked"), { "WWW-Authenticate": "Bearer" });
  if (!allowHit(`scim:${key.id}`, PER_MINUTE, 60_000)) {
    if (allowHit(`scim-limited:${key.id}`, 1, 60_000)) await recordAccess(request, key, { resource: "scim", status: 429, records: 0 }, now);
    return refuse(new ScimError(429, `Limit is ${PER_MINUTE} requests per minute`), { "Retry-After": "60" });
  }

  let result: Answer;
  try {
    if (!key.scopes.includes("staff.sync")) throw new ScimError(403, "This key does not have the staff sync permission");
    if (!ssoConfig) throw new ScimError(403, "Staff sync needs single sign-on to be configured");
    result = await answer(request, key, path);
  } catch (error) {
    if (!(error instanceof ScimError)) console.error("[scim]", error);
    const known = error instanceof ScimError ? error : new ScimError(500, "Something went wrong. Try again later");
    result = { status: known.status, body: errorBody(known), records: 0, recordId: path[1] };
  }
  const resource = path[0] === "Users" ? "scim/Users" : "scim";
  await recordAccess(request, key, { resource, recordId: result.recordId, status: result.status, records: result.records }, now);
  return new Response(result.body === undefined ? null : JSON.stringify(result.body), { status: result.status, headers: result.location ? { ...headers, Location: result.location } : headers });
}
