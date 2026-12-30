import "server-only";
import { db } from "@/lib/db";
import { parseConditions } from "@/lib/custom-rules";
import { RULE_KEYS, ruleConfig, type RuleConfig, type RuleKey } from "@/lib/automation-rules";
import { holidayOn } from "@/lib/holidays";
import { businessDaysBetween, slaCutoff } from "@/lib/sla";
import type { Prisma } from "@/generated/prisma/client";

/**
 * إعدادات الشركة فوق إعدادات المجموعة. القيمة وحدة كاملة: إما خاصة بالشركة أو موروثة كلها،
 * فتعديل لاحق في المجموعة يصل إلى كل شركة لم تتجاوزه. companyId الفارغ يعني المجموعة.
 */
type Tx = Prisma.TransactionClient;

export type ScopedRule = { companyId: string | null; config: RuleConfig };

/** إعدادات كل قاعدة: المجموعة أولًا، ثم الشركات التي لها إعداد يخصها */
export async function loadRules(): Promise<Record<RuleKey, ScopedRule[]>> {
  const [group, own] = await Promise.all([db.automationRule.findMany(), db.companyAutomationRule.findMany()]);
  return Object.fromEntries(
    RULE_KEYS.map((key) => [
      key,
      [
        { companyId: null, config: ruleConfig(key, group.find((r) => r.key === key)) },
        ...own.filter((r) => r.key === key).map((r) => ({ companyId: r.companyId, config: ruleConfig(key, r) })),
      ],
    ]),
  ) as Record<RuleKey, ScopedRule[]>;
}

/** الوظائف التي يسري عليها إعداد من loadRules: إعداد المجموعة لا يشمل من له إعداد يخصه */
export const jobsUnder = (rule: ScopedRule, all: ScopedRule[]): Prisma.JobWhereInput =>
  rule.companyId ? { companyId: rule.companyId } : { companyId: { notIn: all.flatMap((r) => r.companyId ?? []) } };

/** إعداد قاعدة لوظائف شركة. own يعني أنه يخص الشركة وليس موروثًا */
export async function ruleFor(key: RuleKey, companyId: string | null, tx: Tx = db): Promise<RuleConfig & { own: boolean }> {
  const own = companyId ? await tx.companyAutomationRule.findUnique({ where: { companyId_key: { companyId, key } } }) : null;
  return { ...ruleConfig(key, own ?? (await tx.automationRule.findUnique({ where: { key } }))), own: !!own };
}

export type Hours = { weekday: number; startMinute: number; endMinute: number };

/** أوقات عمل كل شركة، ومن لم تحدد أوقاتها تأخذ أوقات المجموعة */
export async function loadHours(companyIds: (string | null)[], tx: Tx = db): Promise<(companyId: string | null) => { hours: Hours[]; own: boolean }> {
  const ids = companyIds.filter((id) => id !== null);
  const rows = await tx.availabilityWindow.findMany({ where: { userId: null, OR: [{ companyId: null }, { companyId: { in: ids } }] } });
  return (companyId) => {
    const own = companyId ? rows.filter((r) => r.companyId === companyId) : [];
    return { hours: own.length ? own : rows.filter((r) => !r.companyId), own: own.length > 0 };
  };
}

export type Holidays = Awaited<ReturnType<typeof loadHolidays>>;

/** الإجازات الرسمية لكل الشركات. قائمة قصيرة، فتُقرأ كلها */
export async function loadHolidays(tx: Tx = db) {
  const rows = await tx.holiday.findMany({ orderBy: { startsOn: "asc" } });
  const own = [...new Set(rows.flatMap((h) => h.companyId ?? []))];
  // لوحة المراحل تسأل عن الأيام نفسها لكل بطاقة
  const known = new Map<string, boolean>();
  const closed = (companyId: string | null) => (day: string) => {
    const key = `${companyId}:${day}`;
    if (!known.has(key)) known.set(key, !!holidayOn(rows, [companyId], day));
    return known.get(key)!;
  };
  return {
    rows,
    /** إجازة تشمل هذا اليوم لإحدى هذه الشركات */
    on: (companyIds: (string | null)[], day: string) => holidayOn(rows, companyIds, day),
    closed,
    /** شرط زمني يختلف باختلاف الإجازات: مرة لمن يتبع المجموعة وحدها، ومرة لكل شركة لها إجازات تخصها */
    perCompany: (where: (closed: (day: string) => boolean) => Prisma.ApplicationWhereInput): Prisma.ApplicationWhereInput => {
      if (!own.length) return where(closed(null));
      return { OR: [{ AND: [{ job: { companyId: { notIn: own } } }, where(closed(null))] }, ...own.map((id) => ({ AND: [{ job: { companyId: id } }, where(closed(id))] }))] };
    },
  };
}

export type Sla = Awaited<ReturnType<typeof loadSla>>;

/** المرشحون المتأخرون في مراحلهم الآن، بأيام عمل شركة كل وظيفة */
export async function loadSla(now: Date) {
  const { perCompany, closed } = await loadHolidays();
  return {
    stuck: perCompany((c) => ({ stageEnteredAt: { lt: slaCutoff(now, c) } })),
    onTime: perCompany((c) => ({ stageEnteredAt: { gte: slaCutoff(now, c) } })),
    /** أيام العمل منذ دخل مرحلته إن تأخر، وإلا null */
    stuckDays: (stageEnteredAt: Date, companyId: string) => {
      const c = closed(companyId);
      return stageEnteredAt < slaCutoff(now, c) ? businessDaysBetween(stageEnteredAt, now, c) : null;
    },
  };
}

/** القواعد الإضافية التي قد تنطبق على الشركة. قاعدة المجموعة لقسم في شركة أخرى لا تعنيها، ولا يظهر اسمها لها */
export async function rulesReaching<T extends { companyId: string | null; conditions: unknown }>(companyId: string | null, rules: T[]): Promise<T[]> {
  if (!companyId) return rules;
  const departments = new Set((await db.department.findMany({ where: { companyId }, select: { id: true } })).map((d) => d.id));
  return rules.filter((r) => {
    const departmentId = parseConditions(r.conditions)?.departmentId;
    return r.companyId ? r.companyId === companyId : !departmentId || departments.has(departmentId);
  });
}
