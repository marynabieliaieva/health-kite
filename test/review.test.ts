import { describe, expect, it } from "vitest";
import { renderDashboard } from "../src/dashboard.js";
import { buildReviewInput, dataNumbersIn, verifyReview, type RawReview } from "../src/review.js";
import { openStore } from "../src/store.js";

function filled() {
  const s = openStore(":memory:");
  const base = { patient_name: "Іваненко Марія Петрівна", birth_date: "01.02.1980" };
  s.importConfirmed({ ...base, sample_date: "01.03.2025", rows: [{ analyte: "Глюкоза", value_text: "5,0", unit: "ммоль/л", ref_text: "3,3 - 5,5" }] });
  s.importConfirmed({ ...base, sample_date: "01.03.2026", rows: [{ analyte: "Глюкоза", value_text: "6,0", unit: "ммоль/л", ref_text: "3,3 - 5,5" }] });
  s.importConfirmed({
    doc_type: "doctor_conclusion", ...base, document_date: "05.03.2026", doctor_specialty: "ендокринолог",
    items: [{ section: "diagnosis", quote: "Порушення глікемії натще", icd10: "R73.0" }, { section: "recommendation", quote: "Контроль глюкози через 3 місяці" }],
  });
  return s;
}

const lab = (key: string, date: string) => ({ kind: "lab" as const, series_key: key, date, doc: null, quote: null });
const item = (doc: number, quote: string) => ({ kind: "item" as const, series_key: null, date: null, doc, quote });
const finding = (o: Partial<RawReview["findings"][number]>): RawReview["findings"][number] => ({
  kind: "trend", severity: "attention", title: "t", explanation: "", evidence: [], question_for_doctor: null, group: null, rec_type: null, ...o,
});

describe("review input", () => {
  it("has no patient name, computes trends in code, and ignores the calendar in its hash", () => {
    const s = filled();
    const a = buildReviewInput(s, 1, "2026-12-01");
    const b = buildReviewInput(s, 1, "2027-01-01");
    expect(JSON.stringify(a.input)).not.toContain("Іваненко");
    expect(a.input.birth_year).toBe(1980);
    expect(a.input.series[0].summary).toMatchObject({ change_pct: 20, direction: "up", out_of_range_count: 1, last_out: "high" });
    expect(a.hash).toBe(b.hash);
  });
});

describe("number check", () => {
  it("allows small counts and durations, but not bare values", () => {
    expect(dataNumbersIn("через 3 месяца, 2 раза, за 5 лет")).toEqual([]);
    expect(dataNumbersIn("ферритин 7 нг/мл")).toEqual(["7"]);
    expect(dataNumbersIn("сдать HbA1c и B12")).toEqual([]);
    expect(dataNumbersIn("выросла на 19%")).toEqual(["19"]);
  });
});

describe("review verification", () => {
  it("accepts findings whose citations and numbers are in the data", () => {
    const s = filled();
    const { input, hash } = buildReviewInput(s, 1);
    const key = input.series[0].key;
    const doc = input.documents[0].doc;
    const r = verifyReview(
      {
        summary: "Глюкоза выросла с 5,0 до 6,0 за год.",
        findings: [finding({
          explanation: "Глюкоза выросла с 5,0 до 6,0 ммоль/л (на 20%), выше нормы 3,3–5,5. Записано «Порушення глікемії натще», контроль через 3 месяца.",
          evidence: [lab(key, "2025-03-01"), lab(key, "2026-03-01"), item(doc, "Порушення глікемії натще")],
        })],
        data_gaps: [],
      },
      input, hash,
    );
    expect(r.findings[0].status).toBe("verified");
    expect(r.findings[0].evidence.map((e) => e.doc)).toHaveLength(3);
    expect(r.summary_checks).toEqual([]);
  });

  it("rejects findings that cite nothing real and flags invented numbers and quotes", () => {
    const s = filled();
    const { input, hash } = buildReviewInput(s, 1);
    const key = input.series[0].key;
    const doc = input.documents[0].doc;
    const r = verifyReview(
      {
        summary: "Глюкоза дошла до 7,8.", // invented
        findings: [
          finding({ title: "Витамин D", explanation: "Витамин D 8 нг/мл.", evidence: [lab("vitd|ng/ml", "2026-03-01")] }),
          finding({ explanation: "Глюкоза 6,9 ммоль/л.", evidence: [lab(key, "2026-03-01")] }),
          finding({ explanation: "Есть диагноз.", evidence: [lab(key, "2026-03-01"), item(doc, "Цукровий діабет 2 типу")] }),
          finding({ explanation: "Глюкоза 6,0.", evidence: [lab(key, "2099-01-01")] }),
        ],
        data_gaps: [],
      },
      input, hash,
    );
    const by = (title: string, i: number) => r.findings.filter((f) => f.title === title)[i];
    expect(by("Витамин D", 0).status).toBe("rejected");
    const rest = r.findings.filter((f) => f.title === "t");
    expect(rest[0].checks.map((c) => c.id)).toContain("unsupported-number"); // 6,9 is not in the data
    expect(rest[1].checks.map((c) => c.id)).toContain("bad-evidence"); // quote not in the conclusion
    expect(rest[2].status).toBe("rejected"); // date not in the data
    expect(r.summary_checks[0].message).toContain("7.8");
  });
});

describe("review storage and page", () => {
  it("saves the review, shows it on the page and marks it stale when data changes", () => {
    const s = filled();
    const { input, hash, data } = buildReviewInput(s, 1);
    const review = verifyReview({ summary: "Кратко <b>о</b> главном", findings: [], data_gaps: ["Нет HbA1c"] }, input, hash);
    s.saveReview(1, review);
    expect(s.latestReview<typeof review>(1)!.summary).toBe("Кратко <b>о</b> главном");

    data.review = { ...s.latestReview<typeof review>(1)!, stale: false };
    const html = renderDashboard(data);
    expect(html).toContain("Обзор: что видно по всем данным");
    expect(html).toContain(`id="groupDlg"`); // big group chart opens from the health cards
    expect(html).not.toContain("Кратко <b>"); // goes in as data, rendered with textContent

    s.importConfirmed({ patient_name: "Іваненко Марія Петрівна", sample_date: "01.06.2026", rows: [{ analyte: "Глюкоза", value_text: "6,2", unit: "ммоль/л", ref_text: "3,3 - 5,5" }] });
    expect(buildReviewInput(s, 1).hash).not.toBe(review.data_hash); // → shown as stale
  });
});

describe("review sections", () => {
  it("keeps the section of a finding; the kind of recommendation only for recommendations", async () => {
    const { verifyReview } = await import("../src/review.js");
    const input = { birth_year: null, today: "2026-12-14", series: [], medications: [], documents: [{ doc: 1, date: "2026-11-10", type: "imaging_report", who: "RTG", items: [{ section: "conclusion", quote: "ložiskové změny? - více ev. CT", icd10: null, drug: null, dose: null }] }] };
    const f = (group: any, rec_type: any) => ({ kind: "follow_up" as const, severity: "attention" as const, title: "КТ", explanation: "", question_for_doctor: null, group, rec_type, evidence: [{ kind: "item" as const, series_key: null, date: null, doc: 1, quote: "ložiskové změny? - více ev. CT" }] });
    const r = verifyReview({ summary: "", data_gaps: [], findings: [f("recommendation", "exam"), f("priority", "exam")] }, input, "h");
    expect(r.findings.map((x) => [x.group, x.rec_type])).toEqual([["recommendation", "exam"], ["priority", null]]);
  });
});
