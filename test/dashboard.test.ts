import { describe, expect, it } from "vitest";
import { buildDashboardData, renderDashboard } from "../src/dashboard.js";
import { openStore } from "../src/store.js";

function filled() {
  const s = openStore(":memory:");
  const base = { patient_name: "Іваненко Марія", birth_date: "01.02.1980", lab_name: "Лаб" };
  s.importConfirmed({ ...base, sample_date: "01.03.2025", rows: [
    { analyte: "Глюкоза", value_text: "5,1", unit: "ммоль/л", ref_text: "3,3 - 5,5" },
    { analyte: "Глюкоза", value_text: "92", unit: "мг/дл", ref_text: "70 - 99" },
    { analyte: "С-реактивный белок", value_text: "<0,5", unit: "мг/л", ref_text: "до 5" },
  ] });
  s.importConfirmed({ ...base, sample_date: "01.03.2026", rows: [
    { analyte: "Глюкоза", value_text: "6,4", unit: "ммоль/л", ref_text: "3,3 - 5,5" },
    { analyte: "Ферритин", value_text: "9", unit: "нг/мл", ref_text: "15 - 150" },
  ] });
  s.importConfirmed({
    doc_type: "doctor_conclusion", patient_name: "Іваненко Марія", document_date: "05.03.2026", doctor_specialty: "терапевт",
    items: [{ section: "diagnosis", quote: "Тест </script><img src=x onerror=alert(1)>", icd10: null }],
  });
  return s;
}

describe("dashboard data", () => {
  it("builds one series per analyte and unit, with out-of-range flags", () => {
    const s = filled();
    const d = buildDashboardData(s, 1);
    const glu = d.series.filter((x) => x.name === "Глюкоза");
    expect(glu).toHaveLength(2); // mmol/l and mg/dl are never mixed
    const mmol = glu.find((x) => x.unit === "ммоль/л")!;
    expect(mmol.points.map((p) => [p.date, p.value, p.out])).toEqual([["2025-03-01", 5.1, null], ["2026-03-01", 6.4, "high"]]);
    expect(d.series.find((x) => x.name === "Ферритин")!.points[0].out).toBe("low");
    expect(d.series.find((x) => x.name.startsWith("С-реакт"))!.points[0].out).toBeNull(); // "<0,5" vs "до 5" is fine
    expect(d.documents).toBe(3);
    expect(d.items[0].who).toBe("терапевт");
  });

  it("embeds data so that text from documents cannot break out of the page", () => {
    const html = renderDashboard(buildDashboardData(filled(), 1));
    const dataBlock = html.slice(html.indexOf('<script id="data"'), html.indexOf("</script>", html.indexOf('<script id="data"')));
    expect(dataBlock).not.toContain("<img");
    expect(dataBlock).toContain("\\u003cimg");
    // Still valid JSON that round-trips the quote exactly.
    const json = dataBlock.slice(dataBlock.indexOf(">") + 1);
    expect(JSON.parse(json).items[0].quote).toBe("Тест </script><img src=x onerror=alert(1)>");
    expect(html).not.toMatch(/innerHTML/);
    expect(html).not.toMatch(/<script[^>]+src=/); // no external scripts
  });
});
