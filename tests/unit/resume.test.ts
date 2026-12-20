import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectResumeType, extractResumeText } from "@/lib/resume";
import { cleanSource } from "@/lib/source";

const pdf = new Uint8Array(readFileSync("tests/fixtures/sample-cv.pdf"));
const docx = new Uint8Array(readFileSync("tests/fixtures/sample-cv.docx"));

describe("resume files", () => {
  it("detects type from content, not the name", () => {
    expect(detectResumeType(pdf, "cv.pdf")).toBe("pdf");
    expect(detectResumeType(docx, "cv.docx")).toBe("docx");
    expect(detectResumeType(new TextEncoder().encode("hello"), "cv.pdf")).toBeNull();
    expect(detectResumeType(docx, "cv.zip")).toBeNull();
  });

  it("extracts searchable text locally", async () => {
    expect(await extractResumeText(pdf, "pdf")).toContain("Terraform");
    expect(await extractResumeText(docx, "docx")).toContain("PostgreSQL");
    expect(await extractResumeText(new Uint8Array([1, 2, 3]), "pdf")).toBeNull();
  });
});

describe("applicant source", () => {
  it("accepts safe values only", () => {
    expect(cleanSource("LinkedIn")).toBe("linkedin");
    expect(cleanSource("<x>")).toBeNull();
    expect(cleanSource(undefined)).toBeNull();
  });
});
