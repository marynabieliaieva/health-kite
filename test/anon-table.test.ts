import { describe, expect, it } from "vitest";
import { categoryOf } from "../src/categories.js";
import { ageOn, buildDashboardData, patientLabel, renderDashboard } from "../src/dashboard.js";
import { openStore } from "../src/store.js";

describe("anonymous overview", () => {
  it("shows age, sex and the insurance digits, never the name or birth date", () => {
    const s = openStore(":memory:");
    s.importConfirmed({ patient_name: "Kovaljova Galina", birth_date: "7.4.1981", sample_date: "01.03.2026",
      rows: [{ analyte: "Hemoglobin", value_text: "116", unit: "g/l", ref_text: "120 - 160" }] });
    s.setProfile(1, { sex: "female", insurance_last4: "1111" });
    const data = buildDashboardData(s, 1);
    const html = renderDashboard(data);
    expect(html).not.toMatch(/Kovaljova|Galina|7.4.1981|1981/);
    expect(patientLabel(data.patient)).toMatch(/^Пациентка № 1111, \d+ (год|года|лет)$/);
  });

  it("counts full years", () => {
    expect(ageOn("7.4.1981", "2026-04-06")).toBe(44);
    expect(ageOn("7.4.1981", "2026-04-07")).toBe(45);
    expect(ageOn("1990-01-31", "2026-12-10")).toBe(36);
    expect(ageOn(null, "2026-12-10")).toBeNull();
    expect(patientLabel({ id: 1, age: 41, sex: "male", insurance_last4: null })).toBe("Пациент, 41 год");
    expect(patientLabel({ id: 1, age: 22, sex: null, insurance_last4: null })).toBe("Пациент(ка), 22 года");
  });
});

describe("percent printed as a fraction", () => {
  it("shows RDW 0,132 % (norm 0,1–0,152) as 13,2 % and keeps the printed form", () => {
    const s = openStore(":memory:");
    const base = { patient_name: "X Y", birth_date: null };
    s.importConfirmed({ ...base, sample_date: "28.01.2025", rows: [{ analyte: "RDW", value_text: "0,132", unit: "%", ref_text: "0,1 - 0,152" }] });
    s.importConfirmed({ ...base, sample_date: "09.05.2025", rows: [{ analyte: "RDW", value_text: "14,0", unit: "%", ref_text: "10 - 15,2" }] });
    s.importConfirmed({ ...base, sample_date: "12.06.2026", rows: [{ analyte: "B_Ery.křivka RDW", value_text: "13", unit: "%", ref_text: "10 - 15,2" }] });
    const rdw = buildDashboardData(s, 1).series.filter((x) => x.analyte_id === "rdw");
    expect(rdw).toHaveLength(1); // the Czech name is RDW too, not erythrocytes
    expect(rdw[0].points.map((p) => p.text)).toEqual(["13,2", "14,0", "13"]);
    expect(rdw[0].points[0]).toMatchObject({ value: 13.2, lo: 10, hi: 15.2, out: null });
    expect(rdw[0].points[0].printed).toContain("0,132");
    expect(rdw[0].points[1].printed).toBeUndefined();
  });
});

describe("lab sections", () => {
  const cat = (name: string, analyte_id: string | null = null, unit: string | null = null) => categoryOf({ name, analyte_id, unit });
  it("puts analytes into the usual sections", () => {
    expect(cat("B_Hemoglobin", "hgb")).toBe("cbc");
    expect(cat("S_Ferritin", "ferritin")).toBe("iron");
    expect(cat("TSH", "tsh")).toBe("thyroid");
    expect(cat("LDL cholesterol", "ldl")).toBe("lipids");
    expect(cat("P_APTT - ratio")).toBe("coag");
    expect(cat("U_pH")).toBe("urine");
    expect(cat("Erytrocyty", "rbc", "elem./1µl")).toBe("urine");
    expect(cat("B lymfocyty CD19+", "lymph_subset")).toBe("immunology");
    expect(cat("Anti SP100")).toBe("immunology");
    expect(cat("HBsAg")).toBe("infections");
    expect(cat("Anti PS/PT IgG (fosfatidylserin/protrombin)")).toBe("immunology");
    expect(cat("Antitrombin III")).toBe("coag");
    expect(cat("Anti-HCV")).toBe("infections");
    expect(cat("ASLO")).toBe("infections");
    expect(cat("C3c")).toBe("immunology");
    expect(cat("B_LUC#")).toBe("cbc");
    expect(cat("FIB-4 index")).toBe("liver");
    expect(cat("S,P_Sodík")).toBe("kidney");
    expect(cat("pH")).toBe("urine");
    expect(cat("Specifická hustota")).toBe("urine");
    expect(cat("Něco neznámého")).toBe("other");
  });
});
