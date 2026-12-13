import { describe, expect, it } from "vitest";
import { buildCourses, drugHistories } from "../src/medications.js";
import { cardioPeriods, dailyAmount, doseChanged, doseUnit } from "../src/cardio-periods.js";

const med = (date: string, doc: number, who: string, drug: string, dose: string, section = "medication") =>
  ({ date, doc, who, section, quote: `${drug} ${dose}`, drug: section === "medication" ? drug : null, dose: section === "medication" ? dose : null });

describe("cardiology by treatment periods", () => {
  it("reads the daily amount of a dose written in different ways", () => {
    expect(dailyAmount("5MG 1-0-0,5")).toBe(7.5);
    expect(dailyAmount("2,5 2-0-1")).toBe(7.5);
    expect(dailyAmount("40 mg nyní 1/2-0-0 ob den")).toBe(10);
    expect(doseChanged("20mg 1-0-0", "20 1-0-0")).toBe(false);
    expect(doseChanged("2,5 1-0-1", "2,5 2-0-1")).toBe(true);
    expect(doseChanged("50 1-0-0", "? 1-0-0")).toBe(false);
    expect(doseUnit("2.5 mg 1-0-1 (zvýšeno)")).toBe("mg");
    expect(doseUnit("2,5 2-0-1")).toBeNull();
  });

  const K = "Kardiologie", N = "Nefrologie";
  const items = [
    med("2022-01-10", 1, K, "Xarelto", "20 1-0-0"), med("2022-01-10", 1, K, "Concor", "2,5 1-0-0"), med("2022-01-10", 1, K, "Jardiance", "10 1-0-0"),
    med("2022-06-01", 2, K, "Xarelto", "20 1-0-0"), med("2022-06-01", 2, K, "Concor", "2,5 1-0-0"), med("2022-06-01", 2, K, "Jardiance", "vysadit"),
    // a nephrologist copies an old list (Jardiance back, Concor written as 5 mg ½): neither is a change
    med("2022-07-01", 3, N, "Xarelto", "20MG 1-0-0"), med("2022-07-01", 3, N, "Concor", "5MG 0,5-0-0"), med("2022-07-01", 3, N, "Jardiance", "10MG 1-0-0"),
    med("2023-01-01", 4, K, "Xarelto", "20 1-0-0"), med("2023-01-01", 4, K, "Concor", "2,5 1-0-1"), med("2023-01-01", 4, K, "Lozap", "50 1-0-0"), med("2023-01-01", 4, K, "Atoris", "10 0-0-1"),
    // a full list without Lozap: no longer taken; the statin written in another way is the same dose for this list
    med("2023-05-01", 5, N, "Xarelto", "20MG 1-0-0"), med("2023-05-01", 5, N, "Concor", "2,5MG 1-0-1"), med("2023-05-01", 5, N, "Atoris", "10MG 1-0-0"),
    med("2023-05-01", 6, "oftalmologie", "Timolol", "0,5% gtt."),
  ];
  const courses = buildCourses(items);
  const cardio = [{ date: "2023-02-01", doc: 9, kind: "echo" as const, lines: [{ text: "EF 50 %", ru: null }] }];
  const vitals = [{ date: "2022-06-01", doc: 2, bp: "110/70", pulse: 80, height: null, weight: null, bmi: null, bmi_calc: false, height_borrowed: false }] as any;
  const p = cardioPeriods(courses, drugHistories(courses, items), cardio, vitals);

  it("cuts a new period at each change of the heart drugs only, oldest first", () => {
    expect(p.map((x) => x.from)).toEqual(["2022-01-10", "2022-06-01", "2023-01-01", "2023-05-01"]);
    expect(p[3].to).toBeNull();
    expect(p[2].to).toBe("2023-05-01");
  });
  it("tells what changed", () => {
    expect(p[1].changes.map((c) => `${c.kind} ${c.name}`)).toEqual(["stop Jardiance"]);
    expect(p[2].changes.map((c) => `${c.kind} ${c.name}`).sort()).toEqual(["dose Concor", "start Atoris", "start Lozap"]);
    expect(p[3].changes.map((c) => `${c.kind} ${c.name}`)).toEqual(["stop Lozap"]);
    expect(p[3].changes[0].date).toBe("2023-05-01");
    const concor = p[2].changes.find((c) => c.kind === "dose")!;
    expect([concor.date, concor.daily_prev, concor.daily_new]).toEqual(["2023-01-01", 2.5, 5]);
    expect(p[3].drugs.find((d) => d.name === "Atoris")?.dose).toBe("10 0-0-1");
    expect(p[3].drugs.map((d) => d.name)).toEqual(["Atoris", "Concor", "Xarelto"]);
  });
  it("puts what was seen into its period: from the visit of a change up to the next one", () => {
    expect(p[2].studies.map((s) => s.date)).toEqual(["2023-02-01"]);
    // measured on 2022-06-01, the visit where Jardiance was stopped: seen in the period that starts that day
    expect(p[1].vitals).toEqual([{ date: "2022-06-01", doc: 2, bp: "110/70", pulse: 80 }]);
    expect(p[0].vitals).toEqual([]);
  });
  it("what was seen before the first scheme goes to the first period (the state before treatment)", () => {
    const echo = { date: "2021-12-01", doc: 1, kind: "echo" as const, lines: [{ text: "EF 30 %", ru: null }] };
    const q = cardioPeriods(courses, drugHistories(courses, items), [echo], []);
    expect(q[0].studies.map((s) => s.date)).toEqual(["2021-12-01"]);
  });

  it("a drug given only around an operation is not a change of the scheme", () => {
    const its = [
      med("2024-01-01", 1, K, "Xarelto", "20 1-0-0"), med("2024-01-01", 1, K, "Concor", "2,5 1-0-1"), med("2024-01-01", 1, K, "Lozap", "50 1-0-0"),
      med("2025-09-03", 2, K, "Xarelto", "20 1-0-0"), med("2025-09-03", 2, K, "Concor", "2,5 1-0-1"), med("2025-09-03", 2, K, "Lozap", "50 1-0-0"), med("2025-09-03", 2, K, "Clexane", "0,3 ml sc 1 x denně"),
      { date: "2025-09-03", doc: 2, who: K, section: "recommendation", quote: "Pac. zvažuje operaci hydrokély, v tom případě 5 dnů před a 2 dny po vysadit Xarelto, nahradit Clexane", drug: null, dose: null },
      med("2026-01-08", 3, "urologie", "Xarelto", "20mg 1-0-0"), med("2026-01-08", 3, "urologie", "Concor", "5mg 1-0-1"), med("2026-01-08", 3, "urologie", "Lozap", "50mg 1-0-0"),
    ];
    const cs = buildCourses(its);
    const q = cardioPeriods(cs, drugHistories(cs, its), [], [], its);
    expect(q.map((x) => x.from)).toEqual(["2024-01-01"]);
    expect(q[0].drugs.map((d) => d.name)).toEqual(["Concor", "Lozap", "Xarelto"]);
    expect(q[0].temporary.map((t) => `${t.date} ${t.name}`)).toEqual(["2025-09-03 Clexane"]);
  });
});
