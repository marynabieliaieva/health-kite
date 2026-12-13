import { describe, expect, it } from "vitest";
import { cardioStudies, currentMedications, splitDrugLines, vitalsFromItems } from "../src/panels.js";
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
  it("does not take a past visit told in the anamnesis as a measurement on the document's date", () => {
    const rows = vitalsFromItems([
      item("2024-11-20", 48, "anamnesis", "Obj: bez ikteru, váha 88kg, TK 95/70, puls 94, cor akce lehce nepravidelná"),
      item("2024-11-20", 48, "finding", "Obj: váha 87 kg, bez ikteru, TK 110/80"),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ bp: "110/80", pulse: null, weight: 87 });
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
  it("reads lines without labels or units, a pressure range and «Tep»", () => {
    const rows = vitalsFromItems([
      item("2026-01-08", 1, "finding", "91kg 183cm TK 94/69 Tep 77 Teplota 36,4°C"),
      item("2025-04-28", 2, "finding", "Výška 187 váha 92"),
      item("2022-05-19", 3, "finding", "Tlak : 99/67 mm Hg, Puls: 71 bpm. 187 cm 82 kg"),
      item("2022-07-22", 4, "finding", "Tlak : 85-90/55-60 manuálně na obou HK mm Hg, Puls: 72 bpm, Výška: 187,0 cm, Váha: 78,0 kg"),
    ]);
    expect(rows[0]).toMatchObject({ bp: "94/69", pulse: 77, height: 183, weight: 91 });
    expect(rows[1]).toMatchObject({ height: 187, weight: 92 });
    expect(rows[2]).toMatchObject({ bp: "85-90/55-60", pulse: 72, height: 187, weight: 78 });
    expect(rows[3]).toMatchObject({ bp: "99/67", pulse: 71, height: 187, weight: 82 });
  });
  it("does not take a lone «120 cm» or a flow speed for height", () => {
    expect(vitalsFromItems([item("2024-01-01", 1, "finding", "Vmax 120 cm/s, 80 kg nádor? ne")])[0]?.height ?? null).toBeNull();
    expect(vitalsFromItems([item("2024-01-01", 1, "finding", "jizva délky 120 cm")])).toEqual([]);
  });
  it("uses the height set in the database by period and recomputes BMI from it", () => {
    const known = [{ from: "0000-01-01", cm: 187 }, { from: "2025-01-01", cm: 186 }];
    const rows = vitalsFromItems([
      item("2025-05-29", 1, "finding", "Tlak : 118/81 mm Hg, Výška: 180,0 cm, Váha: 85,0 kg, BMI: 26,23"),
      item("2024-01-26", 2, "finding", "Výška: 187,0 cm, Váha: 86,0 kg, BMI: 24,6"),
      item("2023-01-01", 3, "finding", "TK 120/80"),
    ], known);
    expect(rows[0]).toMatchObject({ height: 186, height_set: true, weight: 85, bmi: 24.6, bmi_calc: true });
    expect(rows[1]).toMatchObject({ height: 187, height_set: true, bmi: 24.6, bmi_calc: true });
    expect(rows[2]).toMatchObject({ height: 187, weight: null, bmi: null });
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
  it("keeps the latest LIST as the scheme when a later document copies one drug of an old list (patient 4186)", () => {
    const m = currentMedications([
      item("2025-02-03", 7, "recommendation", "Zkusíme změnu medikace. Glucophage vysadit."),
      item("2025-02-03", 7, "medication", "Nově: Maysiglu (sitagliptin) 100mg 1-0-0", "Maysiglu (sitagliptin)", "100mg 1-0-0"),
      item("2026-10-14", 19, "medication", "Maysiglu/sitagliptin 100mg 1-0-0", "Maysiglu/sitagliptin", "100mg 1-0-0"),
      item("2026-10-14", 19, "medication", "Caltrate vysadila - netoleruje. Lze užívat Calcium (vápník) 1 tbl/den 500mg.", "Calcium (vápník)", "1 tbl/den 500mg"),
      item("2026-10-14", 19, "medication", "Pregabalin 75mg 2-0-3, Sorvasta 20mg 1-0-0", "Sorvasta", "20mg 1-0-0"),
      item("2026-11-04", 31, "anamnesis", "FA: Thyroxin, Glucophage 500 1x1, hypolidemika"),
      item("2026-11-04", 31, "medication", "Glucophage 500 1x1", "Glucophage", "500 1x1"),
    ]);
    expect(m.as_of).toBe("2026-10-14");
    expect(m.doc).toBe(19);
    expect(m.current.map((d) => d.drug)).toEqual(["Calcium (vápník)", "Maysiglu/sitagliptin", "Pregabalin", "Sorvasta"]);
    expect(m.current.find((d) => d.drug === "Pregabalin")).toMatchObject({ dose: "75mg 2-0-3", quote: "Pregabalin 75mg 2-0-3" });
    expect(m.later).toEqual([{ drug: "Glucophage", dose: "500 1x1", date: "2026-11-04", doc: 31, who: "dr",
      stopped: { date: "2025-02-03", doc: 7, quote: "Zkusíme změnu medikace. Glucophage vysadit." } }]);
    // "Caltrate vysadila … Calcium" stops Caltrate, not Calcium; Glucophage is not in «earlier» twice
    expect(m.earlier.map((d) => d.drug)).toEqual([]);
  });
  it("splits a line of drugs with doses, and leaves a sentence alone", () => {
    const [a, b] = splitDrugLines([item("2026-10-14", 19, "medication", "Pregabalin 75mg 2-0-3, Sorvasta 20mg 1-0-0", "Sorvasta", "20mg 1-0-0")]).slice(0, 2);
    expect(a.drug).toBe("Sorvasta");
    expect(b).toMatchObject({ drug: "Pregabalin", dose: "75mg 2-0-3", quote: "Pregabalin 75mg 2-0-3" });
    expect(splitDrugLines([item("2023-02-17", 14, "medication", "ostatní medikace: Letrox 100, Rosucard 10, Detralex", "Letrox", "100")])).toHaveLength(1);
    expect(splitDrugLines([item("2026-01-12", 10, "medication", "Letrox 100ug 1-0-0 - snížit na 75 ug 1-0-0", "Letrox", "75 ug 1-0-0")])).toHaveLength(1);
  });
  it("shows how the patient really takes a drug and leaves out what she does not take (set by hand)", () => {
    const m = currentMedications([
      item("2026-10-14", 19, "medication", "Pregabalin 75mg 2-0-3, Sorvasta 20mg 1-0-0", "Sorvasta", "20mg 1-0-0"),
      item("2026-10-14", 19, "medication", "Magnosolv 1 sáč./den nově", "Magnosolv", "1 sáč./den"),
    ], [
      { key: "pregabalin", drug: "Pregabalin", dose: "75mg 0-0-1", not_taking: false, note: null },
      { key: "magnosolv", drug: "Magnosolv", dose: null, not_taking: true, note: "плохо переносит, бросила" },
    ]);
    expect(m.current.map((d) => d.drug)).toEqual(["Pregabalin", "Sorvasta"]);
    expect(m.current[0]).toMatchObject({ dose: "75mg 2-0-3", actual: { dose: "75mg 0-0-1", note: null } });
    expect(m.current[1].actual).toBeNull();
    expect(m.not_taking).toEqual([{ drug: "Magnosolv", dose: "1 sáč./den", note: "плохо переносит, бросила", last: "2026-10-14", doc: 19 }]);
  });
  it("adds the drugs marked by hand as taken that the latest list does not have", () => {
    const m = currentMedications([
      item("2026-10-07", 32, "medication", "Spánek: Zolpidem 1 tbl.", "Zolpidem", "1 tbl."),
      item("2026-10-14", 19, "medication", "Letrox 100 ug 1-0-0", "Letrox", "100 ug 1-0-0"),
      item("2026-10-14", 19, "medication", "Pregabalin 75mg 2-0-3, Sorvasta 20mg 1-0-0", "Sorvasta", "20mg 1-0-0"),
    ], [
      { key: "zolpidem", drug: "Zolpidem", dose: "1/2 tbl", not_taking: false, note: null },
      { key: "guttalax", drug: "Guttalax", dose: null, not_taking: false, note: null },
      { key: "letrox", drug: "Letrox", dose: null, not_taking: true, note: null },
    ]);
    expect(m.by_hand).toEqual([
      { drug: "Guttalax", dose: null, note: null, seen: null },
      { drug: "Zolpidem", dose: "1/2 tbl", note: null, seen: { dose: "1 tbl.", date: "2026-10-07", doc: 32 } },
    ]);
    expect(m.not_taking.map((d) => d.drug)).toEqual(["Letrox"]);
  });
  it("moves a later drug marked by hand as not taken out of «check whether she takes it»", () => {
    const m = currentMedications([
      item("2026-10-14", 19, "medication", "Letrox 100 ug 1-0-0", "Letrox", "100 ug 1-0-0"),
      item("2026-10-14", 19, "medication", "Maysiglu/sitagliptin 100mg 1-0-0", "Maysiglu/sitagliptin", "100mg 1-0-0"),
      item("2026-11-04", 31, "medication", "Glucophage 500 1x1", "Glucophage", "500 1x1"),
    ], [{ key: "glucophage", drug: "Glucophage", dose: null, not_taking: true, note: "не подошёл, заменили на Maysiglu" }]);
    expect(m.later).toEqual([]);
    expect(m.not_taking).toEqual([{ drug: "Glucophage", dose: "500 1x1", note: "не подошёл, заменили на Maysiglu", last: "2026-11-04", doc: 31 }]);
  });
  it("is empty without a medication list", () => {
    expect(currentMedications([item("2026-01-01", 1, "finding", "x")])).toEqual({ as_of: null, doc: null, current: [], earlier: [], later: [], not_taking: [], by_hand: [] });
  });
});

describe("heart examinations: ECG, echo, Holter", () => {
  it("sorts the lines into ECG / Holter / ABPM / echo per document, newest first, and leaves out copied text", () => {
    const e = cardioStudies([
      item("2022-05-19", 1, "finding", "EKG: FiS, AS irreg., osa doleva -18 °, QRS 96 ms"),
      item("2022-05-19", 1, "finding", "Poruchy kinetiky: 0 EFLK 30 %, MAPSE septálně 4 mm"),
      item("2022-05-19", 1, "conclusion", "Není perikardiální výpotek."),
      item("2024-01-26", 2, "finding", "ABPM: Přes den - průměr 109/74"),
      item("2024-01-26", 2, "finding", "Z: Přes den ideální hodnoty TK"),
      item("2024-01-26", 2, "finding", "Průměrná srdeční frekvence(TF) byla 88/min"),
      item("2024-01-26", 2, "finding", "Jinak bez ektopie a bez dysrytmie."),
      item("2024-01-26", 2, "conclusion", "Není perikardiální výpotek."),
      item("2024-01-26", 2, "recommendation", "kontrola + TTE za 6 měsíců, předem Holter-EKG"),
    ]);
    expect(e.map((x) => `${x.date} ${x.kind} ${x.lines.length}`)).toEqual([
      "2024-01-26 holter 2", "2024-01-26 abpm 2", "2022-05-19 ecg 1", "2022-05-19 echo 2",
    ]);
    expect(e[3].lines.map((l) => l.text)).toContain("Není perikardiální výpotek.");
  });
  it("does not take a thyroidectomy (TTE) or a catheterization for an echo", () => {
    expect(cardioStudies([
      item("2024-05-07", 1, "finding", "Závěr: St.p TTE zbytky 0, uzliny 0"),
      item("2022-04-25", 2, "finding", "LVG- LK je výrazně dilatovaná, remodelovaná, těžké poruchy kinetiky stěn LK"),
      item("2023-01-01", 3, "anamnesis", "HFrEF (dg. 4/2022), EFLK 30 %"),
    ])).toEqual([]);
  });
});
