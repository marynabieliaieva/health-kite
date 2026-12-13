import { describe, expect, it } from "vitest";
import { ultrasoundStudies } from "../src/panels.js";
import type { DashItem } from "../src/dashboard.js";

const item = (doc: number, section: string, quote: string, extra: Partial<DashItem> = {}): DashItem => ({
  date: "2025-07-31", doc, docType: "doctor_conclusion", who: "urologie", section, quote, icd10: null, drug: null, dose: null, ...extra,
});

describe("ultrasoundStudies", () => {
  it("takes the description after an USG heading, not the palpation before it or the urine after it", () => {
    const r = ultrasoundStudies([
      item(1, "finding", "Per rectum: Ingesce volná, tonus svěrače přiměřený"),
      item(1, "finding", "v dosahu prstu malý elastický benigní nebolestivý ohraničený adenom prostaty"),
      item(1, "finding", "USG: ledviny Funkčně solitární pravá ledviny s komp. hypertropfii bez dilatace lithiasy a expanze,"),
      item(1, "finding", "M. měchýř bez náplně, prostata 40g."),
      item(1, "finding", "Moč chemicky ery ++, Ph 5-6"),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].lines.map((l) => l.text)).toEqual([
      "USG: ledviny Funkčně solitární pravá ledviny s komp. hypertropfii bez dilatace lithiasy a expanze,",
      "M. měchýř bez náplně, prostata 40g.",
    ]);
    expect(r[0].organs).toEqual(["kidneys", "bladder", "prostate"]);
  });

  it("an ultrasound report counts whole; heart echo and other studies do not", () => {
    const r = ultrasoundStudies([
      item(2, "finding", "Slezina nezvětšená, podélně 83mm.", { docType: "imaging_report", who: "Ultrasonografie břicha včetně ledvin" }),
      item(2, "conclusion", "Z: vyšetřené org. DB jsou morfologicky v normě.", { docType: "imaging_report", who: "Ultrasonografie břicha včetně ledvin" }),
      item(3, "finding", "Přehledný plicní parenchym bez patol.změn.", { docType: "imaging_report", who: "RTG plic" }),
      item(4, "finding", "ECHO: EF LK 45 %, lehká mitrální regurgitace"),
    ]);
    expect(r.map((e) => e.doc)).toEqual([2]);
    expect(r[0].lines).toHaveLength(2);
  });

  it("a line copied unchanged into a later document is shown once, with the first document", () => {
    const usg = "USG břicha: Játra nezvětšená, bez ložiskových změn";
    const r = ultrasoundStudies([item(5, "finding", usg, { date: "2023-01-26" }), item(6, "finding", usg, { date: "2024-01-26" })]);
    expect(r.map((e) => e.doc)).toEqual([5]);
  });

  it("does not read 'kýlu' as lymph nodes (LU)", () => {
    const r = ultrasoundStudies([item(7, "finding", "USG břicha: nejedná se o břišní kýlu.")]);
    expect(r[0].organs).toEqual(["abdomen"]);
  });
});

describe("ultrasound printed with another study and in a gastroenterologist's report (patient 4186)", () => {
  const it2 = (date: string, doc: number, section: string, quote: string, who: string, docType = "doctor_conclusion"): DashItem =>
    ({ date, doc, docType, who, section, quote, icd10: null, drug: null, dose: null });
  const e = ultrasoundStudies([
    it2("2024-09-24", 23, "finding", "Sigmoideum: norma, vinuté s klidnými divertikly, aboralně excise 3mm ls polipku", "Koloskopické vyšetření (+ UZ břicha 26.6.2024)", "imaging_report"),
    it2("2024-09-24", 23, "finding", "při ventrálním okraji těla cystoid 10 mm", "Koloskopické vyšetření (+ UZ břicha 26.6.2024)", "imaging_report"),
    it2("2024-09-24", 23, "conclusion", "Závěr: vnitřní hemorrhoidy, divertikulosa sigmatu, excise malého polypu sigmatu", "Koloskopické vyšetření (+ UZ břicha 26.6.2024)", "imaging_report"),
    it2("2024-09-24", 23, "conclusion", "Závěr: Difuzní hepatopatie typu steatozy, v přehledném úseku bez ložisek. Cholecystolitiáza.", "Koloskopické vyšetření (+ UZ břicha 26.6.2024)", "imaging_report"),
    it2("2026-11-04", 31, "finding", "Lipodystrofie pankreatu, malý cystoid v těle pankreatu - nejspíše jen prostá cysta.", "Gastroenterologická ambulance"),
    it2("2026-11-04", 31, "conclusion", "Závěr: Difuzní hepatopatie typu steatozy, v přehledném úseku bez ložisek. Stac. cystoid při okraji těla pankreatu.", "Gastroenterologická ambulance"),
    it2("2026-11-04", 31, "conclusion", "Závěr: cysta pankreatu bez progrese", "Gastroenterologická ambulance"),
  ]);
  it("takes the abdominal ultrasound with its own date, not the bowel and not the CT", () => {
    expect(e.map((x) => [x.date, x.doc, x.lines.length])).toEqual([["2026-11-04", 31, 2], ["2024-06-26", 23, 2]]);
    expect(e[1].lines.map((l) => l.text).join(" ")).not.toMatch(/Sigmoideum|hemorrhoidy/);
    expect(e[0].lines.map((l) => l.text).join(" ")).not.toMatch(/Lipodystrofie/);
  });
});
