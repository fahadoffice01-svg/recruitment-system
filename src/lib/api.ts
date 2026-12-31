import "server-only";
import { cityName, jobCities } from "@/lib/cities";
import { db } from "@/lib/db";
import type { ApiKey, Prisma } from "@/generated/prisma/client";
import { bearerKey, encodeCursor, endOfList, hashApiKey, isRecordId, parseListQuery, type ListQuery } from "@/lib/api-keys";
import type { ApiScope } from "@/lib/api-scopes";
import { appUrl } from "@/lib/notify";
import { allowHit } from "@/lib/rate-limit";
import { applicationScope, jobScope } from "@/lib/scope";

const DAY = 24 * 3600 * 1000;
const PER_MINUTE = 120;
/** معاملة لم تُحفظ بعد قد تحمل وقتًا أقدم من آخر سجل قرأه المستدعي. نؤخر القوائم قليلًا فلا يفوته شيء */
const SETTLE_MS = 30_000;
/** مدة بقاء إشعارات الحذف: من لم يزامن خلالها يعيد المزامنة كاملة */
export const DELETION_DAYS = 90;
export const ACCESS_LOG_DAYS = 180;

type Row = { id: string; at: Date; body: Record<string, unknown> };
type Range = { after: ListQuery["after"]; until: Date; take: number };
type Resource = {
  scopes: readonly ApiScope[];
  list: (key: ApiKey, range: Range) => Promise<Row[]>;
  one?: (key: ApiKey, id: string) => Promise<Row | null>;
};

const fail = (status: number, code: string, message: string, headers: HeadersInit = {}) =>
  Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store", ...headers } });

const changed = ({ after, until }: Range) => ({
  updatedAt: { lte: until },
  ...(after ? { OR: [{ updatedAt: { gt: after.at } }, { updatedAt: after.at, id: { gt: after.id } }] } : {}),
});
const byChange = [{ updatedAt: "asc" as const }, { id: "asc" as const }];
const text = (ar: string | null, en: string | null) => (ar === null && en === null ? null : { ar, en });

const jobSelect = {
  id: true, slug: true, titleAr: true, titleEn: true, descriptionAr: true, descriptionEn: true, requirementsAr: true, requirementsEn: true, location: true, otherLocations: true,
  employmentType: true, workplaceType: true, minExperience: true, salaryMin: true, salaryMax: true, salaryCurrency: true, showSalary: true, openings: true,
  status: true, publishedAt: true, closesAt: true, createdAt: true, updatedAt: true,
  company: { select: { id: true, nameAr: true, nameEn: true } },
  department: { select: { id: true, nameAr: true, nameEn: true } },
} satisfies Prisma.JobSelect;

function jobRow(job: Prisma.JobGetPayload<{ select: typeof jobSelect }>): Row {
  const unit = (u: { id: string; nameAr: string; nameEn: string }) => ({ id: u.id, name: text(u.nameAr, u.nameEn) });
  return {
    id: job.id,
    at: job.updatedAt,
    body: {
      id: job.id,
      status: job.status,
      title: text(job.titleAr, job.titleEn),
      description: text(job.descriptionAr, job.descriptionEn),
      requirements: text(job.requirementsAr, job.requirementsEn),
      company: unit(job.company),
      department: job.department && unit(job.department),
      location: job.location,
      location_name: text(cityName(job.location, "ar"), cityName(job.location, "en")),
      locations: jobCities(job).map((city) => ({ location: city, location_name: text(cityName(city, "ar"), cityName(city, "en")) })),
      employment_type: job.employmentType,
      workplace_type: job.workplaceType,
      min_experience: job.minExperience,
      // النطاق الذي قررت الشركة إعلانه فقط
      salary: job.showSalary ? { min: job.salaryMin, max: job.salaryMax, currency: job.salaryCurrency } : null,
      openings: job.openings,
      url: job.status === "PUBLISHED" ? `${appUrl()}/ar/careers/${job.slug}` : null,
      published_at: job.publishedAt,
      closes_at: job.closesAt,
      created_at: job.createdAt,
      updated_at: job.updatedAt,
    },
  };
}

/** بلا اسم ولا وسيلة تواصل ولا نقاط ولا سبب رفض */
const applicationSelect = {
  id: true, jobId: true, status: true, source: true, submittedAt: true, stageEnteredAt: true, closedAt: true, updatedAt: true,
  stage: { select: { nameAr: true, nameEn: true, kind: true } },
} satisfies Prisma.ApplicationSelect;

