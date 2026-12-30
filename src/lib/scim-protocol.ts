import { emailSchema } from "@/lib/validation";

/**
 * بروتوكول SCIM 2.0 (RFC 7643 و7644) للموظفين فقط: دوال خالصة بلا قاعدة بيانات، فتُختبر وحدها.
 * جهات الهوية تختلف في الشكل، فتُقبل الصيغ الشائعة: Entra ID يرسل Replace وقيمًا نصية "False"، وOkta يرسل القيم في كائن بلا path.
 */
export const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
const LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";
const MAX_PAGE = 100;

export class ScimError extends Error {
  constructor(
    readonly status: number,
    detail: string,
    readonly scimType?: string,
  ) {
    super(detail);
  }
}
const invalid = (detail: string) => new ScimError(400, detail, "invalidValue");

export const errorBody = (error: ScimError) => ({ schemas: [ERROR_SCHEMA], status: String(error.status), ...(error.scimType ? { scimType: error.scimType } : {}), detail: error.message });

/** ما يُحفظ من بيانات الموظف. كل ما عداها يُتجاهل، ومنه الدور: لا تمنح جهة الهوية صلاحية */
export type Changes = { email?: string; name?: string; externalId?: string | null; active?: boolean };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** أسماء الحقول في SCIM لا تفرّق بين حالات الأحرف */
const field = (source: Json, name: string) => Object.entries(source).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];

function toBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string" && /^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
  throw invalid("active must be true or false");
}

function toEmail(value: unknown): string {
  const parsed = emailSchema.safeParse(typeof value === "string" ? value.trim() : value);
  if (!parsed.success) throw invalid("userName must be the person's work email address");
  return parsed.data;
}

function toName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (name.length < 2 || name.length > 100) throw invalid("The name must be 2 to 100 characters");
  return name;
}

function toExternalId(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 200) throw invalid("externalId must be a text of up to 200 characters");
  return value;
}

/** الاسم المعروض أولًا، ثم الاسم الكامل، ثم الأول مع الأخير */
function nameFrom(source: Json): string | undefined {
  const name = field(source, "name");
  const parts = isObject(name) ? [field(name, "givenName"), field(name, "familyName")].filter((p) => typeof p === "string" && p.trim()).join(" ") : "";
  const found = [field(source, "displayName"), isObject(name) ? field(name, "formatted") : null, parts].find((v) => typeof v === "string" && v.trim());
  return found === undefined ? undefined : toName(found);
}

function readFields(source: Json): Changes {
  const [userName, externalId, active, name] = [field(source, "userName"), field(source, "externalId"), field(source, "active"), nameFrom(source)];
  return {
    ...(userName === undefined ? {} : { email: toEmail(userName) }),
    ...(externalId === undefined ? {} : { externalId: externalId === null || externalId === "" ? null : toExternalId(externalId) }),
    ...(active === undefined || active === null ? {} : { active: toBoolean(active) }),
    ...(name === undefined ? {} : { name }),
  };
}

/** نص POST أو PUT. البريد إلزامي فيهما */
export function parseUser(body: unknown): Changes & { email: string } {
  if (!isObject(body)) throw new ScimError(400, "The body must be a JSON object", "invalidSyntax");
  const { email, ...rest } = readFields(body);
  if (!email) throw invalid("userName is required");
  return { ...rest, email };
}

/** عمليات PATCH بترتيبها. الحقل غير المعروف يُتجاهل، فلا يفشل التعديل كله لأن الشركة ربطت حقلًا إضافيًا */
export function parsePatch(body: unknown): Changes {
  const operations = isObject(body) ? field(body, "Operations") : undefined;
  if (!Array.isArray(operations) || operations.length > 100) throw new ScimError(400, "Operations must be a list", "invalidSyntax");
  let changes: Changes = {};
  for (const operation of operations) {
    if (!isObject(operation)) throw new ScimError(400, "Each operation must be an object", "invalidSyntax");
    const op = String(field(operation, "op")).toLowerCase();
    if (!["add", "replace", "remove"].includes(op)) throw new ScimError(400, "op must be add, replace or remove", "invalidSyntax");
    const value = field(operation, "value");
    const rawPath = field(operation, "path");
    const path = typeof rawPath === "string" ? rawPath.replace(new RegExp(`^${USER_SCHEMA}:`, "i"), "").toLowerCase() : null;
    if (op === "remove") {
      if (path === null) throw new ScimError(400, "remove needs a path", "noTarget");
      if (path === "externalid") changes = { ...changes, externalId: null };
      if (path === "username" || path === "active") throw new ScimError(400, `${rawPath} cannot be removed`, "mutability");
      continue;
    }
    if (path === null) {
      if (!isObject(value)) throw invalid("value must be an object when there is no path");
      // قد تأتي المفاتيح منقطة: {"name.formatted": "..."}
      const formatted = field(value, "name.formatted");
      changes = { ...changes, ...readFields(formatted === undefined ? value : { displayName: formatted, ...value }) };
    } else if (path === "name.formatted" || path === "displayname") {
      changes = { ...changes, ...readFields({ displayName: value }) };
    } else if (["username", "externalid", "active", "name"].includes(path)) {
      changes = { ...changes, ...readFields({ [path]: value }) };
    }
  }
  return changes;
}

