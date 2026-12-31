import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CITIES, canonicalCity, cityKeys, cityName, cityWhere, findCity, cityNames, isOfferCity, jobCities, otherCities } from "@/lib/cities";

describe("cities", () => {
  it("saves one name for every spelling", () => {
    for (const v of ["الرياض", " riyadh ", "RIYADH", "Al-Riyadh"]) expect(canonicalCity(v)).toBe("الرياض");
    for (const v of ["جده", "Jeddah"]) expect(canonicalCity(v)).toBe("جدة");
    for (const v of ["Khobar", "Al Khobar", "al-khobar", "AlKhobar", "الخبر"]) expect(canonicalCity(v)).toBe("الخبر");
    expect(canonicalCity("ابها")).toBe("أبها");
    expect(canonicalCity("مكه")).toBe("مكة المكرمة");
  });
  it("keeps unknown places as written", () => {
    expect(canonicalCity("  Paris   West ")).toBe("Paris West");
    expect(cityName("Paris", "ar")).toBe("Paris");
    expect(cityName(null, "ar")).toBeNull();
    expect(findCity("constructor")).toBeUndefined();
  });
  it("shows the name in the page language", () => {
    expect(cityName("الدمام", "en")).toBe("Dammam");
    expect(cityName("Dammam", "ar")).toBe("الدمام");
  });
  it("filters by both names, or by the text of an unknown place", () => {
    expect(cityWhere("riyadh").OR.map((x) => x.city.contains)).toEqual(["الرياض", "Riyadh", "Ar Riyadh"]);
    expect(cityWhere("Paris").OR.map((x) => x.city.contains)).toEqual(["Paris"]);
    // حي مع المدينة بكتابة أخرى، وبداية الاسم وحدها
    expect(cityWhere("Al Khobar").OR.map((x) => x.city.contains)).toContain("Khobar");
    expect(cityWhere("مكة").OR.map((x) => x.city.contains)).toContain("مكة");
    expect(cityWhere("Riy").OR.map((x) => x.city.contains)).toEqual(["Riy", "الرياض"]);
  });
  it("lists the cities of one job once each, the main one first", () => {
    expect(otherCities("الرياض", ["Jeddah", "جدة", "riyadh", "", "Paris"])).toEqual(["جدة", "Paris"]);
    expect(jobCities({ location: "الرياض", otherLocations: ["جدة"] })).toEqual(["الرياض", "جدة"]);
    expect(jobCities({ location: "", otherLocations: [] })).toEqual([]);
    expect(cityNames(["الرياض", "جدة"], "en")).toBe("Riyadh, Jeddah");
  });
  it("accepts an offer city only while it belongs to the job", () => {
    const one = { location: "الرياض", otherLocations: [] };
    const two = { location: "الرياض", otherLocations: ["جدة"] };
    expect([isOfferCity(null, one), isOfferCity("الرياض", one), isOfferCity("جدة", one)]).toEqual([true, true, false]);
    expect([isOfferCity(null, two), isOfferCity("جدة", two), isOfferCity("الدمام", two)]).toEqual([false, true, false]);
  });
  it("gives no spelling to two cities", () => {
    const keys = CITIES.flatMap(cityKeys);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("renamed the stored cities to names that still exist", () => {
    const sql = readFileSync("prisma/migrations/20270111000000_city_names/migration.sql", "utf8");
    const names = new Set([...sql.matchAll(/^ {2}\('.*', '(.*)'\)/gm)].map((m) => m[1]));
    expect(names.size).toBeGreaterThan(60);
    for (const name of names) expect(findCity(name)?.ar).toBe(name);
  });
});