function applicationRow(app: Prisma.ApplicationGetPayload<{ select: typeof applicationSelect }>): Row {
  return {
    id: app.id,
    at: app.updatedAt,
    body: {
      id: app.id,
      job_id: app.jobId,
      status: app.status,
      stage: app.stage && { name: text(app.stage.nameAr, app.stage.nameEn), kind: app.stage.kind },
      source: app.source,
      submitted_at: app.submittedAt,
      stage_entered_at: app.stageEnteredAt,
      closed_at: app.closedAt,
      updated_at: app.updatedAt,
    },
  };
}

const hireSelect = {
  id: true, jobId: true, stageEnteredAt: true, updatedAt: true,
  profile: { select: { phone: true, city: true, user: { select: { name: true, email: true } } } },
  job: { select: { location: true } },
  offer: { select: { location: true, startDate: true, salary: true, currency: true } },
} satisfies Prisma.ApplicationSelect;

function hireRow(key: ApiKey, app: Prisma.ApplicationGetPayload<{ select: typeof hireSelect }>): Row {
  const { profile, offer } = app;
  const workCity = offer?.location ?? app.job.location;
  return {
    id: app.id,
    at: app.updatedAt,
    body: {
      id: app.id,
      application_id: app.id,
      job_id: app.jobId,
      name: profile.user.name,
      email: profile.user.email,
      phone: profile.phone,
      city: profile.city,
      city_name: text(cityName(profile.city, "ar"), cityName(profile.city, "en")),
      work_city: workCity,
      work_city_name: text(cityName(workCity, "ar"), cityName(workCity, "en")),
      start_date: offer?.startDate?.toISOString().slice(0, 10) ?? null,
      ...(key.scopes.includes("hires.salary") ? { salary: offer && { amount: offer.salary, currency: offer.currency } } : {}),
      hired_at: app.stageEnteredAt,
      updated_at: app.updatedAt,
    },
  };
}

const RESOURCES: Record<string, Resource> = {
  jobs: {
    scopes: ["jobs.read"],
    list: async (key, range) => (await db.job.findMany({ where: { AND: [jobScope(key), changed(range)] }, orderBy: byChange, take: range.take, select: jobSelect })).map(jobRow),
    one: async (key, id) => {
      const job = await db.job.findFirst({ where: { AND: [jobScope(key), { id }] }, select: jobSelect });
      return job && jobRow(job);
    },
  },
  applications: {
    scopes: ["applications.read"],
    list: async (key, range) =>
      (await db.application.findMany({ where: { AND: [applicationScope(key), changed(range)] }, orderBy: byChange, take: range.take, select: applicationSelect })).map(applicationRow),
    one: async (key, id) => {
      const app = await db.application.findFirst({ where: { AND: [applicationScope(key), { id }] }, select: applicationSelect });
      return app && applicationRow(app);
    },
  },
  hires: {
    scopes: ["hires.read"],
    list: async (key, range) =>
      (await db.application.findMany({ where: { AND: [applicationScope(key), { status: "HIRED" }, changed(range)] }, orderBy: byChange, take: range.take, select: hireSelect })).map((a) => hireRow(key, a)),
    one: async (key, id) => {
      const app = await db.application.findFirst({ where: { AND: [applicationScope(key), { id, status: "HIRED" }] }, select: hireSelect });
      return app && hireRow(key, app);
    },
  },
  // طلبات حُذفت نهائيًا، ليحذفها النظام الآخر أيضًا
  deletions: {
    scopes: ["applications.read", "hires.read"],
    list: async (key, { after, until, take }) => {
      const rows = await db.deletedApplication.findMany({
        where: {
          ...(key.companyId ? { companyId: key.companyId } : {}),
          deletedAt: { lte: until },
          ...(after ? { OR: [{ deletedAt: { gt: after.at } }, { deletedAt: after.at, id: { gt: after.id } }] } : {}),
        },
        orderBy: [{ deletedAt: "asc" }, { id: "asc" }],
        take,
      });
      return rows.map((r) => ({ id: r.id, at: r.deletedAt, body: { application_id: r.id, deleted_at: r.deletedAt } }));
    },
  },
};

