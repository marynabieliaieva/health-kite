import { describe, expect, it } from "vitest";
import { summarizePanels } from "../src/panels.js";
import type { DashSeries } from "../src/dashboard.js";

const ldl = (...vals: number[]): DashSeries => ({
  key: "ldl|mmol/l", analyte_id: "ldl", name: "LDL", unit: "mmol/l",
  points: vals.map((v, i) => ({ date: `2026-0${i + 1}-01`, value: v, text: String(v), cmp: null, lo: null, hi: 3, ref: "< 3", out: v > 3 ? "high" : null, doc: i + 1, lab: null })),
});
const lipids = (s: DashSeries) => summarizePanels([s], []).find((p) => p.id === "lipids")!;

describe("health card status", () => {
  it("is red «внимание» when the last two analyses are out of range", () => {
    expect(lipids(ldl(2.5, 3.5, 3.2)).status).toBe("alert");
  });
  it("stays yellow for a single out-of-range result or one in the past", () => {
    expect(lipids(ldl(2.5, 3.5)).status).toBe("attention");
    expect(lipids(ldl(3.5, 2.5)).status).toBe("attention");
    expect(lipids(ldl(3.5)).status).toBe("attention");
  });
  it("is red for sugar too", () => {
    const a1c: DashSeries = { ...ldl(3.5, 3.6), key: "hba1c|mmol/mol", analyte_id: "hba1c", name: "HbA1c", unit: "mmol/mol" };
    expect(summarizePanels([a1c], []).find((p) => p.id === "glucose")!.status).toBe("alert");
  });
  it("is red only for cholesterol and sugar, not for other groups", () => {
    const tsh: DashSeries = { ...ldl(3.5, 3.6), key: "tsh|mu/l", analyte_id: "tsh", name: "TSH", unit: "mU/l" };
    expect(summarizePanels([tsh], []).find((p) => p.id === "thyroid")!.status).toBe("attention");
  });
  it("is green when everything is in range", () => {
    expect(lipids(ldl(2.5, 2.8)).status).toBe("ok");
  });
});
