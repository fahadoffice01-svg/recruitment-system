import { describe, expect, it } from "vitest";
import { awaitingCandidate, detectDocumentType, missingMandatory, parseRequirements } from "@/lib/requirement-rules";
import { stageTemplateSchema } from "@/lib/validation";

const degree = { id: "degree", type: "DOCUMENT", mandatory: true };
const license = { id: "license", type: "DOCUMENT", mandatory: false };
const references = { id: "references", type: "CHECK", mandatory: true };
const all = [degree, license, references];

describe("requirements", () => {
  it("needs acceptance or a waiver, not just an upload", () => {
    expect(missingMandatory(all, [])).toEqual([degree, references]);
    expect(missingMandatory(all, [{ requirementId: "degree", status: "SUBMITTED" }])).toEqual([degree, references]);
    expect(missingMandatory(all, [{ requirementId: "degree", status: "ACCEPTED" }, { requirementId: "references", status: "WAIVED" }])).toEqual([]);
  });
  it("only chases the candidate for what the candidate can fix", () => {
    expect(awaitingCandidate(all, [])).toEqual([degree, license]);
    expect(awaitingCandidate(all, [{ requirementId: "degree", status: "SUBMITTED" }, { requirementId: "license", status: "REJECTED" }])).toEqual([license]);
  });
  it("detects the type from the content", () => {
    expect(detectDocumentType(new TextEncoder().encode("%PDF-1.7"))?.ext).toBe("pdf");
    expect(detectDocumentType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(detectDocumentType(new TextEncoder().encode("<html>"))).toBeNull();
    expect(detectDocumentType(new Uint8Array())).toBeNull();
  });
  it("drops invalid saved items", () => {
    const item = { nameAr: "المؤهل", nameEn: "Degree", type: "DOCUMENT", mandatory: true };
    expect(parseRequirements([item, { nameAr: "x" }])).toEqual([item]);
    expect(parseRequirements(null)).toEqual([]);
  });
  it("keeps requirements before the offer", () => {
    const item = { nameAr: "المؤهل", nameEn: "Degree", type: "DOCUMENT", mandatory: true };
    const template = (first: unknown[], offer: unknown[]) => ({
      nameAr: "مسار",
      nameEn: "Pipeline",
      stages: [
        { nameAr: "جديد", nameEn: "New", kind: "SCREENING", requirements: first },
        { nameAr: "عرض", nameEn: "Offer", kind: "OFFER", requirements: offer },
        { nameAr: "تعيين", nameEn: "Hired", kind: "HIRED" },
      ],
    });
    expect(stageTemplateSchema.safeParse(template([item], [])).success).toBe(true);
    expect(stageTemplateSchema.safeParse(template([], [item])).success).toBe(false);
    expect(stageTemplateSchema.safeParse(template([item, item], [])).error?.issues[0].message).toBe("requirementDuplicate");
  });
});
