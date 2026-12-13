import { describe, expect, it } from "vitest";
import { fullDate, procedures } from "../src/procedures.js";

const it_ = (date: string, doc: number, section: string, quote: string, who = "Kardiologie") => ({ date, doc, who, section, quote });

describe("operations and procedures", () => {
  it("reads a full date written in several ways", () => {
    expect(fullDate("SKG s nevýznamným nálezem 24/4/2022")).toBe("2022-04-24");
    expect(fullDate("Datum operace: 06.01.26 12:45")).toBe("2026-01-06");
    expect(fullDate("reEKV NNH 10/22")).toBeNull();
  });

  const items = [
    it_("2022-04-25", 1, "finding", "Vstupně na EKG flutter síní, provedena akutní SKG"),
    it_("2022-04-25", 1, "finding", "RIA, RC zcela nevýznamné okrajové nerovnosti"),
    it_("2022-05-19", 2, "recommendation", "EKV 30/5/ na kardiologii na Bulovce dle plánu."),
    it_("2022-05-19", 2, "recommendation", "nabídnuta možnost katetrizační izolace plicních žil (ablace)"),
    it_("2022-05-19", 2, "anamnesis", "DKMP v.s., SKG s nevýznamným nálezem 24/4/2022 (Bulovka)"),
    it_("2022-05-30", 3, "finding", "V krátké anastezii byl výbojem nastolen sinus.rytmus, který trvá."),
    it_("2022-05-30", 3, "conclusion", "St.p. úspěšné EKV 30.5.2022"),
    it_("2022-06-01", 4, "diagnosis", "FiS - EKV 30/5/2022 (Bulovka) - časná recidiva (do 48 hod.)"),
    it_("2023-11-16", 5, "finding", "Operace: katarakta", "oftalmologie"),
    it_("2023-11-16", 5, "finding", "Oko: levé", "oftalmologie"),
    it_("2023-11-16", 5, "finding", "Průběh operace: bez komplikací", "oftalmologie"),
    it_("2025-11-12", 6, "recommendation", "Pac. zvažuje operaci hydrokély"),
    it_("2026-01-08", 7, "finding", "Datum operace: 06.01.26 12:45", "urologie"),
    it_("2026-01-08", 7, "finding", "Operační výkon: Plastika hydrocele l.dx", "urologie"),
    it_("2026-01-08", 7, "finding", "Po výkonu pacient na standardní oddělení, kde pooperační průběh v pořádku.", "urologie"),
    it_("2026-03-19", 8, "diagnosis", "St.p. oper. hydrokély 2/2025"),
  ];
  const p = procedures(items);

  it("lists only what was done, newest first, one entry per procedure", () => {
    expect(p.map((x) => `${x.date} ${x.kind}`)).toEqual(["2026-01-06 surgery", "2023-11-16 cataract", "2022-05-30 cardioversion", "2022-04-24 coronarography"]);
  });
  it("keeps the result written in the report and in later documents", () => {
    expect(p[1].lines.map((l) => l.text)).toContain("Průběh operace: bez komplikací");
    expect(p[2].lines.map((l) => l.text)).toContain("FiS - EKV 30/5/2022 (Bulovka) - časná recidiva (do 48 hod.)");
    expect(p[3].lines.map((l) => l.text)).toContain("RIA, RC zcela nevýznamné okrajové nerovnosti");
    expect(p[3].date_from_doc).toBe(false);
  });
});

describe("procedures written only in the history and the visit notes (patient 4186)", () => {
  const items = [
    it_("2024-09-24", 23, "conclusion", "Závěr: vnitřní hemorrhoidy, divertikulosa sigmatu, excise malého polypu sigmatu", "Koloskopické vyšetření"),
    it_("2024-09-24", 23, "conclusion", "Závěr: Difuzní hepatopatie typu steatozy", "Koloskopické vyšetření"),
    it_("2024-11-07", 5, "complaint", "6/24 přichází pro obstipaci, dle popisu od HYE cum AT v 2018, užívá Guttalax a čípky, koloskopována nebyla.", "gastro"),
    it_("2024-11-07", 5, "finding", "Závěr: vnitřní hemorrhoidy, divertikulosa sigmatu, excise malého polypu sigmatu", "gastro"),
    it_("2024-11-07", 5, "anamnesis", "OA: operace - HYE cum AT 2018, strumektomie 2020, op. varixů", "gastro"),
    it_("2025-05-05", 16, "anamnesis", "Hypotyreoza, st. po TTE pro strumu 2022, FNAB benigni", "diabetologie"),
    it_("2025-05-28", 29, "recommendation", "v plánu viskosuplementace Hyalone i.a. v LA, manip.", "ortopedie"),
    it_("2026-06-24", 26, "complaint", "Pac. s bolestí P i L kolena. Po viskosuplementaci zlepšení.", "ortopedie"),
    it_("2026-06-24", 26, "medication", "Quickclean i.a. v LA, manip.", "ortopedie"),
    it_("2026-10-07", 32, "anamnesis", "V 5/26 absolvovala sérii infuzí s Thioctacidem", "neurologie"),
    it_("2026-10-07", 32, "anamnesis", "Echo – TTE 24/3/2023 : Přístroj VIVID", "neurologie"),
    it_("2026-10-07", 32, "anamnesis", "OA: jinak bez chorob, operace 0", "neurologie"),
  ];
  const p = procedures(items);
  const when = (x: { date: string; before: string | null }) => x.date || `до ${x.before}`;
  it("finds the colonoscopy once, the knee injections, the infusions and the operations from the history", () => {
    expect(p.map((x) => `${when(x)} ${x.kind}`)).toEqual([
      "2026-06-24 joint_injection", "до 2026-06-24 joint_injection", "2026-05 infusions",
      "2024-09-24 colonoscopy", "2020 thyroidectomy", "2018 hysterectomy",
    ]);
  });
  it("keeps the colonoscopy's own conclusion, not that of the ultrasound done with it", () => {
    const c = p.find((x) => x.kind === "colonoscopy")!;
    expect(c.lines.map((l) => l.text)).not.toContain("Závěr: Difuzní hepatopatie typu steatozy");
    expect(c.docs).toEqual([23, 5]);
  });
});