/**
 * طلب تعطيل فيه حقل آخر لا يصلح: التعطيل وحده يبقى، فلا يبقى حساب مغادر نشطًا بسبب اسمه أو بريده.
 * null إن لم يكن الطلب تعطيلًا صريحًا.
 */
export function onlyDisable(body: unknown): Changes | null {
  if (!isObject(body)) return null;
  const operations = field(body, "Operations");
  const values = Array.isArray(operations)
    ? operations.filter(isObject).flatMap((o) => {
        const [path, value] = [field(o, "path"), field(o, "value")];
        if (typeof path === "string") return /(^|:)active$/i.test(path) ? [value] : [];
        return isObject(value) && field(value, "active") !== undefined ? [field(value, "active")] : [];
      })
    : [field(body, "active")];
  const last = values.at(-1);
  return last === false || (typeof last === "string" && last.toLowerCase() === "false") ? { active: false } : null;
}

export type UserFilter = { field: "email" | "externalId" | "id"; value: string };

/** المطابقة الوحيدة المدعومة: حقل يساوي قيمة. ما عداها خطأ صريح، لا قائمة كاملة يظنها المستدعي مصفّاة */
export function parseFilter(filter: string | null): UserFilter | null {
  if (filter === null || !filter.trim()) return null;
  const match = /^\s*(userName|externalId|id|emails\.value|emails\[type eq "work"\]\.value)\s+eq\s+(?:"((?:[^"\\]|\\.)*)"|([^\s"()]+))\s*$/i.exec(filter);
  if (!match) throw new ScimError(400, 'Only userName, externalId or id with eq is supported, such as userName eq "person@company.com"', "invalidFilter");
  const name = match[1].toLowerCase();
  const value = (match[2] ?? match[3]).replace(/\\(.)/g, "$1");
  return name === "externalid" ? { field: "externalId", value } : name === "id" ? { field: "id", value } : { field: "email", value: value.trim().toLowerCase() };
}

/** الترقيم في SCIM يبدأ من 1، والقيم الخارجة عن المدى تُقرّب إليه */
export function parsePage(params: URLSearchParams): { start: number; count: number } {
  const whole = (name: string, fallback: number) => {
    const value = params.get(name);
    if (value === null || value === "") return fallback;
    if (!/^-?\d{1,9}$/.test(value)) throw invalid(`${name} must be a whole number`);
    return Number(value);
  };
  return { start: Math.max(whole("startIndex", 1), 1), count: Math.min(Math.max(whole("count", MAX_PAGE), 0), MAX_PAGE) };
}

export type Member = { id: string; email: string; name: string | null; externalId: string | null; isActive: boolean; createdAt: Date; updatedAt: Date };

export function userResource(user: Member, base: string) {
  return {
    schemas: [USER_SCHEMA],
    id: user.id,
    ...(user.externalId ? { externalId: user.externalId } : {}),
    userName: user.email,
    ...(user.name ? { displayName: user.name, name: { formatted: user.name } } : {}),
    emails: [{ value: user.email, type: "work", primary: true }],
    active: user.isActive,
    meta: { resourceType: "User", created: user.createdAt.toISOString(), lastModified: user.updatedAt.toISOString(), location: `${base}/Users/${user.id}` },
  };
}

export const listBody = (resources: unknown[], total: number, start: number) => ({ schemas: [LIST_SCHEMA], totalResults: total, startIndex: start, itemsPerPage: resources.length, Resources: resources });

const attribute = (name: string, options: Json = {}) => ({ name, type: "string", multiValued: false, required: false, caseExact: false, mutability: "readWrite", returned: "default", uniqueness: "none", ...options });

/** وصف ما يدعمه الطرف، تقرؤه جهة الهوية عند الإعداد */
export function discovery(name: string, base: string): Json | null {
  if (name === "ServiceProviderConfig") {
    const no = { supported: false };
    return {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
      patch: { supported: true },
      bulk: { ...no, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: MAX_PAGE },
      changePassword: no,
      sort: no,
      etag: no,
      authenticationSchemes: [{ type: "oauthbearertoken", name: "Bearer token", description: "A key created by the system administrator", primary: true }],
      meta: { resourceType: "ServiceProviderConfig", location: `${base}/ServiceProviderConfig` },
    };
  }
  if (name === "ResourceTypes") {
    return listBody([{ schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "User", name: "User", endpoint: "/Users", schema: USER_SCHEMA, meta: { resourceType: "ResourceType", location: `${base}/ResourceTypes/User` } }], 1, 1);
  }
  if (name === "Schemas") {
    const user = {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:Schema"],
      id: USER_SCHEMA,
      name: "User",
      description: "Staff account",
      attributes: [
        attribute("userName", { required: true, uniqueness: "server" }),
        attribute("externalId", { caseExact: true }),
        attribute("displayName"),
        attribute("active", { type: "boolean" }),
        attribute("name", { type: "complex", subAttributes: [attribute("formatted")] }),
        attribute("emails", { type: "complex", multiValued: true, mutability: "readOnly", subAttributes: [attribute("value", { mutability: "readOnly" }), attribute("type", { mutability: "readOnly" }), attribute("primary", { type: "boolean", mutability: "readOnly" })] }),
      ],
      meta: { resourceType: "Schema", location: `${base}/Schemas/${USER_SCHEMA}` },
    };
    return listBody([user], 1, 1);
  }
  return null;
}
