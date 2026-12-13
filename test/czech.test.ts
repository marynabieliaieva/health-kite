import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findAnalyte, normalizeUnit } from "../src/analytes.js";
import { loadExtraction } from "../src/file-extraction.js";
import { parseLabNumber, parseRange } from "../src/numbers.js";
import { ocrLangsFor } from "../src/ocr.js";
import { matchQuote } from "../src/textmatch.js";
import { checkSamePatient, groundRow, nameSkeleton } from "../src/verify.js";
import type { ExtractedRow, TextToken } from "../src/types.js";

const tok = (text: string, line: number): TextToken => ({ text, page: 1, line, confidence: 90, bbox: { x0: 0, y0: line * 40, x1: 50, y1: line * 40 + 20 } });
const row = (o: Partial<ExtractedRow>): ExtractedRow => ({
  analyte: "S_Glukóza", value_text: "3,8", unit: "mmol/l", ref_text: "3,5 - 5,6", flag_printed: "none", legible: true, page: 1, ...o,
});

describe("Czech lab forms", () => {
  it("parses flags in brackets and slash ranges", () => {
    expect(parseLabNumber("28.1(>>)")).toMatchObject({ value: 28.1, comparator: null });
    expect(parseLabNumber(">1.50(<<)")).toMatchObject({ value: 1.5, comparator: ">" });
    expect(parseRange("6,60 / 28,00")).toEqual({ low: 6.6, high: 28 });
  });

  it("knows Czech names, abbreviations and units", () => {
    const cases: [string, string][] = [
      ["S_Glukóza", "glucose"], ["S_HDL cholesterol", "hdl"], ["S_Cholesterol", "chol"], ["S_Bil.konjugovaný", "bili_direct"],
      ["S_Bilirubin", "bili_total"], ["S_Kys.močová", "uric"], ["P_D-dimer", "ddimer"], ["B_Neutr.segment", "neut_pct"],
      ["B_Lymf.abs.poc.", "lymph_pct"], ["S,P_T4-volný", "ft4"], ["S,P_Železo", "iron"], ["Stř.obj.erytr.", "mcv"],
      ["S_CHOL/HDL", "chol_hdl"], ["S,P_Alkal.fosfataza", "alp"], ["AMH (Access)", "amh"], ["Krea", "creat"],
      // nephrology reports: names that contain "kreatinin" or "hemoglobin" but are something else
      ["Glyk.hemoglobin A1c", "hba1c"], ["Kreatinkinasa", "ck"], ["MDRD ( krea, urea, alb )", "egfr"], ["CKD - EPI 2009", "egfr"],
      ["Index albumin/kreatinin (ACR)", "acr"], ["Index M-TP / kreatinin (PCR)", "pcr"], ["Albumin (MAU)", "u_alb"],
      ["Saturace Fe", "tsat"], ["Saturace transf.-výp", "tsat"], ["Celková vaz.kap.železa", "tibc"], ["C-reaktivní protein", "crp"],
      ["q. Aterogenní index plazmy-AIP", "aip"], ["S_NT-proBNP", "ntprobnp"], ["LD", "ld"], ["Kreatinin", "creat"], ["Hemoglobin [HGB]", "hgb"],
      // patient 4401: "krea" inside other names, electrolytes, albumin and the short codes of a cardiology report
      ["Pankreatická amyláza", "amylase_p"], ["Clearance krea.korigovaná", "creat_clear"], ["Kreatinin-odpad", "creat_u24"],
      ["Na - natrium", "na"], ["S_K", "k"], ["S-CL", "cl"], ["Vápník", "ca"], ["Vápník ionizovaný", "ca_ion"], ["Fosfor anorganický", "phos"],
      ["Hořčík", "mg"], ["Albumin", "albumin"], ["Albumino-globulin. koef.", "ag_ratio"], ["S-NA", "na"], ["S-PAMS", "amylase_p"],
      ["S-FER", "ferritin"], ["S-VITD", "vitd"], ["S-BIL", "bili_total"], ["S-DBIL", "bili_direct"], ["S-CB", "protein_total"],
      ["P-PGLU", "glucose"], ["B-MONO-ABS", "mono_pct"], ["S_Kreatinin", "creat"], ["S-CA 19-9", "ca199"],
    ];
    // a lab code counts only as a whole token; a phosphatidylserine antibody is not phosphorus
    expect(findAnalyte("Anti PS/PT IgG (fosfatidylserin/protrombin)")?.id).not.toBe("phos");
    for (const [name, id] of cases) expect(findAnalyte(name)?.id, name).toBe(id);
    // urine sediment count is not the blood count
    expect(findAnalyte("Erytrocyty", "počet/µl")).toBeNull();
    expect(normalizeUnit("µkat/l")).toBe("ukat/l");
    expect(normalizeUnit("mg FEU/L")).toBe("mgfeu/l");
  });

  it("matches the same person across transliterations, but not a different one", () => {
    expect(nameSkeleton("KOVALIOVA")).toBe(nameSkeleton("Kovaljova"));
    expect(nameSkeleton("Ковальова")).toBe(nameSkeleton("Kovaljova"));
    const doc = (patient_name: string, birth_date: string | null = null) => ({ file: "x", patient_name, birth_date });
    expect(checkSamePatient([doc("KOVALIOVA HALYNA", "7.4.1981"), doc("Kovaljova Galina", "07.04.1981")])).toEqual([]);
    expect(checkSamePatient([doc("KOVALIOVA HALYNA"), doc("Novák Petr")])[0].id).toBe("patient-mismatch");
  });

  it("finds the analyte name inside a token with a specimen prefix", () => {
    const g = groundRow(row({}), { source: "ocr", tokens: [tok("S_Glukóza", 0), tok("3,8", 0), tok("mmol/l", 0), tok("3,5", 0), tok("5,6", 0)] });
    expect(g.checks[0].id).toBe("grounded");
  });

  it("finds a short name like U_pH in its own row, not in a neighbouring one", () => {
    const g = groundRow(row({ analyte: "U_pH", value_text: "6", unit: null, ref_text: "5 - 7" }), {
      source: "ocr", tokens: [tok("U_Nitrity", 0), tok("negativni", 0), tok("U_pH", 1), tok("6", 1), tok("5", 1), tok("7", 1), tok("P_APTT", 2), tok("6", 2)],
    });
    expect(g.checks[0].id).toBe("grounded");
    expect(g.tokens[0].line).toBe(1);
  });

  it("finds a name OCR glued to a neighbouring letter (BlymfocytyCD19+)", () => {
    const g = groundRow(row({ analyte: "B lymfocyty CD19+", value_text: "12,4", unit: "%", ref_text: "5,00 / 24,00" }), {
      source: "ocr", tokens: [tok("PomércD4:CD8", 0), tok("29%", 0), tok("BlymfocytyCD19+", 1), tok("500/2400", 1), tok("124%", 1)],
    });
    expect(g.checks[0].id).toBe("grounded-digits");
    expect(g.tokens[0].line).toBe(1);
  });

  it("flags a decimal comma the OCR lost instead of calling the value invented", () => {
    const g = groundRow(row({ analyte: "S_M.pneumoniae IgA", value_text: "5,2", ref_text: "18 - 22" }), {
      source: "ocr",
      tokens: [tok("S_M.pneumoniae", 0), tok("IgA", 0), tok("52", 0), tok("U/ml", 0), tok("18", 0), tok("22", 0)],
    });
    expect(g.checks[0]).toMatchObject({ id: "grounded-digits", level: "warn" });
  });

  it("matches quotes without diacritics (OCR often drops them)", () => {
    const tokens = "Zaver: lymeska boreliosa, 1- stadium, rozlecena doxycyklinem".split(" ").map((t, i) => tok(t, i));
    expect(matchQuote("Závěr: lymeská boreliosa, 1- stadium, rozléčena doxycyklinem", tokens).score).toBe(1);
  });

  it("chooses OCR languages by the alphabet of the document", () => {
    expect(ocrLangsFor("S_Glukóza mmol/l Kreatinin Bilirubin konjugovaný")).toBe("ces+eng");
    expect(ocrLangsFor("Гемоглобин Эритроциты Лейкоциты Тромбоциты")).toBe("ukr+rus+eng");
  });

  it("loads a prepared reading from a file instead of calling the model", async () => {
    const dir = await mkdtemp(join(tmpdir(), "health-kite-ext-"));
    const file = join(dir, "r.json");
    await writeFile(file, JSON.stringify({ doc_type: "lab_results", passes: [{ patient_name: "Kovaljova Galina", birth_date: null, lab_name: null, sample_date: "03.01.2025", rows: [row({})], notes: [] }] }));
    const opts = await loadExtraction(file);
    expect(opts).toMatchObject({ docType: "lab_results", passes: 1, rowReader: false, ocrLangs: "ces+eng" });
    expect((await opts.extractor!({ kind: "images", pages: [] })).rows[0].analyte).toBe("S_Glukóza");
  });
});

