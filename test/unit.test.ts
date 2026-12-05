import { describe, expect, it } from "vitest";
import { numbersIn, parseLabNumber, parseRange } from "../src/numbers.js";
import { findAnalyte, normalizeUnit } from "../src/analytes.js";
import { glareShare } from "../src/quality.js";
import { checkSamePatient, groundRow, mergePasses, sanityChecks, verify } from "../src/verify.js";
import type { Evidence, ExtractedRow, Extraction, TextToken } from "../src/types.js";

const row = (o: Partial<ExtractedRow>): ExtractedRow => ({
  analyte: "Гемоглобин",
  value_text: "135",
  unit: "г/л",
  ref_text: "120 - 160",
  flag_printed: "none",
  legible: true,
  page: 1,
  ...o,
});

const tok = (text: string, line: number, y = line * 40): TextToken => ({
  text,
  page: 1,
  line,
  confidence: 95,
  bbox: { x0: 0, y0: y, x1: 50, y1: y + 20 },
});

describe("numbers", () => {
  it("parses printed numbers", () => {
    expect(parseLabNumber("5,4")).toMatchObject({ value: 5.4, canonical: "5.4", comparator: null });
    expect(parseLabNumber("<0.5")).toMatchObject({ value: 0.5, comparator: "<" });
    expect(parseLabNumber("1 234,5")).toMatchObject({ value: 1234.5 });
    expect(parseLabNumber("12.3*")).toMatchObject({ value: 12.3 });
    expect(parseLabNumber("отрицательно")).toBeNull();
  });
  it("finds numbers in tokens", () => {
    expect(numbersIn("4,5-11,0")).toEqual(["4.5", "11.0"]);
  });
  it("parses ranges", () => {
    expect(parseRange("3,5–5,1")).toEqual({ low: 3.5, high: 5.1 });
    expect(parseRange("до 5,2")).toEqual({ low: null, high: 5.2 });
    expect(parseRange("> 60")).toEqual({ low: 60, high: null });
  });
});

describe("analytes", () => {
  it("normalizes units", () => {
    expect(normalizeUnit("г/л")).toBe("g/l");
    expect(normalizeUnit("x10*9/л")).toBe("10^9/l");
    expect(normalizeUnit("мкмоль/л")).toBe("umol/l");
    expect(normalizeUnit("мм/год")).toBe("mm/h");
    expect(normalizeUnit("мМЕ/л")).toBe("miu/l");
    expect(normalizeUnit("Од/л")).toBe("u/l");
    expect(normalizeUnit("109/л")).toBe("10^9/l"); // lost superscript
    expect(normalizeUnit("10¹²/л")).toBe("10^12/l");
  });
  it("finds analytes by name", () => {
    expect(findAnalyte("Гемоглобін (HGB)")?.id).toBe("hgb");
    expect(findAnalyte("Холестерин общий")?.id).toBe("chol");
    expect(findAnalyte("АЛТ")?.id).toBe("alt");
    expect(findAnalyte("Something else")).toBeNull();
  });
});

describe("sanity", () => {
  it("catches a lost decimal point", () => {
    const { checks } = sanityChecks(row({ value_text: "1350" }));
    expect(checks.map((c) => c.id)).toContain("implausible");
  });
  it("catches a printed flag that contradicts the range", () => {
    const { checks } = sanityChecks(row({ value_text: "135", flag_printed: "high" }));
    expect(checks.find((c) => c.id === "flag-mismatch")?.level).toBe("error");
  });
  it("accepts a normal row", () => {
    const { checks } = sanityChecks(row({}));
    expect(checks.filter((c) => c.level !== "ok")).toEqual([]);
  });
});

