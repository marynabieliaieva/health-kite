import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { matchQuote, normWord, similarWord } from "../src/textmatch.js";
import { verifyConclusion } from "../src/conclusion.js";
import { processDocument, UnsupportedDocumentError } from "../src/pipeline.js";
import { renderConclusionReport } from "../src/report-conclusion.js";
import type { ConclusionExtractor } from "../src/conclusion.js";
import type { ConclusionExtraction, ConclusionItem, TextToken } from "../src/types.js";

const toks = (text: string): TextToken[] =>
  text.split(/\s+/).map((t, i) => ({ text: t, page: 1, line: 0, confidence: 90, bbox: { x0: i * 10, y0: 0, x1: i * 10 + 8, y1: 10 } }));

const item = (o: Partial<ConclusionItem>): ConclusionItem => ({
  section: "diagnosis", quote: "", icd10: null, drug: null, dose: null, page: 1, legible: true, ...o,
});
const ex = (items: ConclusionItem[]): ConclusionExtraction => ({
  patient_name: null, birth_date: null, document_date: null, institution: null, doctor_specialty: null, doctor_name: null, study_type: null, items, notes: [],
});

describe("text matching", () => {
  it("treats Latin look-alikes in OCR as Cyrillic", () => {
    expect(normWord("Гипертoния")).toBe(normWord("Гипертония")); // Latin 'o'
  });
  it("tolerates one OCR typo in a long word but never in numbers", () => {
    expect(similarWord(normWord("гипертензия"), normWord("гипертензвя"))).toBe(true);
    expect(similarWord("5", "6")).toBe(false);
  });
  it("finds a quote in order, across a hyphenated line break", () => {
    const m = matchQuote("Ішемічна хвороба серця, стенокардія напруги", toks("Діагноз: Ішемічна хвороба серця, стено- кардія напруги II ФК"));
    expect(m.score).toBe(1);
  });
  it("does not stitch a quote from scattered words", () => {
    const m = matchQuote("цукровий діабет 2 типу", toks("тип 2 рекомендовано контроль цукру ... діабет у матері"));
    expect(m.score).toBeLessThan(0.6);
  });
});

describe("conclusion verification", () => {
  const page = toks("Діагноз: Гіпертонічна хвороба II стадії (I11.9). Рекомендовано: Бісопролол 5 мг 1 раз на добу вранці. Контроль АТ.");
  it("confirms a quote that is printed, with its printed ICD code", () => {
    const { items } = verifyConclusion([ex([item({ quote: "Гіпертонічна хвороба II стадії", icd10: "I11.9" })])], { source: "ocr", tokens: page });
    expect(items[0].status).toBe("confirmed");
  });
  it("rejects an invented diagnosis and an inferred ICD code", () => {
    const { items } = verifyConclusion(
      [ex([item({ quote: "Цукровий діабет 2 типу", icd10: "E11" }), item({ quote: "Гіпертонічна хвороба II стадії", icd10: "I10" })])],
      { source: "ocr", tokens: page },
    );
    expect(items[0].checks.map((c) => c.id)).toContain("quote-not-found");
    expect(items[1].checks.map((c) => c.id)).toContain("icd-not-printed");
  });
  it("catches a dose that differs from the quote", () => {
    const { items } = verifyConclusion(
      [ex([item({ section: "medication", quote: "Бісопролол 5 мг 1 раз на добу вранці", drug: "Бісопролол", dose: "2,5 мг 1 раз на добу" })])],
      { source: "ocr", tokens: page },
    );
    expect(items[0].checks.map((c) => c.id)).toContain("dose-not-in-quote");
  });
  it("flags items only one reading saw", () => {
    const a = item({ quote: "Гіпертонічна хвороба II стадії" });
    const b = item({ section: "recommendation", quote: "Контроль АТ." });
    const { items } = verifyConclusion([ex([a]), ex([a, b])], { source: "ocr", tokens: page });
    expect(items).toHaveLength(2);
    expect(items[1].checks.map((c) => c.id)).toContain("pass-only-later");
  });
});

// ---------- end to end with real OCR ----------

const LINES = [
  "КОНСУЛЬТАЦІЙНИЙ ВИСНОВОК ЛІКАРЯ-КАРДІОЛОГА",
  "Пацієнт: Іваненко Марія Петрівна   Дата: 12.11.2026",
  "Скарги: головний біль, підвищення тиску до 160/100",
  "Діагноз: Гіпертонічна хвороба II стадії (I11.9)",
  "Рекомендовано: Бісопролол 5 мг 1 раз на добу вранці",
  "Контроль артеріального тиску щодня",
];