describe("values glued to their unit by OCR", () => {
  const r = (value_text: string) => row({ analyte: "Trombocyty", value_text, unit: "10^9/L", ref_text: null });
  it("accepts a whole number followed by the unit's digits", () => {
    const g = groundRow(r("303"), { source: "ocr", tokens: [tok("Trombocyty", 0), tok("30310\"", 0)] });
    expect(g.checks[0].id).toBe("grounded");
  });
  it("flags a decimal value whose comma was lost in the glued token", () => {
    const g = groundRow(r("7,25"), { source: "ocr", tokens: [tok("Trombocyty", 0), tok("72510ML", 0)] });
    expect(g.checks[0].id).toBe("grounded-digits");
  });
});

describe("quotes in tokens OCR glued together", () => {
  it("finds words inside a glued token, in order", () => {
    const tokens = ["31965", "AbantiHBclgtotalCMA", "~~", "/", "016Negat"].map((t, i) => tok(t, 0));
    const m = matchQuote("Ab anti HBc Ig total CMIA 0,16 Negat", tokens);
    expect(m.score).toBeGreaterThanOrEqual(0.7); // "Ig" read as "lg" and "CMIA" as "CMA" stay unmatched
    expect(m.tokens.map((t) => t.text)).toEqual(["AbantiHBclgtotalCMA", "016Negat"]);
  });
  it("does not accept a different test on the same page", () => {
    const tokens = "31970 Ab anti HIV 1,2 (Ig total) a Ag HIV P24 CMIA / 0,05 Negat".split(" ").map((t) => tok(t, 0));
    expect(matchQuote("Ab anti HBc Ig total CMIA 0,16 Negat", tokens).score).toBeLessThan(0.6); // no crop of the wrong line
  });
});

