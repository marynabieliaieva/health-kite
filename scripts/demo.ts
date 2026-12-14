// Demo: a database filled with MADE-UP data for a fictional patient, and the dashboard built from it.
// Usage: npm run demo   →   out/demo.db, out/demo-dashboard.html
import { mkdir, rm, writeFile } from "node:fs/promises";
import { buildDashboardData, renderDashboard } from "../src/dashboard.js";
import { buildReviewInput, verifyReview } from "../src/review.js";
import { findResearch, PubMed, type ResearchResult } from "../src/research.js";
import { openStore } from "../src/store.js";

const PATIENT = "Демо Пацієнтка Тестова";
const visits: [string, Record<string, string>][] = [
  ["15.03.2024", { hgb: "128", glu: "5,4", chol: "5,9", alt: "24", tsh: "2,1", ferr: "18" }],
  ["10.10.2024", { hgb: "121", glu: "5,7", chol: "6,3", alt: "31", tsh: "2,6", ferr: "11" }],
  ["22.04.2025", { hgb: "116", glu: "5,9", chol: "6,1", alt: "27", tsh: "3,4", ferr: "9" }],
  ["05.12.2025", { hgb: "119", glu: "6,1", chol: "5,6", alt: "22", tsh: "4,6", ferr: "14" }],
  ["12.11.2026", { hgb: "124", glu: "6,4", chol: "5,2", alt: "19", tsh: "5,3", ferr: "21" }],
];
const DEF = {
  hgb: ["Гемоглобін", "г/л", "120 - 160"],
  glu: ["Глюкоза", "ммоль/л", "3,3 - 5,5"],
  chol: ["Холестерин загальний", "ммоль/л", "до 5,2"],
  alt: ["АЛТ", "Од/л", "до 33"],
  tsh: ["ТТГ", "мМО/л", "0,4 - 4,0"],
  ferr: ["Феритин", "нг/мл", "15 - 150"],
} as const;

const dbPath = "out/demo.db";
await mkdir("out", { recursive: true });
await rm(dbPath, { force: true });
await rm(dbPath + "-wal", { force: true });
await rm(dbPath + "-shm", { force: true });
const store = openStore(dbPath);

for (const [date, vals] of visits) {
  store.importConfirmed({
    file: `demo-${date}.jpg`,
    patient_name: PATIENT,
    birth_date: "01.01.1985",
    lab_name: "Демо-лабораторія",
    sample_date: date,
    rows: Object.entries(vals).map(([k, v]) => {
      const [analyte, unit, ref] = DEF[k as keyof typeof DEF];
      return { analyte, value_text: v, unit, ref_text: ref };
    }),
  });
}
store.importConfirmed({
  doc_type: "doctor_conclusion",
  patient_name: PATIENT,
  document_date: "20.12.2025",
  doctor_specialty: "ендокринолог",
  items: [
    { section: "diagnosis", quote: "Субклінічний гіпотиреоз", icd10: "E02" },
    { section: "diagnosis", quote: "Порушення глікемії натще", icd10: "R73.0" },
    { section: "medication", quote: "Левотироксин 25 мкг вранці натще", drug: "Левотироксин", dose: "25 мкг вранці" },
    { section: "recommendation", quote: "Контроль ТТГ через 3 місяці" },
  ],
});
store.importConfirmed({
  doc_type: "doctor_conclusion",
  patient_name: PATIENT,
  document_date: "02.05.2025",
  doctor_specialty: "терапевт",
  items: [
    { section: "diagnosis", quote: "Залізодефіцитна анемія легкого ступеня", icd10: "D50.9" },
    { section: "medication", quote: "Сорбіфер Дурулес 1 таб 2 рази на добу 3 місяці", drug: "Сорбіфер Дурулес", dose: "1 таб 2 рази на добу" },
  ],
});
store.importConfirmed({
  doc_type: "doctor_conclusion",
  patient_name: PATIENT,
  document_date: "20.06.2026",
  doctor_specialty: "ендокринолог",
  items: [
    { section: "diagnosis", quote: "Субклінічний гіпотиреоз", icd10: "E02" },
    { section: "medication", quote: "Левотироксин 50 мкг вранці натще", drug: "Левотироксин", dose: "50 мкг вранці" },
  ],
});
store.importConfirmed({
  doc_type: "imaging_report",
  patient_name: PATIENT,
  document_date: "18.01.2026",
  study_type: "УЗД щитоподібної залози",
  items: [
    { section: "finding", quote: "Об'єм щитоподібної залози 9,8 см3" },
    { section: "conclusion", quote: "Дифузні зміни паренхіми щитоподібної залози" },
  ],
});

const pid = store.listPatients()[0].id;

