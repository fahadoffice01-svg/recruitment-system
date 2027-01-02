import { beforeEach, describe, expect, it, vi } from "vitest";
import { isOutage, isPermanent, mailReason } from "@/lib/mail-errors";
import { systemChecks } from "@/lib/system-rules";

const now = new Date("2027-01-10T12:00:00Z");
const ago = (minutes: number, detail: string | null = null) => ({ at: new Date(now.getTime() - minutes * 60_000), detail });

describe("mail errors", () => {
  it("tells a stopped server from a refused address", () => {
    expect(mailReason({ code: "ESOCKET" })).toBe("connection");
    expect(mailReason({ code: "EAUTH", responseCode: 535 })).toBe("auth");
    expect(mailReason({ code: "EENVELOPE", command: "RCPT TO", responseCode: 550 })).toBe("recipient");
    expect(mailReason({ code: "EMESSAGE", responseCode: 554 })).toBe("rejected");
    expect(mailReason(null)).toBe("other");
    expect(isOutage({ code: "EAUTH" })).toBe(true);
    expect(isOutage({ code: "EPROTOCOL", responseCode: 421 })).toBe(true);
    expect(isOutage({ code: "EENVELOPE", command: "MAIL FROM", responseCode: 530 })).toBe(true);
    expect(isOutage({ code: "EENVELOPE", command: "RCPT TO", responseCode: 550 })).toBe(false);
  });
  it("gives up at once only on a final refusal of the address", () => {
    expect(isPermanent({ code: "EENVELOPE", command: "RCPT TO", responseCode: 550 })).toBe(true);
    expect(isPermanent({ code: "EENVELOPE", command: "RCPT TO", responseCode: 451 })).toBe(false);
    expect(isPermanent({ code: "EAUTH", responseCode: 535 })).toBe(false);
  });
});

describe("system checks", () => {
  it("knows nothing before the first record", () => {
    expect(Object.values(systemChecks({}, now)).map((c) => c.state)).toEqual(["unknown", "unknown", "unknown", "unknown"]);
  });
  it("flags tasks that stopped, a late backup and a silent maintenance", () => {
    const fine = systemChecks({ worker: ago(2), backup: ago(60 * 25), maintenance_ok: ago(60 * 25) }, now);
    expect([fine.worker.state, fine.backup.state, fine.maintenance.state]).toEqual(["ok", "ok", "ok"]);
    const late = systemChecks({ worker: ago(6), backup: ago(60 * 27), maintenance_ok: ago(60 * 27) }, now);
    expect([late.worker.state, late.backup.state, late.maintenance.state]).toEqual(["bad", "bad", "bad"]);
  });
  it("follows the latest mail result", () => {
    expect(systemChecks({ mail_ok: ago(10), mail_error: ago(5, "auth") }, now).mail).toMatchObject({ state: "bad", reason: "auth" });
    expect(systemChecks({ mail_ok: ago(5), mail_error: ago(10, "auth") }, now).mail).toEqual({ state: "ok", at: ago(5).at });
  });
});

const db = {
  user: { findUnique: vi.fn() },
  company: { findMany: vi.fn().mockResolvedValue([]) },
  emailTemplate: { findUnique: vi.fn().mockResolvedValue(null) },
  interview: { findUnique: vi.fn() },
  interviewInvite: { count: vi.fn() },
  offer: { findUnique: vi.fn() },
  emailFailure: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
  $executeRaw: vi.fn(),
  $transaction: vi.fn(),
  systemMark: { upsert: vi.fn().mockResolvedValue({}) },
};
const sendMail = vi.fn();
const enqueueEmails = vi.fn();
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/queue", () => ({ enqueueEmails, getBoss: vi.fn() }));
vi.mock("@/lib/mailer", () => ({ getTransporter: () => ({ sendMail }), mailFrom: () => "a@example.com" }));
for (const m of ["job-report", "interviews", "interview-ics", "logo", "api-maintenance", "automation", "webhooks", "data-requests", "storage", "talent-pool", "requirements", "password-reset"]) vi.doMock(`@/lib/${m}`, () => ({ liveConsent: () => ({}), pooledWhere: () => ({}), loadLogo: vi.fn() }));
vi.mock("@/lib/notify", () => ({ appUrl: () => "https://jobs.example.com", interviewPlace: (i: { location: string }) => i.location, notifyInterview: vi.fn() }));
const { deliverEmail, isOutdated } = await import("@/lib/worker");
const { resendUndelivered } = await import("@/lib/system");

const job = { event: "application.received" as const, userId: "u1", vars: { name: "N", job: "J", link: "https://x" } };
const attempt = (retryCount: number, data: object = job) => deliverEmail({ data: data as typeof job, retryCount, retryLimit: 12, createdOn: now });