describe("same number in neighbouring rows", () => {
  const t = (text: string, y: number): TextToken => ({ text, page: 1, line: 0, confidence: 90, bbox: { x0: 0, y0: y, x1: 50, y1: y + 20 } });
  it("takes the value from the row of this analyte, not the row above", () => {
    const tokens = [t("B_Lymfocyt", 100), t("0,29", 100), t("0,2", 100), t("0,45", 100), t("B_Monocyty-abs.pocet", 118), t("0,29", 118), t("0,08", 118), t("1,2", 118)];
    const g = groundRow(row({ analyte: "B_Monocyty-abs.pocet", value_text: "0,29", unit: "10^9/l", ref_text: "0,08 - 1,2" }), { source: "ocr", tokens });
    expect(g.tokens[0].bbox!.y0).toBe(118);
    expect(g.checks.map((c) => c.id)).not.toContain("ref-not-grounded");
  });
});

describe("a line found by its unique words, with a misread number", () => {
  it("shows that line and asks to check the number, but not for a look-alike line", () => {
    const line = (y: number, words: string) => words.split(" ").map((w) => ({ text: w, page: 1, line: y, confidence: 80, bbox: { x0: 0, y0: y * 30, x1: 40, y1: y * 30 + 20 } }));
    const tokens = [...line(1, "31970 Ab anti HIV 1,2 (Ig total) a Ag HIV P24 CMIA / 0,05 Negat"), ...line(2, "31971 Ab anti TREPONEMA pallidum lgtotaCM / 041Negat")];
    const trep = matchQuote("Ab anti TREPONEMA pallidum Ig total CM 0,11 Negat", tokens);
    expect(trep).toMatchObject({ located: true, missingNumbers: ["011"] });
    expect(trep.tokens.every((t) => t.line === 2)).toBe(true);
    const hbc = matchQuote("Ab anti HBc Ig total CMIA 0,16 Negat", tokens);
    expect(hbc.located).toBe(false); // "HBc" is on no line: not located, no crop
  });
});

describe("no crop of another analyte's row", () => {
  it("points at the name only when one row has all words of it", async () => {
    const { locateRow } = await import("../src/verify.js");
    const t = (text: string, y: number): TextToken => ({ text, page: 1, line: y, confidence: 90, bbox: { x0: 0, y0: y * 30, x1: 50, y1: y * 30 + 20 } });
    const tokens = [t("Tc", 1), t("lymfocyty", 1), t("CD3+", 1), t("CD8+", 1), t("B", 3), t("lymfocyty", 3), t("CD19+", 3)];
    expect(locateRow(row({ analyte: "B lymfocyty CD19+" }), { source: "ocr", tokens }, [])!.y0).toBe(90);
    expect(locateRow(row({ analyte: "Poměr CD4 : CD8" }), { source: "ocr", tokens }, [])).toBeNull();
  });
  it("prefers the line with the quote's own distinctive word", () => {
    const line = (y: number, words: string) => words.split(" ").map((w) => ({ text: w, page: 1, line: y, confidence: 80 }));
    const tokens = [...line(1, "40088 Anti M2 / negativní"), ...line(2, "14892 Anti - F-aktin / negativni")];
    const m = matchQuote("Anti - F-aktin negativní", tokens);
    expect(m.tokens.every((x) => x.line === 2)).toBe(true);
  });
});