// An EXAMPLE review written by hand (not by the model), run through the same verification,
// to show how verified, flagged and rejected findings look.
const { input, hash } = buildReviewInput(store, pid);
const key = (name: string) => input.series.find((s) => s.name === name)!.key;
const endo = input.documents.find((d) => d.who === "ендокринолог")!.doc;
const review = verifyReview(
  {
    summary:
      "Пример обзора (написан вручную для демонстрации). За 2024–2026 годы постепенно растут глюкоза натощак и ТТГ; эндокринолог уже поставил диагнозы, которые с этим связаны. Гемоглобин и ферритин были ниже нормы в 2024–2025, к последнему анализу вернулись в норму. Холестерин снизился до верхней границы нормы.",
    findings: [
      {
        kind: "link", severity: "attention",
        title: "ТТГ продолжает расти после назначения левотироксина",
        explanation: "ТТГ был 4,6 мМО/л в декабре 2025, эндокринолог отметил субклинический гипотиреоз и назначил левотироксин. В ноябре 2026 ТТГ — 5,3, это выше нормы 0,4–4,0. В целом ТТГ используют, чтобы понять, достаточна ли доза, — это вопрос к врачу.",
        evidence: [
          { kind: "lab", series_key: key("ТТГ"), date: "2025-12-05", doc: null, quote: null },
          { kind: "lab", series_key: key("ТТГ"), date: "2026-11-12", doc: null, quote: null },
          { kind: "item", series_key: null, date: null, doc: endo, quote: "Субклінічний гіпотиреоз" },
          { kind: "item", series_key: null, date: null, doc: endo, quote: "Левотироксин 25 мкг вранці натще" },
        ],
        question_for_doctor: "ТТГ выше нормы на фоне левотироксина 25 мкг — нужно ли что-то менять или пересдать?",
        group: null,
        rec_type: null,
      },
      {
        kind: "trend", severity: "attention",
        title: "Глюкоза натощак растёт",
        explanation: "Глюкоза выросла с 5,4 до 6,4 ммоль/л (на 19%) и с осени 2024 выше нормы 3,3–5,5. У эндокринолога записано «Порушення глікемії натще».",
        evidence: [
          { kind: "lab", series_key: key("Глюкоза"), date: "2024-03-15", doc: null, quote: null },
          { kind: "lab", series_key: key("Глюкоза"), date: "2026-11-12", doc: null, quote: null },
          { kind: "item", series_key: null, date: null, doc: endo, quote: "Порушення глікемії натще" },
        ],
        question_for_doctor: "Стоит ли сдать гликированный гемоглобин (HbA1c)?",
        group: null,
        rec_type: null,
      },
      {
        kind: "follow_up", severity: "info",
        title: "Контроль ТТГ сделан позже, чем рекомендовано",
        explanation: "Эндокринолог рекомендовал контроль ТТГ через 3 месяца (декабрь 2025), следующий анализ ТТГ в базе — через 11 месяцев.",
        evidence: [
          { kind: "item", series_key: null, date: null, doc: endo, quote: "Контроль ТТГ через 3 місяці" },
          { kind: "lab", series_key: key("ТТГ"), date: "2026-11-12", doc: null, quote: null },
        ],
        question_for_doctor: null,
        group: null,
        rec_type: null,
      },
      {
        kind: "trend", severity: "info",
        title: "Ферритин был низким",
        explanation: "Ферритин опускался до 7 нг/мл, к 2026 году вернулся в норму.", // 7 is not in the data → flagged
        evidence: [{ kind: "lab", series_key: key("Феритин"), date: "2025-04-22", doc: null, quote: null }],
        question_for_doctor: null,
        group: null,
        rec_type: null,
      },
      {
        kind: "out_of_range", severity: "discuss_soon",
        title: "Витамин D очень низкий", // no such data → rejected
        explanation: "Витамин D 8 нг/мл.",
        evidence: [{ kind: "lab", series_key: "vitd|ng/ml", date: "2026-11-12", doc: null, quote: null }],
        question_for_doctor: null,
        group: null,
        rec_type: null,
      },
    ],
    data_gaps: ["Нет гликированного гемоглобина (HbA1c), чтобы оценить уровень сахара за последние месяцы."],
  },
  input,
  hash,
  "пример, не модель",
);
store.saveReview(pid, review);

// Fresh research: REAL PubMed search; problems are given by hand and, instead of Claude's retelling,
// the first two sentences of each abstract are shown (marked as such). Needs internet; skipped offline.
let research: ResearchResult | null = null;
try {
  const firstTwo = (t: string) => (t.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [t]).slice(0, 2).join(" ").trim();
  research = await findResearch(input, hash, {
    pubmed: new PubMed(),
    model: "пример без модели: первые 2 предложения аннотации",
    findProblems: async () => [
      {
        label: "Субклинический гипотиреоз",
        query: "subclinical hypothyroidism levothyroxine adults",
        evidence: [{ kind: "item", series_key: null, date: null, doc: endo, quote: "Субклінічний гіпотиреоз" }],
      },
      {
        label: "Нарушение гликемии натощак",
        query: "impaired fasting glucose prediabetes progression prevention",
        evidence: [{ kind: "item", series_key: null, date: null, doc: endo, quote: "Порушення глікемії натще" }],
      },
      {
        label: "Железодефицит",
        query: "iron deficiency anemia oral iron supplementation adults",
        evidence: [{ kind: "lab", series_key: key("Феритин"), date: "2025-04-22", doc: null, quote: null }],
      },
    ],
    summarize: async (_p, articles) => articles.map((a) => ({ pmid: a.pmid, relevant: true, summary: firstTwo(a.abstract) })),
  });
  store.saveResearch(pid, research);
} catch (e) {
  console.log("PubMed недоступен, блок исследований пропущен:", e instanceof Error ? e.message : e);
}

const data = buildDashboardData(store, pid);
data.review = { ...review, stale: false };
data.research = research && { ...research, stale: false };
await writeFile("out/demo-dashboard.html", renderDashboard(data));
store.close();
console.log("Демо (выдуманные данные): out/demo-dashboard.html, база out/demo.db");
