import { describe, expect, it } from "vitest";
import { bearerKey, decodeCursor, encodeCursor, endOfList, hashApiKey, newApiKey, parseListQuery } from "@/lib/api-keys";
import { normalizeScopes } from "@/lib/api-scopes";

describe("scopes", () => {
  it("keeps known scopes only, and salary brings the hired person", () => {
    expect(normalizeScopes(["jobs.read", "everything"])).toEqual(["jobs.read"]);
    expect(normalizeScopes(["hires.salary"])).toEqual(["hires.read", "hires.salary"]);
  });
});

describe("api keys", () => {
  it("stores a hash and shows only the start", () => {
    const { key, prefix, hash } = newApiKey();
    expect(bearerKey(`Bearer ${key}`)).toBe(key);
    expect(hashApiKey(key)).toBe(hash);
    expect(key.startsWith(prefix)).toBe(true);
    expect(prefix.length).toBeLessThan(12);
    expect(newApiKey().key).not.toBe(key);
  });
  it("accepts nothing but a well-formed bearer header", () => {
    const { key } = newApiKey();
    for (const header of [null, "", key, `Basic ${key}`, `Bearer ${key}x`, `Bearer ${key} extra`]) expect(bearerKey(header)).toBeNull();
  });
});

describe("list parameters", () => {
  const parse = (query: string) => parseListQuery(new URLSearchParams(query));
  it("round-trips a cursor and refuses a changed one", () => {
    const at = new Date("2026-05-01T10:00:00.123Z");
    expect(decodeCursor(encodeCursor({ at, id: "abc" }))).toEqual({ at, id: "abc" });
    expect(parse(`cursor=${encodeCursor({ at, id: "abc" })}`)).toEqual({ limit: 50, after: { at, id: "abc" } });
    for (const bad of ["", "zzz", Buffer.from("2026-99-99T10:00:00.123Z|a").toString("base64url")]) expect(parse(`cursor=${bad}`)).toHaveProperty("error");
  });
  it("needs a time zone in updated_since", () => {
    expect(parse("updated_since=2026-05-01T13:00:00%2B03:00")).toEqual({ limit: 50, after: { at: new Date("2026-05-01T10:00:00Z"), id: "" } });
    expect(parse("updated_since=2026-05-01T13:00:00")).toHaveProperty("error");
    expect(parse("updated_since=2026-05-01")).toHaveProperty("error");
  });
  it("refuses days that do not exist and absurd years", () => {
    for (const bad of ["2026-02-30T00:00:00Z", "0000-01-01T00:00:00Z", "0001-01-01T00:00:00%2B14:00", "9999-01-01T00:00:00Z"]) expect(parse(`updated_since=${bad}`), bad).toHaveProperty("error");
    expect(parse("updated_since=2028-02-29T00:00:00Z")).not.toHaveProperty("error");
  });
  it("moves the final cursor forward even when nothing changed", () => {
    const until = new Date("2026-05-01T10:00:00Z");
    expect(endOfList({ at: new Date("2026-01-01T00:00:00Z"), id: "a" }, until)).toEqual({ at: until, id: "" });
    const ahead = { at: new Date("2026-06-01T00:00:00Z"), id: "" };
    expect(endOfList(ahead, until)).toBe(ahead);
  });
  it("refuses bad limits, mixed starts and unknown names instead of ignoring them", () => {
    for (const bad of ["limit=0", "limit=101", "limit=5.5", "status=HIRED", "cursor=x&updated_since=2026-05-01T10:00:00Z"]) expect(parse(bad)).toHaveProperty("error");
    expect(parse("limit=100")).toEqual({ limit: 100, after: null });
  });
});
