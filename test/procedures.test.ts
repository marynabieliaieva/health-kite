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
