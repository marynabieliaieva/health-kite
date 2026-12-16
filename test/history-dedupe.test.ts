import { describe, expect, it } from "vitest";
import { anamnesisNoise, diagnosisNoise, historyByDocument, historyGroups, historyList, sameStatement, statementWords } from "../src/panels.js";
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

describe("anamnesis as one list", () => {
  it("is not split by doctor, keeps the earliest of similar records with its document, newest first", () => {
    const list = historyList([
      row("2026-11-26", "Urol.vyš.(9/25): Objemná hydrokéla, ery bez urol. nálezu. Následně operace hydrokély v 11/25", "dr A", "anamnesis"),
      row("2026-05-28", "Urol.vyš.(9/25): Objemná hydrokéla, ery bez urol. nálezu", "dr A", "anamnesis"),
      row("2024-01-26", "Chronická renální insuf., nejasné etiol., jistě chronické, v.s. na podkladě vask. nefrosklerosy, kat. G2-3", "dr B", "anamnesis"),
      row("2022-08-12", "Chronická renální insuf. v.s. na podkladě vask. nefrosklerosy, kat. G2-3 Krea 120 umol/l", "dr C", "anamnesis"),
      row("2022-04-25", "Léčil se se srdcem na Ukrajině, více neví", null, "anamnesis"),
    ], "anamnesis", {});
    expect(list.map((e) => e.date)).toEqual(["2026-05-28", "2022-08-12", "2022-04-25"]);
    expect(list.every((e) => typeof e.doc === "number")).toBe(true);
  });
});

describe("anamnesis without drug lists, pending reports and doctor contacts", () => {
  it("leaves them out", () => {
    for (const q of ["FA: Furon, Xarelto, Concor, Verospiron, Prestarium.", "Farmaka: 9-10/24 Thiogamma tbl. bez úlevy;", "Glucophage 750mg XR 0-0-1",
      "Letrox 100ug 1-0-0 dlouhodobě stabilní dávka", "Byl vyšetřen na urologii, zprávu přinese.", "Byla na denzitometrii, výsledek zatím neví.", "Ambulantní urolog: dr.Stolz"])
      expect(anamnesisNoise(q), q).toBe(true);
  });
  it("keeps the history itself", () => {
    for (const q of ["Odeslán PL (MUDr Šonka) k nefrologickému vyšetření pro sníženou funkci ledvin (v 5/22 S-kreat. 141, 145)", "Alergie:neg.",
      "Byla upravena medikace kardiologem (vysazena diuretika)", "Lyricu tolerovala do dávky 2x150mg, zdálo se, že přináší částečný efekt", "Prestarium 5 mg nyní nebere", "Prestarium 5 mg nyní nebere (ale v poslední prop. zprávě z Bulovky uvedeno 5 mg 1-0-0)",
      "OA: onemocnění srdce, CHRI,", "Chron. FIS, stp. opak KV"])
      expect(anamnesisNoise(q), q).toBe(false);
  });
  it("is applied to the anamnesis list", () => {
    const list = historyList([row("2025-07-31", "FA: Furon, Xarelto", null, "anamnesis"), row("2025-07-31", "Chron. FIS, stp. opak KV", null, "anamnesis")], "anamnesis", {});
    expect(list.map((e) => e.text)).toEqual(["Chron. FIS, stp. opak KV"]);
  });
});

describe("diagnoses as one list", () => {
  it("keeps the earliest of similar diagnoses across doctors, but not ones with different ICD-10 codes", () => {
    const r = (date: string, quote: string, doctor: string, icd: string | null = null) => ({ ...row(date, quote, doctor, "diagnosis"), icd10: icd });
    const list = historyList([
      r("2026-03-19", "Dilat. kardiomyopatie vs toxonutriční (alkohol), SKG (2022, FNB) - snad bez PCI", "dr A"),
      r("2024-05-06", "Dilat. kardiomyopatie vs toxonutriční (alkohol)", "dr B"),
      r("2025-01-01", "Diabetes mellitus 2. typu na PAD", "dr C", "E11.9"),
      r("2023-01-01", "Diabetes mellitus 2. typu na PAD s komplikacemi", "dr D", "E11.4"),
    ], "diagnosis", {});
    expect(list.map((e) => e.date)).toEqual(["2025-01-01", "2024-05-06", "2023-01-01"]);
  });
});

describe("a later similar diagnosis that adds details", () => {
  it("is shown too: the doctor's finding and new measurements are not lost", () => {
    const list = historyList([
      row("2024-11-20", "Jaterní leze dle dok k vyšetření", "dr G"),
      row("2025-01-07", "Jaterní leze dle dok k vyšetření, zde bez patologie v JT a bez nálezu specifické hepatopatie", "dr G"),
      row("2024-05-06", "Dilat. kardiomyopatie vs toxonutriční (alkohol)", "dr K"),
      row("2026-03-19", "Dilat. kardiomyopatie vs toxonutriční (alkohol), SKG (2022, FNB) - snad bez PCI, EF LK 30-40...45-50%, t.č. KP komp.", "dr K"),
      row("2026-09-29", "Dilat. kardiomyopatie vs toxonutriční (alkohol), SKG (2022, FNB) - snad bez PCI, EF LK 30-40...45-50%, t.č. KP komp.", "dr K"),
    ], "diagnosis", {});
    expect(list.map((e) => e.date)).toEqual(["2026-03-19", "2025-01-07", "2024-11-20", "2024-05-06"]);
  });
});

describe("diagnoses without paperwork", () => {
  it("leaves out lab orders, billed procedures, the insurer and referral forms, keeps diagnoses and bare codes", () => {
    for (const q of ["Laboratorní žádanka NEFR32403 *ODESLÁNO* Dg.:N189, Moč spontánní", "Výkony (Ambulantní): 18021 (N189)", "Plátce : 111 Diagnoza: N189",
      "Poukaz na vyšetření: DG: E89.0", "Provedené výkony: DG:D21.2"]) expect(diagnosisNoise(q), q).toBe(true);
    for (const q of ["Základní dg.: N430", "Hydrokéla vpravo", "Chronická srdeční insuff. NYHA II-III po léčbě zlepšená", "Diagnóza: K30 - Funkční dyspepsie"])
      expect(diagnosisNoise(q), q).toBe(false);
  });
});

describe("anamnesis and diagnoses joined by document", () => {
  it("statements of one document make one entry, in their order", () => {
    const a = { ...row("2026-01-08", "Art.hypertenze", "dr A"), document_id: 900 };
    const b = { ...row("2026-01-08", "Lehká trikuspidální insuficience", "dr A"), document_id: 900 };
    const c = { ...row("2025-07-31", "Chron. FIS, stp. opak KV", "dr B"), document_id: 901 };
    const list = historyByDocument([a, b, c], "diagnosis", {});
    expect(list.map((d) => [d.doc, d.lines.map((l) => l.text)])).toEqual([
      [900, ["Art.hypertenze", "Lehká trikuspidální insuficience"]],
      [901, ["Chron. FIS, stp. opak KV"]],
    ]);
  });
});
