import { describe, expect, it } from "vitest";
import { ScimError, onlyDisable, parseFilter, parsePage, parsePatch, parseUser, userResource } from "@/lib/scim-protocol";

const patch = (...Operations: object[]) => parsePatch({ schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations });
const status = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as ScimError).status;
  }
};

describe("SCIM users", () => {
  it("reads what is kept and ignores the rest, roles included", () => {
    expect(parseUser({ userName: " Sara@Company.com ", externalId: "x1", active: true, name: { givenName: "Sara", familyName: "Ali" }, roles: [{ value: "ADMIN" }], role: "ADMIN" })).toEqual({ email: "sara@company.com", externalId: "x1", active: true, name: "Sara Ali" });
    expect(parseUser({ UserName: "a@b.co", displayName: "سارة علي", name: { formatted: "Other" } })).toEqual({ email: "a@b.co", name: "سارة علي" });
  });
  it("refuses a user name that is not an email, and a body without one", () => {
    expect(status(() => parseUser({ userName: "sara" }))).toBe(400);
    expect(status(() => parseUser({ displayName: "Sara" }))).toBe(400);
    expect(status(() => parseUser([]))).toBe(400);
  });
});

describe("SCIM patch", () => {
  it("understands how each provider disables a person", () => {
    expect(patch({ op: "Replace", path: "active", value: "False" })).toEqual({ active: false });
    expect(patch({ op: "replace", value: { active: false } })).toEqual({ active: false });
    expect(patch({ op: "Add", path: "urn:ietf:params:scim:schemas:core:2.0:User:active", value: true })).toEqual({ active: true });
  });
  it("never reads an unclear value as active or inactive", () => {
    for (const value of ["no", 0, null, {}]) {
      const run = () => patch({ op: "replace", path: "active", value });
      if (value === null) expect(run()).toEqual({});
      else expect(status(run)).toBe(400);
    }
    expect(status(() => patch({ op: "remove", path: "active" }))).toBe(400);
  });
  it("applies operations in order and skips unknown fields", () => {
    expect(
      patch(
        { op: "replace", path: "displayName", value: "First" },
        { op: "replace", path: 'emails[type eq "work"].value', value: "x@y.co" },
        { op: "add", path: "title", value: "Manager" },
        { op: "replace", value: { "name.formatted": "Second Name", externalId: "e2" } },
        { op: "remove", path: "externalId" },
      ),
    ).toEqual({ name: "Second Name", externalId: null });
  });
  it("refuses a malformed request", () => {
    expect(status(() => parsePatch({}))).toBe(400);
    expect(status(() => patch({ op: "move", path: "active" }))).toBe(400);
    expect(status(() => patch({ op: "remove" }))).toBe(400);
  });
});

describe("SCIM disable", () => {
  it("is still found when another field in the request is refused", () => {
    expect(onlyDisable({ userName: "bad", active: false })).toEqual({ active: false });
    expect(onlyDisable({ Operations: [{ op: "Replace", path: "displayName", value: "" }, { op: "Replace", path: "active", value: "False" }] })).toEqual({ active: false });
    expect(onlyDisable({ Operations: [{ op: "replace", value: { active: false, userName: "bad" } }] })).toEqual({ active: false });
  });
  it("is never assumed", () => {
    for (const body of [null, {}, { active: true }, { active: "no" }, { Operations: [{ op: "replace", path: "active", value: false }, { op: "replace", path: "active", value: true }] }]) expect(onlyDisable(body)).toBeNull();
  });
});

describe("SCIM lists", () => {
  it("reads the filters providers send", () => {
    expect(parseFilter('userName eq "Sara@Company.com"')).toEqual({ field: "email", value: "sara@company.com" });
    expect(parseFilter('emails[type eq "work"].value EQ "a@b.co"')).toEqual({ field: "email", value: "a@b.co" });
    expect(parseFilter('externalId eq "a\\"b"')).toEqual({ field: "externalId", value: 'a"b' });
    expect(parseFilter("externalId eq jyoung")).toEqual({ field: "externalId", value: "jyoung" });
    expect(parseFilter(null)).toBeNull();
  });
  it("refuses other filters instead of returning everyone", () => {
    for (const f of ['userName sw "a"', 'userName eq "a" or active eq true', "active eq true"]) expect(status(() => parseFilter(f))).toBe(400);
  });
  it("keeps pages within range", () => {
    expect(parsePage(new URLSearchParams())).toEqual({ start: 1, count: 100 });
    expect(parsePage(new URLSearchParams("startIndex=0&count=500"))).toEqual({ start: 1, count: 100 });
    expect(parsePage(new URLSearchParams("count=0"))).toEqual({ start: 1, count: 0 });
    expect(status(() => parsePage(new URLSearchParams("count=x")))).toBe(400);
  });
  it("leaves empty fields out", () => {
    const at = new Date("2026-12-31T00:00:00Z");
    const body = userResource({ id: "u1", email: "a@b.co", name: null, externalId: null, isActive: false, createdAt: at, updatedAt: at }, "https://x/api/scim/v2");
    expect(body).not.toHaveProperty("externalId");
    expect(body).not.toHaveProperty("displayName");
    expect(body).toMatchObject({ userName: "a@b.co", active: false, meta: { location: "https://x/api/scim/v2/Users/u1" } });
  });
});
