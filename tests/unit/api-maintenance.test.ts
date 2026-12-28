import { beforeEach, describe, expect, it, vi } from "vitest";

const now = new Date("2027-01-10T00:00:00Z");
const key = { id: "k1", name: "HR", expiresAt: new Date("2027-01-20T00:00:00Z") };
const db = {
  apiAccess: { deleteMany: vi.fn() },
  deletedApplication: { deleteMany: vi.fn() },
  webhookDelivery: { deleteMany: vi.fn() },
  webhookEndpoint: { updateMany: vi.fn() },
  apiKey: { findMany: vi.fn(), updateMany: vi.fn() },
  user: { findMany: vi.fn().mockResolvedValue([{ id: "a1", locale: "ar" }, { id: "a2", locale: "en" }]) },
};
const enqueueEmails = vi.fn();
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/queue", () => ({ enqueueEmails }));
vi.mock("@/lib/notify", () => ({ appUrl: () => "https://jobs.example.com" }));
vi.mock("@/lib/webhooks", () => ({ WEBHOOK_LOG_DAYS: 30, reportStopped: vi.fn() }));
vi.mock("@/lib/api", () => ({ ACCESS_LOG_DAYS: 180, DELETION_DAYS: 90 }));
const { maintainApi } = await import("@/lib/api-maintenance");

describe("maintainApi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.apiKey.findMany.mockResolvedValue([key]);
    db.apiKey.updateMany.mockResolvedValue({ count: 1 });
    enqueueEmails.mockResolvedValue(true);
  });
  it("removes old logs and deletion notices", async () => {
    await maintainApi(now);
    expect(db.apiAccess.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: new Date("2026-07-14T00:00:00Z") } } });
    expect(db.deletedApplication.deleteMany).toHaveBeenCalledWith({ where: { deletedAt: { lt: new Date("2026-10-12T00:00:00Z") } } });
    expect(db.webhookDelivery.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: new Date("2026-12-11T00:00:00Z") } } });
    expect(db.webhookEndpoint.updateMany).toHaveBeenCalledWith({ where: { oldSecretUntil: { lt: now } }, data: { oldSecret: null, oldSecretUntil: null } });
  });
  it("warns every administrator once, in their language", async () => {
    await maintainApi(now);
    expect(enqueueEmails).toHaveBeenCalledTimes(1);
    expect(enqueueEmails.mock.calls[0][0].map((j: { vars: { link: string } }) => j.vars.link)).toEqual(["https://jobs.example.com/ar/dashboard/integrations", "https://jobs.example.com/en/dashboard/integrations"]);
    db.apiKey.updateMany.mockResolvedValue({ count: 0 });
    await maintainApi(now);
    expect(enqueueEmails).toHaveBeenCalledTimes(1);
  });
  it("tries again the next day when the message could not be queued", async () => {
    enqueueEmails.mockResolvedValue(false);
    await maintainApi(now);
    expect(db.apiKey.updateMany).toHaveBeenLastCalledWith({ where: { id: "k1" }, data: { warnedAt: null } });
  });
});
