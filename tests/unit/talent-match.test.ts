import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/talent-pool", () => ({}));
const { titlePattern } = await import("@/lib/talent-match");

const mentions = (title: string, text: string) => new RegExp(titlePattern(title), "i").test(text);

describe("job title in a resume", () => {
  it("matches whole words only, whatever the case or line breaks", () => {
    expect(mentions("IT", "worked with a university")).toBe(false);
    expect(mentions("IT", "Head of it, Riyadh")).toBe(true);
    expect(mentions("Software Engineer", "Senior software\n engineer at a bank")).toBe(true);
    expect(mentions("Software Engineer", "software engineering student")).toBe(false);
  });
  it("accepts the Arabic article and joined particles", () => {
    expect(mentions("محاسب", "عملت كمحاسب في شركة")).toBe(true);
    expect(mentions("محاسب", "منصب المحاسب")).toBe(true);
    expect(mentions("محاسب", "قسم محاسبة التكاليف")).toBe(false);
  });
  it("treats symbols in a title as text", () => {
    expect(mentions("C++ Developer", "C++ developer since 2019")).toBe(true);
    expect(mentions("C++ Developer", "C developer")).toBe(false);
    expect(mentions("UI\\UX (Lead)", "ui\\ux (lead)")).toBe(true);
    expect(mentions("Sales 50%", "sales 500")).toBe(false);
  });
});
