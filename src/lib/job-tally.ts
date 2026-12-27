/** أعداد الوظيفة لتقرير إغلاقها. كلها تقبل الجمع، فتُضم أعداد الطلبات المحذوفة إلى الموجودة دون الاحتفاظ بأي صف */
export type Span = { n: number; ms: number };
export type Tally = {
  applications: number;
  hired: number;
  rejected: number;
  withdrawn: number;
  active: number;
  interviewed: number;
  offered: number;
  declined: number;
  /** من التقديم إلى قبول العرض */
  toHire: Span;
  /** من غادر كل مرحلة ومدة بقائه فيها، بمعرّف المرحلة. من عاد إليها يُحسب مرة بمجموع مدده */
  stages: Record<string, Span>;
  sources: Record<string, { applications: number; hired: number }>;
  reasons: Record<string, number>;
  firstAppliedAt: string | null;
  lastHiredAt: string | null;
};

// بلا prototype: المصدر نص يأتي من الرابط، فلا يصل اسم مثل __proto__ إلى كائنات الخادم
const rows = <T>(): Record<string, T> => Object.create(null);

export const emptyTally = (): Tally => ({
  applications: 0, hired: 0, rejected: 0, withdrawn: 0, active: 0, interviewed: 0, offered: 0, declined: 0,
  toHire: { n: 0, ms: 0 }, stages: rows(), sources: rows(), reasons: rows(), firstAppliedAt: null, lastHiredAt: null,
});

export type TallyEvent = { action: string; createdAt: Date; metadata: unknown };
export type TallyApplication = {
  status: string;
  source: string | null;
  rejectionReason: string | null;
  submittedAt: Date;
  offer: { status: string; sentAt: Date | null; respondedAt: Date | null } | null;
  interviewed: boolean;
  events: TallyEvent[];
};
type Stages = { first: string | null; offer: string | null };

export const TALLY_ACTIONS = ["application.stage_changed", "application.hired", "application.rejected", "application.withdrawn", "application.reopened", "offer.sent", "offer.accepted"];

/** مدة بقاء الطلب في كل مرحلة غادرها، من سجل نشاطه. وما لا يُعرف وقت بدايته لا يُحسب */
export function stageSpans(submittedAt: Date, events: TallyEvent[], stages: Stages): [string, number][] {
  const spans: [string, number][] = [];
  let stage = stages.first;
  let since: Date | null = submittedAt;
  const leave = (at: Date) => {
    if (stage && since) spans.push([stage, Math.max(0, at.getTime() - since.getTime())]);
    since = null;
  };
  for (const e of [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    if (e.action === "application.reopened") {
      since = e.createdAt;
      continue;
    }
    const { from, to } = (e.metadata ?? {}) as { from?: string | null; to?: string | null };
    // نُقل قبل هذا الحدث دون تسجيل، فلا يُعرف متى غادر المرحلة المسجلة
    if (from !== undefined && from !== stage) since = null;
    if (e.action === "offer.sent") {
      if (!stages.offer || stage === stages.offer) continue;
      leave(e.createdAt);
      stage = stages.offer;
      since = e.createdAt;
      continue;
    }
    leave(e.createdAt);
    if (to) stage = to;
    if (e.action === "application.stage_changed") since = e.createdAt;
  }
  return spans;
}

const add = (a: Span | undefined, b: Span): Span => ({ n: (a?.n ?? 0) + b.n, ms: (a?.ms ?? 0) + b.ms });

export function tallyOf(app: TallyApplication, stages: Stages): Tally {
  const hired = app.status === "HIRED";
  const hiredAt = hired ? (app.offer?.respondedAt ?? app.events.find((e) => e.action === "offer.accepted" || e.action === "application.hired")?.createdAt ?? null) : null;
  const one = (yes: boolean) => (yes ? 1 : 0);
  const tally: Tally = {
    ...emptyTally(),
    applications: 1,
    hired: one(hired),
    rejected: one(app.status === "REJECTED"),
    withdrawn: one(app.status === "WITHDRAWN"),
    active: one(app.status === "ACTIVE"),
    interviewed: one(app.interviewed),
    offered: one(!!app.offer?.sentAt || hired),
    declined: one(app.offer?.status === "DECLINED"),
    sources: { [app.source ?? "careers"]: { applications: 1, hired: one(hired) } },
    reasons: app.status === "REJECTED" ? { [app.rejectionReason ?? "other"]: 1 } : {},
    firstAppliedAt: app.submittedAt.toISOString(),
    lastHiredAt: hiredAt?.toISOString() ?? null,
  };
  if (hiredAt) tally.toHire = { n: 1, ms: Math.max(0, hiredAt.getTime() - app.submittedAt.getTime()) };
  for (const [id, ms] of stageSpans(app.submittedAt, app.events, stages)) tally.stages[id] = { n: 1, ms: (tally.stages[id]?.ms ?? 0) + ms };
  return tally;
}

const COUNTS = ["applications", "hired", "rejected", "withdrawn", "active", "interviewed", "offered", "declined"] as const;

export function mergeTallies(list: Tally[]): Tally {
  const sum = emptyTally();
  for (const t of list) {
    for (const k of COUNTS) sum[k] += t[k];
    sum.toHire = add(sum.toHire, t.toHire);
    for (const [id, span] of Object.entries(t.stages)) sum.stages[id] = add(sum.stages[id], span);
    for (const [name, s] of Object.entries(t.sources)) {
      const row = (sum.sources[name] ??= { applications: 0, hired: 0 });
      row.applications += s.applications;
      row.hired += s.hired;
    }
    for (const [reason, n] of Object.entries(t.reasons)) sum.reasons[reason] = (sum.reasons[reason] ?? 0) + n;
    if (t.firstAppliedAt && (!sum.firstAppliedAt || t.firstAppliedAt < sum.firstAppliedAt)) sum.firstAppliedAt = t.firstAppliedAt;
    if (t.lastHiredAt && (!sum.lastHiredAt || t.lastHiredAt > sum.lastHiredAt)) sum.lastHiredAt = t.lastHiredAt;
  }
  return sum;
}

/** أعداد محفوظة، أو لا شيء لصف جديد */
export const stored = (tally: unknown): Tally[] => (tally && typeof tally === "object" && Object.hasOwn(tally, "applications") ? [tally as Tally] : []);

const DAY = 86_400_000;
export const averageDays = (span: Span | undefined) => (span?.n ? Math.round((span.ms / span.n / DAY) * 10) / 10 : null);
export const daysBetween = (from: Date, to: Date) => Math.max(0, Math.round(((to.getTime() - from.getTime()) / DAY) * 10) / 10);

/** أبطأ مرحلة، ولا معنى لها بأقل من مرحلتين مقيستين */
export function slowestStage(stages: { id: string; days: number | null }[]): string | null {
  const measured = stages.filter((s) => s.days !== null);
  if (measured.length < 2) return null;
  const top = measured.reduce((a, b) => (b.days! > a.days! ? b : a));
  return top.days! > 0 ? top.id : null;
}