describe("grounding", () => {
  const evidence: Evidence = {
    source: "ocr",
    tokens: [tok("Гемоглобин", 0), tok("135", 0), tok("г/л", 0), tok("120-160", 0), tok("Эритроциты", 1), tok("4,5", 1)],
  };
  it("confirms a value printed on the same row as its name", () => {
    const g = groundRow(row({}), evidence);
    expect(g.checks[0].id).toBe("grounded");
  });
  it("rejects a value that is not on the page (hallucination)", () => {
    const g = groundRow(row({ value_text: "153" }), evidence);
    expect(g.checks[0]).toMatchObject({ id: "not-grounded", level: "error" });
  });
  it("warns when the value belongs to another row", () => {
    const g = groundRow(row({ value_text: "4,5" }), evidence);
    expect(g.checks[0].id).toBe("grounded-elsewhere");
  });
});

describe("passes", () => {
  const ex = (rows: ExtractedRow[]): Extraction => ({ patient_name: null, birth_date: null, lab_name: null, sample_date: null, rows, notes: [] });
  it("flags disagreement between readings", () => {
    const merged = mergePasses([ex([row({})]), ex([row({ value_text: "136" })])]);
    expect(merged[0].checks.find((c) => c.id === "pass-disagree")?.level).toBe("error");
  });
  it("keeps rows seen only by a later reading", () => {
    const merged = mergePasses([ex([row({})]), ex([row({}), row({ analyte: "АЛТ", value_text: "20", unit: "Ед/л", ref_text: "до 40" })])]);
    expect(merged).toHaveLength(2);
    expect(merged[1].checks[0].id).toBe("pass-only-later");
  });
});

describe("verify", () => {
  it("checks that the differential sums to 100%", () => {
    const names = ["Нейтрофилы", "Лимфоциты", "Моноциты", "Эозинофилы", "Базофилы"];
    const vals = ["60", "30", "6", "3", "11"]; // 110% -> one value misread
    const rows = names.map((n, i) => row({ analyte: n, value_text: vals[i], unit: "%", ref_text: null }));
    const tokens = names.flatMap((n, i) => [tok(n, i), tok(vals[i], i)]);
    const res = verify([{ patient_name: null, birth_date: null, lab_name: null, sample_date: null, rows, notes: [] }], { source: "ocr", tokens });
    expect(res.documentChecks[0]).toMatchObject({ id: "differential-sum", level: "error" });
    expect(res.rows.every((r) => r.status === "needs_review")).toBe(true);
  });
});

describe("glare", () => {
  const img = (w: number, h: number, paper: number, spot?: [number, number, number, number]) => {
    const d = new Uint8Array(w * h).fill(paper);
    if (spot) for (let y = spot[1]; y < spot[3]; y++) for (let x = spot[0]; x < spot[2]; x++) d[y * w + x] = 255;
    return d;
  };
  it("finds a bright patch on grey paper", () => {
    expect(glareShare(img(400, 400, 200, [0, 0, 200, 200]), 400, 400)).toBeGreaterThan(0.2);
  });
  it("does not call white scanner paper glare", () => {
    expect(glareShare(img(400, 400, 255), 400, 400)).toBe(0);
  });
  it("ignores thin bright halos around letters", () => {
    const d = img(400, 400, 230);
    for (let x = 0; x < 400; x += 7) for (let y = 0; y < 400; y++) d[y * 400 + x] = 255;
    expect(glareShare(d, 400, 400)).toBe(0);
  });
});

describe("same patient", () => {
  const d = (file: string, patient_name: string | null, birth_date: string | null = null) => ({ file, patient_name, birth_date });
  it("accepts the same person written differently", () => {
    expect(checkSamePatient([d("a", "Иванова Мария Петровна"), d("b", "ИВАНОВА М. П.")])).toEqual([]);
  });
  it("flags a different person", () => {
    expect(checkSamePatient([d("a", "Иванова Мария"), d("b", "Петрова Мария")])[0].id).toBe("patient-mismatch");
  });
  it("flags different birth dates", () => {
    expect(checkSamePatient([d("a", "Иванова Мария", "01.02.1980"), d("b", "Иванова Мария", "01.02.1981")])[0].id).toBe("birthdate-mismatch");
  });
});
