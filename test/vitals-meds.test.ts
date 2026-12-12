import { describe, expect, it } from "vitest";
import { currentMedications, vitalsFromItems } from "../src/panels.js";
import type { DashItem } from "../src/dashboard.js";

const item = (date: string, doc: number, section: string, quote: string, drug: string | null = null, dose: string | null = null): DashItem =>
  ({ date, doc, docType: "doctor_conclusion", who: "dr", section, quote, icd10: null, drug, dose });

describe("blood pressure, height, weight, BMI", () => {
  it("reads the usual Czech examination lines, newest first", () => {
    const rows = vitalsFromItems([
      item("2023-06-29", 5, "finding", "Přítomný stav: Tlak : 100/73 mm Hg, Puls: 88 bpm, Výška: 180,0 cm, Váha: 85,0 kg, BMI: 26,23"),
      item("2021-11-04", 13, "finding", "výška 173 cm, váha 55 kg, TK 108/71 mmHg, P 72/min"),
      item("2015-05-07", 12, "finding", "TK: ~93/63 P: ~ 78 výška: ~173 váha: ~53kg"),
    ]);
    expect(rows.map((r) => r.date)).toEqual(["2023-06-29", "2021-11-04", "2015-05-07"]);
    expect(rows[0]).toMatchObject({ bp: "100/73", pulse: 88, height: 180, weight: 85, bmi: 26.23, bmi_calc: false });
    expect(rows[1]).toMatchObject({ bp: "108/71", pulse: 72, height: 173, weight: 55, bmi: 18.4, bmi_calc: true });
    expect(rows[2]).toMatchObject({ bp: "93/63", pulse: 78, height: 173, weight: 53 });
  });
  it("ignores lines that only look like it", () => {
    expect(vitalsFromItems([
      item("2023-01-26", 1, "finding", "Prostata - zvětšená s mikrokalcifikacemi, hmotnosti cca 55 gr"),
      item("2026-02-04", 2, "finding", "osteochondroza C7, výška těl přiměřená"),
    ])).toEqual([]);
  });
  it("takes the height from the nearest examination when one prints only the weight", () => {
    const rows = vitalsFromItems([item("2024-01-01", 1, "finding", "Výška 170 cm"), item("2024-06-01", 2, "finding", "váha 85 kg")]);
    expect(rows[0]).toMatchObject({ weight: 85, height: 170, height_borrowed: true, bmi: 29.4, bmi_calc: true });
  });
});

describe("current drug scheme", () => {
  it("lists the drugs of the latest medication list with their doses and the previous dose", () => {
    const m = currentMedications([
      item("2026-01-12", 10, "medication", "Letrox 100ug 1-0-0 - snížit na 75", "Letrox", "75 ug 1-0-0"),
      item("2026-01-12", 10, "medication", "Caltrate 500/1000mg", "Caltrate", "500/1000mg 1-0-0"),
      item("2026-10-14", 19, "medication", "Letrox 100 ug 1-0-0", "Letrox", "100 ug 1-0-0"),
      item("2026-10-14", 19, "medication", "ATORIS 10MG TBL", "ATORIS", "10MG 1-0-0"),
      item("2026-10-14", 19, "medication", "FA: trvale pouze vitamíny", null, null),
    ]);
    expect(m.as_of).toBe("2026-10-14");
    expect(m.current.map((d) => [d.drug, d.dose])).toEqual([["Atoris", "10 mg 1-0-0"], ["Letrox", "100 ug 1-0-0"]]);
    expect(m.current[1].prev_dose).toEqual({ dose: "75 ug 1-0-0", date: "2026-01-12" });
    expect(m.earlier.map((d) => d.drug)).toEqual(["Caltrate"]);
  });
  it("is empty without a medication list", () => {
    expect(currentMedications([item("2026-01-01", 1, "finding", "x")])).toEqual({ as_of: null, doc: null, current: [], earlier: [] });
  });
});
