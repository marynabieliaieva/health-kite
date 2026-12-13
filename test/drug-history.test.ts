import { describe, expect, it } from "vitest";
import { buildCourses, drugHistories } from "../src/medications.js";

const med = (date: string, doc: number, drug: string, quote: string, section = "medication") => ({ date, doc, who: "Kardiologie", section, quote, drug: section === "medication" ? drug : null, dose: null });
const list = (date: string, doc: number, ...drugs: string[]) => drugs.map((d) => med(date, doc, d, `${d} 1-0-0`));

describe("drug history: first prescription and changes only", () => {
  const items = [
    ...list("2023-01-01", 1, "Verospiron", "Xarelto", "Concor"),
    ...list("2023-02-01", 2, "Verospiron", "Xarelto", "Concor"),
    med("2023-03-01", 3, "Verospiron", "Verospiron 25 mg 1-0-0"), med("2023-03-01", 3, "Verospiron", "Verospiron 25 mg vysadit"),
    ...list("2023-03-01", 3, "Xarelto", "Concor"),
    ...list("2024-05-06", 4, "Verospiron", "Lozap", "Xarelto", "Concor"),
    ...list("2026-03-19", 5, "Verospiron", "Lozap", "Xarelto", "Concor"),
    ...list("2026-05-28", 6, "Lozap", "Xarelto", "Concor"),
    ...list("2026-09-29", 7, "Lozap", "Xarelto", "Concor"),
    med("2026-09-29", 7, "", "vysadí Lozap", "recommendation"),
    med("2025-09-03", 8, "", "5 dnů před a 2 dny po vysadit Xarelto, nahradit Clexane", "recommendation"),
    ...list("2026-11-26", 9, "Tezeo", "Xarelto", "Concor"),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const h = drugHistories(buildCourses(items), items);
  const of = (id: string) => h.find((x) => x.course === id)!;

  it("keeps the first prescription, the stop and the new prescription, not the repeats", () => {
    const v = of("drug:verospiron");
    expect(v.first.date).toBe("2023-01-01");
    expect(v.changes.map((x) => `${x.kind} ${x.date}`)).toEqual(["stop 2023-03-01", "restart 2024-05-06"]);
  });
  it("sees a drug missing from a later medication list", () => {
    expect(of("drug:verospiron").gone).toEqual({ date: "2026-05-28", doc: 6, last: "2026-03-19" });
  });
  it("takes a stop from the recommendations", () => {
    const l = of("drug:lozap");
    expect(l.changes.map((x) => `${x.kind} ${x.date}`)).toEqual(["stop 2026-09-29"]);
    expect(l.ongoing).toBe(false);
  });
  it("does not take a pause around an operation for a stop", () => {
    expect(of("drug:xarelto").changes).toEqual([]);
    expect(of("drug:xarelto").ongoing).toBe(true);
  });
});

describe("drug history from the reports of patient 4186", () => {
  const rx = (date: string, doc: number, who: string, drug: string, dose: string, section = "medication", quote = `${drug} ${dose}`) => ({ date, doc, who, section, quote, drug, dose });
  const items = [
    rx("2023-02-17", 14, "Diabetologie", "Glucophage XR", "750mg 0-0-1"),
    { date: "2025-02-03", doc: 7, who: "Diabetologie", section: "recommendation", quote: "Zkusíme změnu medikace. Glucophage vysadit.", drug: null, dose: null },
    rx("2025-02-03", 7, "Diabetologie", "Maysiglu (sitagliptin)", "100mg 1-0-0"),
    rx("2025-02-03", 7, "Diabetologie", "Letrox", "100ug 1-0-0"),
    rx("2026-01-12", 10, "DiaVize", "Letrox", "75 ug 1-0-0", "medication", "Letrox 100ug 1-0-0 - snížit na 75 ug 1-0-0"),
    rx("2026-01-12", 10, "DiaVize", "Maysiglu/sitagliptin", "100mg 1-0-0"),
    rx("2026-01-12", 10, "DiaVize", "Vigantol", "3 gtt/den"),
    rx("2026-03-16", 12, "DiaVize", "Letrox", "100 ug 1-0-0"),
    rx("2026-03-16", 12, "DiaVize", "Maysiglu/sitagliptin", "1-0-0"),
    rx("2026-03-16", 12, "DiaVize", "Vigantol", "3 gtt/den"),
    rx("2026-07-01", 18, "DiaVize", "Letrox", "100 ug 1-0-0"),
    rx("2026-07-01", 18, "DiaVize", "Vigantol", "3 gtt/den"),
    { date: "2026-07-01", doc: 18, who: "DiaVize", section: "complaint", quote: "Subj. zapomněla užívat vit D a Caltrate.", drug: null, dose: null },
    { date: "2026-07-01", doc: 18, who: "DiaVize", section: "conclusion", quote: "Závěr: znovu užívat vit D.", drug: null, dose: null },
    rx("2026-10-07", 32, "neurologie", "Vigantol", "5 kapek denně"),
    rx("2026-10-07", 32, "neurologie", "Vigantol", "4 kapky denně"),
    rx("2026-10-07", 32, "neurologie", "Letrox", "100"),
    { date: "2026-10-14", doc: 19, who: "DiaVize", section: "complaint", quote: "Caltrate neužívá - nebylo jí po něm dobře. Místo něj Vigantol víc kapek.", drug: null, dose: null },
    rx("2026-10-14", 19, "DiaVize", "Vigantol", "5 gtt/den"),
    rx("2026-10-14", 19, "DiaVize", "Letrox", "100 ug 1-0-0"),
    rx("2026-11-04", 31, "gastro", "Glucophage", "500 1x1"),
  ];
  const courses = buildCourses(items);
  const h = drugHistories(courses, items, [{ key: "glucophage", dose: null, not_taking: true, note: "не подошёл" }]);
  const of = (id: string) => h.find((x) => x.course === id)!;
  it("keeps the doctors' names of a catalog drug", () => {
    expect(courses.find((c) => c.id === "metformin")!.brands).toEqual(["Glucophage"]);
    expect(courses.find((c) => c.id === "sitagliptin")!.brands).toEqual(["Maysiglu"]);
  });
  it("stops Glucophage and does not restart it from one copied line; the hand mark decides it is not taken", () => {
    expect(of("metformin").changes.map((x) => `${x.kind} ${x.date}`)).toEqual(["stop 2025-02-03"]);
    expect(of("metformin")).toMatchObject({ ongoing: false, by_hand: { not_taking: true } });
  });
  it("shows the dose changes the doctor made, not another doctor's copy or a scheme written without the amount", () => {
    expect(of("levothyroxine").changes.map((x) => `${x.kind} ${x.date} ${x.prev ?? ""} → ${x.dose ?? ""}`)).toEqual([
      "dose 2026-01-12 100ug 1-0-0 → 75 ug 1-0-0", "dose 2026-03-16 75 ug 1-0-0 → 100 ug 1-0-0"]);
    expect(of("sitagliptin").changes).toEqual([]);
  });
  it("a pause she made and the restart, and «Caltrate neužívá … Vigantol víc kapek» is not a stop of Vigantol", () => {
    expect(of("vitd").changes.map((x) => `${x.kind} ${x.date}`)).toEqual(["pause 2026-07-01", "restart 2026-07-01", "dose 2026-10-14"]);
    expect(of("vitd").ongoing).toBe(true);
  });
});
