import { describe, expect, it } from "vitest";
import { historyGroups, sameStatement, statementWords } from "../src/panels.js";
import type { ItemRow } from "../src/store.js";

let id = 0;
const row = (date: string, quote: string, doctor: string | null, section = "diagnosis"): ItemRow =>
  ({ document_id: ++id, doc_date: date, section, quote, doctor_name: doctor, doctor_specialty: "x", institution: "y", study_type: null, icd10: null } as unknown as ItemRow);
const shown = (g: ReturnType<typeof historyGroups>) => g.flatMap((x) => x.entries.map((e) => e.text));

describe("diagnoses and anamnesis without repeats", () => {
  it("the same diagnosis that differs only in a value is shown once, at its first record", () => {
    const g = historyGroups([
      row("2026-01-12", "Diabetes 2. typu, intolerance metforminu, na th. gliptinem - kompenzace v cíli, HbA1c 47 mmol/mol", "A"),
      row("2026-03-16", "Diabetes 2. typu, intolerance metforminu, na th. gliptinem - kompenzace v cíli, HbA1c 48 mmol/mol", "A"),
      row("2026-07-01", "Diabetes 2. typu, intolerance metforminu, na th. gliptinem - kompenzace v cíli, HbA1c 49 mmol/mol", "B"),
    ], "diagnosis", {}, true);
    expect(shown(g)).toEqual(["Diabetes 2. typu, intolerance metforminu, na th. gliptinem - kompenzace v cíli, HbA1c 47 mmol/mol"]);
  });

  it("anamnesis: a repeat is shown once with the latest date, also across doctors", () => {
    const g = historyGroups([
      row("2025-05-29", "Byla upravena medikace kardiologem (vysazena diuretika)", "A", "anamnesis"),
      row("2026-11-26", "Byla upravena medikace kardiologem", "B", "anamnesis"),
    ], "anamnesis", {});
    expect(g.map((x) => [x.doctor, x.entries.map((e) => e.date)])).toEqual([["B", ["2026-11-26"]]]);
  });

  it("a line that says something more is kept (three or more new words)", () => {
    const g = historyGroups([
      row("2026-01-12", "Osteoporóza dle DXA -2,9 BMD L páteř", "A"),
      row("2026-03-16", "Osteoporóza dle DXA -2,9 BMD L páteř, KI bisfosfonátů pro zuby", "A"),
    ], "diagnosis", {}, true);
    expect(shown(g)).toHaveLength(2);
  });

  it("different diagnoses and short lines are not merged", () => {
    expect(shown(historyGroups([
      row("2023-02-17", "Základní dg.: E119", "A"), row("2026-10-14", "Základní dg.: E079", "A"),
      row("2023-02-17", "Obezita", "A"), row("2024-11-07", "Steatoza jater", "B"),
    ], "diagnosis", {}, true))).toHaveLength(4);
  });

  it("word sets ignore accents, numbers and short words", () => {
    expect([...statementWords("HbA1c 49 mmol/mol, kompenzace v cíli")].sort()).toEqual(["cili", "hba1c", "kompenzace", "mmol", "mol"]);
    expect(sameStatement(statementWords("a b"), statementWords("a b"))).toBe(false); // too short: only identical text counts
  });
});
