import { describe, expect, it } from "vitest";
import { groundRow, locateRow } from "../src/verify.js";
import { normalizeUnit } from "../src/analytes.js";
import type { Evidence, ExtractedRow, TextToken } from "../src/types.js";

// Czech blood count: the fraction row and the absolute-count row ("#") share every word of the name.
const line = (n: number, ...words: string[]): TextToken[] =>
  words.map((text, i) => ({ text, page: 2, line: n, confidence: 90, bbox: { x0: i * 80, y0: n * 40, x1: i * 80 + 70, y1: n * 40 + 20 } }));
const tokens = [
  ...line(10, "04733", "B_Neutrofily", "0,45/0,70", "0,558", "1"),
  ...line(16, "12369", "B_Neutrofily", "#", "2,00/7,00", "4.3", "10^9/l"), // OCR misread the comma
];
const evidence = { source: "ocr", tokens } as unknown as Evidence;
const row = (analyte: string, value_text: string, unit: string, ref_text: string): ExtractedRow =>
  ({ analyte, value_text, unit, ref_text, flag_printed: "none", legible: true, page: 2 }) as ExtractedRow;

describe("absolute count (#) vs fraction rows", () => {
  it("does not ground «B_Neutrofily #» in the fraction row", () => {
    const g = groundRow(row("B_Neutrofily #", "0,558", "10^9/l", "2,00/ 7,00"), evidence);
    expect(g.checks.some((c) => c.id === "grounded")).toBe(false);
  });
  it("still grounds the fraction row by its own name", () => {
    const g = groundRow(row("B_Neutrofily", "0,558", "1", "0,45/ 0,70"), evidence);
    expect(g.checks.some((c) => c.id === "grounded")).toBe(true);
  });
  it("points the crop of an unfound «#» value at the «#» row, not at the fraction row", () => {
    const r = row("B_Neutrofily #", "4,3", "10^9/l", "2,00/ 7,00");
    const box = locateRow(r, evidence, []);
    expect(box).not.toBeNull();
    expect(box!.y0).toBe(16 * 40);
  });
});

describe("units cut at the column edge", () => {
  it("reads «mmol/m» as mmol/mol and «ml/s/1,73» as ml/s/1,73 m2", () => {
    expect(normalizeUnit("mmol/m")).toBe("mmol/mol");
    expect(normalizeUnit("ml/s/1,73")).toBe(normalizeUnit("ml/s/1,73 m2"));
  });
});