async function makeConclusionPhoto(): Promise<Buffer> {
  const text = LINES.map((l, i) => `<text x="100" y="${200 + i * 110}">${l}</text>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2200" height="1000">
    <rect width="100%" height="100%" fill="#f5f3ef"/><g font-family="Arial" font-size="52" fill="#1a1a1a">${text}</g></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

describe("pipeline on a photo of a conclusion", () => {
  it("routes by type and separates grounded statements from invented ones", async () => {
    const dir = await mkdtemp(join(tmpdir(), "health-kite-concl-"));
    const photo = join(dir, "visnovok.jpg");
    await writeFile(photo, await makeConclusionPhoto());

    const fakeModel: ConclusionExtractor = async (_input, docType) => {
      expect(docType).toBe("doctor_conclusion");
      return {
        ...ex([
          item({ section: "complaint", quote: "головний біль, підвищення тиску до 160/100" }),
          item({ quote: "Гіпертонічна хвороба II стадії", icd10: "I11.9" }),
          item({ quote: "Цукровий діабет 2 типу", icd10: "E11.9" }), // invented
          item({ section: "medication", quote: "Бісопролол 5 мг 1 раз на добу вранці", drug: "Бісопролол", dose: "10 мг 1 раз на добу" }), // distorted dose
          item({ section: "recommendation", quote: "Контроль артеріального тиску щодня" }),
        ]),
        patient_name: "Іваненко Марія Петрівна",
        document_date: "12.11.2026",
        doctor_specialty: "кардіолог",
      };
    };

    const result = await processDocument([photo], {
      classifier: async () => ({ doc_type: "doctor_conclusion", confident: true, reason: "test" }),
      conclusionExtractor: fakeModel,
      passes: 1,
    });
    if (result.kind !== "conclusion") throw new Error("expected conclusion");
    const by = (q: string) => result.items.find((i) => i.quote.startsWith(q))!;

    expect(by("головний біль").status).toBe("confirmed");
    expect(by("Гіпертонічна").status).toBe("confirmed");
    expect(by("Гіпертонічна").checks.map((c) => c.id)).toContain("icd-printed");
    expect(by("Цукровий").status).toBe("needs_review");
    expect(by("Цукровий").checks.map((c) => c.id)).toEqual(expect.arrayContaining(["quote-not-found", "icd-not-printed"]));
    expect(by("Бісопролол").checks.map((c) => c.id)).toContain("dose-not-in-quote");
    expect(by("Контроль").status).toBe("confirmed");

    const html = await renderConclusionReport(result);
    expect(html).toContain("data:image/png;base64");
    expect(html).toContain("Диагнозы");
    await writeFile(join(dir, "report.html"), html);
  }, 180_000);

  it("refuses documents that are neither tests nor conclusions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "health-kite-other-"));
    const photo = join(dir, "invoice.jpg");
    await writeFile(photo, await makeConclusionPhoto());
    await expect(
      processDocument([photo], {
        classifier: async () => ({ doc_type: "other", confident: true, reason: "это счёт" }),
        ocr: async () => ({ source: "ocr", tokens: [] }),
      }),
    ).rejects.toBeInstanceOf(UnsupportedDocumentError);
  });
});

describe("OCR confusions", () => {
  it("matches Roman numerals read as pipes and ICD codes read with digit 1", async () => {
    const { foldCode } = await import("../src/textmatch.js");
    expect(matchQuote("хвороба II стадії", toks("хвороба || стадії")).score).toBe(1);
    expect(foldCode("I11.9")).toBe(foldCode("(111.9)"));
    expect(foldCode("I11.9")).not.toBe(foldCode("I17.9"));
  });
});

describe("crop of a half-read short quote", () => {
  // OCR read "Trias bpn" as "nas bpn": only one word of two is found.
  const line = (text: string, line: number, y: number): TextToken[] =>
    text.split(/\s+/).map((t, i) => ({ text: t, page: 1, line, confidence: 90, bbox: { x0: i * 60, y0: y, x1: i * 60 + 50, y1: y + 15 } }));
  const page = [...line("Preventivní prohlídka - krve.", 1, 100), ...line("nas bpn", 2, 150), ...line("Hem: v normě", 3, 200), ...line("jinak bpn", 4, 400)];

  it("shows the line between its located neighbours, still for review", () => {
    const { items } = verifyConclusion(
      [ex([item({ section: "anamnesis", quote: "Preventivní prohlídka - krve." }), item({ section: "finding", quote: "Trias bpn" }), item({ section: "conclusion", quote: "Hem: v normě" })])],
      { source: "ocr", tokens: page },
    );
    expect(items[1].box).toMatchObject({ y0: 150, y1: 165 });
    expect(items[1].status).toBe("needs_review");
  });

  it("shows nothing when the found word is not between the neighbours", () => {
    const { items } = verifyConclusion(
      [ex([item({ section: "anamnesis", quote: "Preventivní prohlídka - krve." }), item({ section: "conclusion", quote: "Hem: v normě" }), item({ section: "finding", quote: "Trias bpn" })])],
      { source: "ocr", tokens: page },
    );
    expect(items[2].box).toBeNull();
  });
});