describe("delivering an email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.user.findUnique.mockResolvedValue({ email: "u@example.com", name: "N", locale: "ar", isActive: true });
    sendMail.mockResolvedValue({});
  });
  it("retries while the server is down, then keeps the message for the administrator", async () => {
    sendMail.mockRejectedValue(Object.assign(new Error("down"), { code: "ECONNREFUSED" }));
    await expect(attempt(0)).rejects.toThrow("down");
    expect(db.emailFailure.create).not.toHaveBeenCalled();
    await attempt(12);
    expect(db.emailFailure.create).toHaveBeenCalledWith({ data: { userId: "u1", event: "application.received", data: job, reason: "connection", queuedAt: now } });
  });
  it("does not retry a refused address", async () => {
    sendMail.mockRejectedValue(Object.assign(new Error("no such user"), { code: "EENVELOPE", command: "RCPT TO", responseCode: 550 }));
    await attempt(0);
    expect(db.emailFailure.create).toHaveBeenCalledOnce();
  });
  it("never keeps a password link", async () => {
    sendMail.mockRejectedValue(Object.assign(new Error("down"), { code: "ECONNREFUSED" }));
    await attempt(12, { event: "application.received", userId: "u1", vars: job.vars });
    db.emailFailure.create.mockClear();
    const { recordUndelivered } = await import("@/lib/system");
    await recordUndelivered({ event: "auth.password_reset", userId: "u1", vars: {} }, now, null);
    expect(db.emailFailure.create).not.toHaveBeenCalled();
  });
  it("drops a late message whose subject is over, and sends a first attempt as is", async () => {
    db.offer.findUnique.mockResolvedValue({ status: "SENT", expiresAt: null, application: { status: "REJECTED" } });
    await attempt(1, { ...job, offerFor: "a1" });
    expect(sendMail).not.toHaveBeenCalled();
    await attempt(0, { ...job, offerFor: "a1" });
    expect(sendMail).toHaveBeenCalledOnce();
  });
});

describe("outdated messages", () => {
  const at = new Date("2027-01-12T09:00:00Z");
  const mail = (event: string, more: object = {}) => isOutdated({ event, userId: "u", vars: { place: "HQ" }, interviewId: "i", startsAt: at.toISOString(), ...more } as never, now, now);
  const interview = (more: object = {}) => db.interview.findUnique.mockResolvedValue({ scheduledAt: at, status: "SCHEDULED", location: "HQ", meetingUrl: null, interviewers: [{ userId: "u" }], application: { status: "ACTIVE", profile: { userId: "c" } }, ...more });
  it("follows the interview", async () => {
    interview();
    expect([await mail("interview.scheduled"), await mail("interview.cancelled")]).toEqual([false, true]);
    expect(await mail("interview.scheduled", { startsAt: "2027-01-11T09:00:00.000Z" })).toBe(true);
    for (const change of [{ location: "Branch" }, { interviewers: [] }, { application: { status: "WITHDRAWN", profile: { userId: "c" } } }, { scheduledAt: new Date("2027-01-10T09:00:00Z") }]) {
      interview(change);
      expect(await mail("interview.scheduled")).toBe(true);
    }
    interview({ status: "CANCELLED" });
    expect([await mail("interview.scheduled"), await mail("interview.cancelled")]).toEqual([true, false]);
  });
  it("drops an offer mail once its deadline was extended", async () => {
    db.offer.findUnique.mockResolvedValue({ status: "SENT", expiresAt: at, application: { status: "ACTIVE" } });
    const offer = (offerUntil: string) => isOutdated({ event: "offer.sent", userId: "u", vars: {}, offerFor: "a", offerUntil }, now, now);
    expect([await offer(at.toISOString()), await offer("2027-01-11T09:00:00.000Z")]).toEqual([false, true]);
  });
  it("stops a password link after an hour", async () => {
    const reset = (minutes: number) => isOutdated({ event: "auth.password_reset", userId: "u", vars: {} }, ago(minutes).at, now);
    expect([await reset(30), await reset(61)]).toEqual([false, true]);
  });
});

describe("resending", () => {
  const row = { id: "f1", userId: "u1", event: job.event, data: job, reason: "connection", queuedAt: now, failedAt: now };
  beforeEach(() => {
    vi.clearAllMocks();
    db.emailFailure.findMany.mockResolvedValue([row]);
  });
  it("removes the messages only if the queue took them", async () => {
    db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
    enqueueEmails.mockResolvedValueOnce(true);
    expect(await resendUndelivered({})).toBe(1);
    expect(enqueueEmails).toHaveBeenCalledWith([{ ...job, resentFrom: now.toISOString() }]);
    enqueueEmails.mockResolvedValueOnce(false);
    expect(await resendUndelivered({})).toBeNull();
  });
  it("keeps them when email is turned off", async () => {
    vi.stubEnv("EMAIL_DISABLED", "true");
    expect(await resendUndelivered({})).toBeNull();
    expect(db.emailFailure.deleteMany).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
