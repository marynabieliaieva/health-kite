import { describe, expect, it } from "vitest";
import { findAnalyte } from "../src/analytes.js";
import { buildDashboardData } from "../src/dashboard.js";
import { beforeAfter, buildCourses, findDrug } from "../src/medications.js";
import { buildReviewInput } from "../src/review.js";
import { openStore } from "../src/store.js";

const med = (date: string, drug: string, dose: string | null, doc: number) => ({
  date, doc, who: "ендокринолог", section: "medication", quote: `${drug} ${dose ?? ""}`.trim(), drug, dose,
});

describe("drug catalog", () => {
  it("recognizes generic names, brands and Ukrainian spellings", () => {
    expect(findDrug("Еутирокс 50 мкг")?.id).toBe("levothyroxine");
    expect(findDrug("L-тироксин")?.id).toBe("levothyroxine");
    expect(findDrug("Сорбіфер Дурулес")?.id).toBe("iron");
    expect(findDrug("Метформін 500 мг")?.id).toBe("metformin");
    expect(findDrug("Аторвастатин 20 мг")?.targets).toContain("ldl");
    expect(findDrug("Бісопролол 5 мг")).toBeNull();
  });
  it("finds Ukrainian analyte names", () => {
    expect(findAnalyte("Гемоглобін")?.id).toBe("hgb");
    expect(findAnalyte("Тригліцериди")?.id).toBe("tg");
    expect(findAnalyte("Лімфоцити")?.id).toBe("lymph_pct");
  });
});

describe("courses", () => {
  it("groups prescriptions of one drug into a course with dose changes in date order", () => {
    const courses = buildCourses([
      med("2026-06-20", "Левотироксин", "50 мкг", 8),
      med("2025-12-20", "Еутирокс", "25 мкг", 6),
      med("2025-05-02", "Бісопролол", "5 мг", 3),
      { date: "2025-12-20", doc: 6, who: null, section: "diagnosis", quote: "Гіпотиреоз", drug: null, dose: null },
    ]);
    expect(courses.map((c) => c.id)).toEqual(["drug:бісопролол", "levothyroxine"]);
    const levo = courses[1];
    expect(levo.events.map((e) => [e.date, e.dose])).toEqual([["2025-12-20", "25 мкг"], ["2026-06-20", "50 мкг"]]);
    expect(courses[0].targets).toEqual([]); // not in the catalog: no automatic pairing
  });

  it("gives the last value before the first prescription and all values after it", () => {
    const courses = buildCourses([med("2025-12-20", "Левотироксин", "25 мкг", 6)]);
    const links = beforeAfter(courses, [
      { key: "tsh|", analyte_id: "tsh", points: [
        { date: "2025-04-22", text: "3,4", out: null },
        { date: "2025-12-05", text: "4,6", out: "high" },
        { date: "2026-11-12", text: "5,3", out: "high" },
      ] },
      { key: "alt|u/l", analyte_id: "alt", points: [{ date: "2026-11-12", text: "19", out: null }] },
    ]);
    const tsh = links.find((l) => l.series === "tsh|")!;
    expect(tsh).toMatchObject({ expected: true, first_prescribed: "2025-12-20", before: { date: "2025-12-05", text: "4,6" } });
    expect(tsh.after.map((p) => p.text)).toEqual(["5,3"]);
    const alt = links.find((l) => l.series === "alt|u/l")!;
    expect(alt.expected).toBe(false); // available for manual comparison, not presented as related
    expect(alt.before).toBeNull();
  });
});

