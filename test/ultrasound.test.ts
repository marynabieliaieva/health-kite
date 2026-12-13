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
