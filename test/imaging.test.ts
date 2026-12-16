import { describe, expect, it } from "vitest";
import { imagingStudies } from "../src/panels.js";
import type { DashItem } from "../src/dashboard.js";

const item = (doc: number, date: string, section: string, quote: string, extra: Partial<DashItem> = {}): DashItem => ({
  date, doc, docType: "imaging_report", who: "Plíce ZP", section, quote, icd10: null, drug: null, dose: null, ...extra,
});

describe("imagingStudies (X-ray, CT, MRI, densitometry)", () => {
  it("takes whole X-ray reports, «Plíce ZP» included, newest first", () => {
    const r = imagingStudies([
      item(16, "2023-08-17", "finding", "Mírná dextroskoliosa,spondylotické změny Th páteře a stp.fraktuře žeber oboustranně.", { who: "RTG - Hrudník - PA/AP projekce" }),
      item(19, "2026-11-02", "finding", "Stav po starém zhojeném traumatu 7.a 8. žebra vlevo s mírnou dislokací ad latus"),
      item(19, "2026-11-02", "conclusion", "zmnožená kresba plicní místy provázená snížením plicní transparence bazolaterálně vlevo - zánětlivé změny"),
    ]);
    expect(r.map((e) => [e.doc, e.kind, e.lines.length])).toEqual([[19, "xray", 2], [16, "xray", 1]]);
  });

  it("leaves ultrasound and endoscopy reports to their own blocks; DXA is densitometry", () => {
    const r = imagingStudies([
      item(1, "2025-01-09", "finding", "BMD hodnocené L páteře odpovídá pásmu osteoporozy (T/Z-skore -2,9/-1,9)", { who: "DXA - denzitometrie (GE Lunar)" }),
      item(2, "2025-01-30", "finding", "Prsní žláza bez ložisek", { who: "UZ obou prsů" }),
      item(3, "2026-04-21", "finding", "Hluboký žilní systém volný", { who: "Sono žil DKK s DD" }),
      item(4, "2024-09-24", "conclusion", "Normální nález na tlustém střevě", { who: "Koloskopické vyšetření (+ UZ břicha 26.6.2024)" }),
    ]);
    expect(r.map((e) => [e.doc, e.kind])).toEqual([[1, "dxa"]]);
  });

  it("takes each study quoted in another doctor's report, dated as written; not other lines, not a quote of a report it has", () => {
    const n = { docType: "doctor_conclusion", who: "neurologie" };
    const r = imagingStudies([
      item(15, "2025-01-09", "conclusion", "Souhrnně: Pásmo osteoporozy dle kriterií WHO v oblasti L páteře", { who: "DXA - denzitometrie (GE Lunar)" }),
      item(32, "2026-10-07", "finding", "Rtg kolen.kl. (11/24): Gonartroza dx. 2.st., sin. až 3.st.", n),
      item(32, "2026-10-07", "finding", "Rtg LSp (6/25): Sinskolioza, lordoza oploštělá, osteoporoza", n),
      item(32, "2026-10-07", "finding", "DXA (1/25): Prokazujeme pásmo osteoporozy v oblasti L páteře (T-score -2.9)", n),
      item(32, "2026-10-07", "finding", "Reflexy symetrické", n),
    ]);
    expect(r.map((e) => [e.date, e.kind, e.study])).toEqual([
      ["2025-06", "xray", "Rtg LSp (6/25)"], ["2025-01-09", "dxa", "DXA - denzitometrie (GE Lunar)"], ["2024-11", "xray", "Rtg kolen.kl. (11/24)"],
    ]);
  });
});