describe("drugs of one group replace each other", () => {
  const mk = (date: string, quote: string, drug: string, doc: number) => ({ date, doc, who: null, section: "medication", quote, drug, dose: null });

  it("ends metformin where sitagliptin starts, and splits the analyses into during / after", () => {
    const courses = buildCourses([
      mk("2023-02-17", "nově Glucophage XR 750mg 0-0-1", "Glucophage XR", 1),
      mk("2024-09-23", "dia medikace - Glucophage XR 750mg 0-0-1", "Glucophage XR", 2),
      mk("2025-02-03", "Recepty: MAYSIGLU 100MG TBL FLM 98 1-0-0", "MAYSIGLU", 3),
      mk("2026-01-12", "Maysiglu/sitagliptin 100mg 1-0-0", "Maysiglu/sitagliptin", 4),
    ]);
    expect(courses.map((c) => c.id)).toEqual(["metformin", "sitagliptin"]); // one course per substance
    expect(courses[0]).toMatchObject({ group: "glucose", end: "2025-02-03", replaced_by: { id: "sitagliptin", name: "Ситаглиптин" } });
    expect(courses[1].end).toBeNull();
    const [met] = beforeAfter(courses, [{ key: "hba1c|mmol/mol", analyte_id: "hba1c", points: [
      { date: "2023-01-16", text: "49", out: "high" },
      { date: "2025-01-27", text: "46,9", out: "high" },
      { date: "2026-03-10", text: "48", out: "high" },
    ] }]);
    expect(met.before?.text).toBe("49");
    expect(met.during.map((p) => p.text)).toEqual(["46,9"]);
    expect(met.after_end.map((p) => p.text)).toEqual(["48"]);
  });

  it("brands of one substance stay one course; a drug prescribed again after the newer one does not end", () => {
    const courses = buildCourses([
      mk("2023-11-20", "ROSUCARD 10MG TBL FLM 84 0-0-1", "ROSUCARD", 1),
      mk("2026-01-12", "Pregabalin 75mg 2-0-3, Sorvasta 1mg 1-0-0", "Sorvasta", 2),
      mk("2025-01-01", "Vigantol 4 gtt/den", "Vigantol", 3),
      mk("2025-02-01", "Caltrate 500/1000mg 1-0-0", "Caltrate", 4),
    ]);
    expect(courses.find((c) => c.id === "statin")!.events).toHaveLength(2);
    expect(courses.every((c) => c.end === null)).toBe(true); // vitamin D and calcium are different groups
  });
});

describe("medications in the dashboard and the review", () => {
  it("links prescriptions from conclusions to the lab series", () => {
    const s = openStore(":memory:");
    const base = { patient_name: "Іваненко Марія", birth_date: "01.02.1980" };
    s.importConfirmed({ ...base, sample_date: "05.12.2025", rows: [{ analyte: "ТТГ", value_text: "4,6", unit: "мМО/л", ref_text: "0,4 - 4,0" }] });
    s.importConfirmed({ ...base, sample_date: "12.11.2026", rows: [{ analyte: "ТТГ", value_text: "5,3", unit: "мМО/л", ref_text: "0,4 - 4,0" }] });
    s.importConfirmed({
      doc_type: "doctor_conclusion", ...base, document_date: "20.12.2025", doctor_specialty: "ендокринолог",
      items: [{ section: "medication", quote: "Левотироксин 25 мкг вранці натще", drug: "Левотироксин", dose: "25 мкг вранці" }],
    });
    const d = buildDashboardData(s, 1);
    expect(d.courses).toHaveLength(1);
    expect(d.series[0].analyte_id).toBe("tsh");
    expect(d.links[0]).toMatchObject({ expected: true, before: { text: "4,6" } });

    const { input } = buildReviewInput(s, 1);
    expect(input.medications[0]).toMatchObject({
      name: "Левотироксин",
      prescriptions: [{ date: "2025-12-20", dose: "25 мкг вранці" }],
      related: [{ before: { value_text: "4,6" }, after: [{ value_text: "5,3" }] }],
    });
  });
});

describe("statin brand names", () => {
  it("Sortis is atorvastatin, like Atoris", async () => {
    const { findDrug } = await import("../src/medications.js");
    expect(findDrug("Sortis 10 0-0-1")?.id).toBe("statin");
    expect(findDrug("Sortis/Atoris 10 0-0-1")?.id).toBe("statin");
  });
});
