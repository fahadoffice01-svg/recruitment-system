import { describe, expect, it } from "vitest";
import { matchesText, phoneDigits, searchWords } from "@/lib/search-words";

const likes = (q: string) => searchWords(q).map((w) => w.like);

describe("searchWords", () => {
  it("splits into distinct words without diacritics, tatweel or direction marks", () => {
    expect(likes("  أَحْمَد   مـحمد \u200fأحمد ")).toEqual(["%أحمد%", "%محمد%"]);
    expect(likes(" ـ \u200f \0")).toEqual([]);
    expect(likes("ﻣﺤﻤﺪ")).toEqual(["%محمد%"]);
  });
  it("treats LIKE symbols as text", () => {
    expect(likes("100% a_bc x\\yz")).toEqual(["%100\\%%", "%a\\_bc%", "%x\\\\yz%"]);
  });
  it("asks for a short word as a whole word, and escapes its symbols", () => {
    expect(searchWords("HR")[0].whole).toBe("(^|[^[:alnum:]])[وف]?[بكل]?(ال)?HR([^[:alnum:]]|$)");
    expect(searchWords("C#")[0].whole).toBe("(^|[^[:alnum:]])[وف]?[بكل]?(ال)?C\\#([^[:alnum:]]|$)");
    expect(searchWords("(")[0].whole).toContain("\\(");
    expect(searchWords("java")[0].whole).toBeNull();
  });
  it("limits how many words one search may ask for", () => {
    expect(searchWords(Array.from({ length: 40 }, (_, i) => `w${i}`).join(" "))).toHaveLength(8);
  });
});

describe("phoneDigits", () => {
  it("reads the same number however it is written", () => {
    for (const q of ["0501234567", "+966 50 123 4567", "00966501234567", "٠٥٠١٢٣٤٥٦٧", "(050) 123-4567"]) expect(phoneDigits(q)).toBe("501234567");
  });
  it("accepts part of a number and drops only its leading zero", () => {
    expect(phoneDigits("05012")).toBe("5012");
    expect(phoneDigits("4567")).toBe("4567");
  });
  it("ignores words, short numbers and zeros alone", () => {
    for (const q of ["java 2024", "ahmed", "123", "0000", ""]) expect(phoneDigits(q)).toBeNull();
  });
});

describe("matchesText", () => {
  it("compares as the database search does: any order, any way of writing", () => {
    expect(matchesText("أحمد العنزي (أخصائي توظيف)", "العنزى احمد")).toBe(true);
    expect(matchesText("فاطمة", "فاطمه ")).toBe(true);
    expect(matchesText("Sara Hana", "HANA")).toBe(true);
    expect(matchesText("Sara Hana", "sara ali")).toBe(false);
    expect(matchesText("Sara", "  ")).toBe(true);
  });
});