/** صاحب المفتاح في الترويسة، أو null إن كان المفتاح مجهولًا أو منتهيًا أو موقوفًا */
export async function findKey(request: Request, now: Date): Promise<ApiKey | null> {
  const secret = bearerKey(request.headers.get("authorization"));
  const key = secret && (await db.apiKey.findUnique({ where: { hash: hashApiKey(secret) } }));
  return key && !key.revokedAt && key.expiresAt > now ? key : null;
}

/** أثر كل طلب بمفتاح صحيح. فشل التسجيل يُفشل الطلب: لا تخرج بيانات بلا أثر */
export async function recordAccess(request: Request, key: ApiKey, entry: { resource: string; recordId?: string; status: number; records: number }, now: Date) {
  await db.$transaction([
    db.apiAccess.create({
      data: {
        ...entry,
        keyId: key.id,
        recordId: entry.recordId && isRecordId(entry.recordId) ? entry.recordId : null,
        ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 64) || null,
      },
    }),
    db.apiKey.updateMany({ where: { id: key.id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - 60_000) } }] }, data: { lastUsedAt: now } }),
  ]);
}

/** طلب قراءة واحد: المفتاح، ثم الحد، ثم الصلاحية، ثم البيانات، ثم السجل قبل إرسال أي شيء */
export async function serveApi(request: Request, name: string, id?: string): Promise<Response> {
  const now = new Date();
  const key = await findKey(request, now);
  if (!key) {
    return fail(401, "invalid_key", "The API key is missing, unknown, expired or revoked", { "WWW-Authenticate": "Bearer" });
  }
  const limited = !allowHit(`api:${key.id}`, PER_MINUTE, 60_000);
  const { response, records } = limited
    ? { response: fail(429, "rate_limited", `Limit is ${PER_MINUTE} requests per minute`, { "Retry-After": "60" }), records: 0 }
    : await answer(request, key, name, id, now).catch((error) => {
        console.error("[api]", error);
        return { response: fail(500, "server_error", "Something went wrong. Try again later"), records: 0 };
      });
  // تجاوز الحد يُسجل مرة في الدقيقة، فلا يُغرق السجل
  if (limited && !allowHit(`api-limited:${key.id}`, 1, 60_000)) return response;
  await recordAccess(request, key, { resource: Object.hasOwn(RESOURCES, name) ? name : "unknown", recordId: id, status: response.status, records }, now);
  return response;
}

async function answer(request: Request, key: ApiKey, name: string, id: string | undefined, now: Date): Promise<{ response: Response; records: number }> {
  const refuse = (...args: Parameters<typeof fail>) => ({ response: fail(...args), records: 0 });
  const resource = Object.hasOwn(RESOURCES, name) ? RESOURCES[name] : null;
  if (!resource || (id !== undefined && !resource.one)) return refuse(404, "not_found", "No such endpoint");
  if (!resource.scopes.some((s) => key.scopes.includes(s))) return refuse(403, "missing_scope", `This key needs the scope: ${resource.scopes.join(" or ")}`);
  const headers = { "Cache-Control": "no-store" };

  if (id !== undefined) {
    const row = isRecordId(id) ? await resource.one!(key, id) : null;
    // سجل شركة أخرى كأنه غير موجود
    return row ? { response: Response.json({ data: row.body }, { headers }), records: 1 } : refuse(404, "not_found", "No such record");
  }

  const query = parseListQuery(new URL(request.url).searchParams);
  if ("error" in query) return refuse(400, "invalid_request", query.error);
  if (name === "deletions" && query.after && query.after.at.getTime() < now.getTime() - DELETION_DAYS * DAY) {
    return refuse(410, "cursor_expired", `Deletions are kept for ${DELETION_DAYS} days. Run a full sync, then start again without a cursor`);
  }
  const until = new Date(now.getTime() - SETTLE_MS);
  const rows = await resource.list(key, { after: query.after, until, take: query.limit + 1 });
  const page = rows.slice(0, query.limit);
  const more = rows.length > page.length;
  return {
    // المؤشر يبقى صالحًا بعد آخر صفحة، فيُحفظ للمزامنة التالية
    response: Response.json({ data: page.map((r) => r.body), has_more: more, next_cursor: encodeCursor(more ? page.at(-1)! : endOfList(query.after, until)) }, { headers }),
    records: page.length,
  };
}
