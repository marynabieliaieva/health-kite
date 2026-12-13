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
