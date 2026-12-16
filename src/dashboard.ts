// The overall picture as one self-contained HTML page: every analyte over time with its
// reference range, what is out of range now, and the timeline of conclusions.
// No external scripts or fonts — medical data never leaves the computer.
import type { Store } from "./store.js";
import type { VerifiedReview } from "./review.js";
import type { ResearchResult } from "./research.js";
import { applyStops, beforeAfter, buildCourses, drugHistories, type BeforeAfter, type DrugHistory, type MedCourse } from "./medications.js";
import { categorize } from "./categories.js";
import { cardioPeriods, type CardioPeriod } from "./cardio-periods.js";
import { procedures, type Procedure } from "./procedures.js";
import { icdTitles, lineCodes } from "./icd10.js";
import { ANALYTES, normalizeUnit } from "./analytes.js";
import { cardioStudies, ultrasoundStudies, imagingStudies, type ImagingEntry, type UsgEntry, computeIndices, currentMedications, splitDrugLines, doctorDiagnoses, historyByDocument, summarizePanels, vitalsFromItems, type CardioEntry, type HistoryDocEntry, type MedsNow, type PanelSummary, type VitalRow } from "./panels.js";

export interface DashPoint {
  date: string;
  value: number | null;
  text: string;
  cmp: string | null;
  lo: number | null;
  hi: number | null;
  ref: string | null;
  out: "high" | "low" | null;
  doc: number;
  lab: string | null;
  /** The value as printed, when it was shown in another form ("0,132" printed as a fraction with "%"). */
  printed?: string;
  /** The same note in Czech. */
  printed_cs?: string;
}

const fmtNum = (v: number) => String(Math.round(v * 1000) / 1000).replace(".", ",");

/**
 * Some labs print a percentage as a fraction but label it "%": RDW "0,132 %" with norm "0,1 - 0,152".
 * When the value AND the printed norm are both ≤ 1 under "%", it is a fraction: shown ×100 (13,2 %),
 * with the printed form kept next to it — never changed silently.
 */
export function fractionAsPercent(unit: string | null, value: number | null, lo: number | null, hi: number | null): boolean {
  return unit === "%" && value !== null && value > 0 && value <= 1 && hi !== null && hi <= 1 && (lo === null || lo < hi);
}

export interface DashSeries {
  key: string;
  analyte_id: string | null;
  name: string;
  unit: string | null;
  points: DashPoint[];
  /** An index computed by the program from other values (not printed by a lab). */
  computed?: boolean;
  /** Group of a computed index. */
  panel?: string;
}

export interface DashItem {
  date: string;
  doc: number;
  docType: string;
  who: string | null;
  section: string;
  quote: string;
  icd10: string | null;
  drug: string | null;
  dose: string | null;
}

export interface DashboardData {
  /** No name and no birth date: only what is needed to read the numbers. */
  patient: { id: number; age: number | null; sex: "female" | "male" | null; insurance_last4: string | null };
  generated_at: string;
  documents: number;
  /** Documents imported from automatic checks only, without a person's confirmation. */
  unconfirmed_documents: number;
  series: DashSeries[];
  items: DashItem[];
  /** Drugs from conclusions, one course per drug, with prescription dates and doses. */
  courses: MedCourse[];
  /** Per drug: first prescription, stops and restarts, and where it is missing from a later list (no repeats). */
  med_history: DrugHistory[];
  /** Indices computed from values measured on the same date (lipid ratios, NLR). */
  computed: DashSeries[];
  /** Related analytes grouped, each with a plain summary of what is out of range. */
  panels: PanelSummary[];
  /** Czech versions of the summaries and section titles (the «Čeština» switch). */
  cs: { panels: PanelSummary[]; categories: { id: string; title: string; keys: string[] }[] };
  /** Usual lab-report sections for the table of all results. */
  categories: { id: string; title: string; keys: string[] }[];
  /** Diagnoses and conclusions from doctors, newest first. */
  diagnoses: { date: string; text: string; who: string | null; icd10: string | null }[];
  /** Anamnesis, diagnoses and complaints from the doctors' conclusions, one list each, grouped by document. */
  history: { anamnesis: HistoryDocEntry[]; diagnoses: HistoryDocEntry[]; complaints: HistoryDocEntry[] };
  /** Complaints in the patient's own words, written by hand (not from a document), in the order written. */
  own_complaints: { id: number; text: string; date: string }[];
  /** Every document of the patient by number: what it is, where and when (shown instead of «документ №N»). */
  docs: Record<number, { date: string; type: string; spec: string | null; inst: string | null }>;
  /** What the patient takes now: the drugs of the latest medication list, with doses. */
  meds_now: MedsNow;
  /** Blood pressure, pulse, height, weight and BMI from the examinations, newest first. */
  vitals: VitalRow[];
  /** ECG, echocardiography, Holter ECG and ABPM descriptions, one entry per document and kind, newest first. */
  cardio: CardioEntry[];
  /** Cardiology by treatment periods: the heart-drug scheme from the drug history, cut at every change, with the studies and BP / pulse of each period; newest first. */
  cardio_periods: CardioPeriod[];
  /** Ultrasound of the other organs (abdomen, kidneys, prostate, scrotum…), one entry per document, newest first. */
  usg: UsgEntry[];
  /** X-ray, CT, MRI, densitometry, scintigraphy: one entry per document and kind, newest first. */
  imaging: ImagingEntry[];
  /** Operations and procedures the documents report as done, with what they say about the result; newest first. */
  procedures: Procedure[];
  /** Database document id → the page with the original (only when served by the app). */
  doc_links?: Record<number, string>;
  /** Russian text for what the documents print in another language (quotes, doses, analyte names, units, specialties). */
  ru: Record<string, string>;
  /** Czech text for what was written by hand in Russian (the patient's own complaints, notes on drug intake). */
  cs_text?: Record<string, string>;
  /** Official ICD-10 titles (Russian, Czech) of the codes the documents print. */
  icd: Record<string, { ru: string; cs: string }>;
  /** Statement text → the ICD-10 codes it carries (its own field and the ones written in the text). */
  icd_codes: Record<string, string[]>;
  /** Drugs set by hand as taken every day from a date (drug id → ISO date): later "obden" lists are not shown with the charts. */
  daily_from?: Record<string, string>;
  /** Every drug × analyte pair: last value before the first prescription and values after it. */
  links: BeforeAfter[];
  /** Latest saved review; `stale` = the data changed after it was written. */
  review?: (VerifiedReview & { stale: boolean }) | null;
  /** Latest fresh-research block (PubMed). */
  research?: (ResearchResult & { stale: boolean }) | null;
}

function outOfRange(v: number | null, cmp: string | null, lo: number | null, hi: number | null): "high" | "low" | null {
  if (v === null) return null;
  // "<0.5" with an upper limit of 5 is fine; "<0.5" against a lower limit cannot be judged.
  if (hi !== null && v > hi && !(cmp === "<" || cmp === "<=")) return "high";
  if (lo !== null && v < lo && !(cmp === ">" || cmp === ">=")) return "low";
  return null;
}

/** Full years on `today` (ISO) from a birth date as printed: "7.4.1981", "07.04.1981" or "1981-04-07". */
export function ageOn(birth: string | null, today: string): number | null {
  if (!birth) return null;
  // Only the year is known: the age is approximate (may be one year more than the real one).
  const yearOnly = /^\s*(\d{4})\s*$/.exec(birth);
  if (yearOnly) return +today.slice(0, 4) - +yearOnly[1];
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(birth);
  const d = m ? null : /(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(birth);
  const [y, mo, da] = m ? [+m[1], +m[2], +m[3]] : d ? [+d[3], +d[2], +d[1]] : [NaN, NaN, NaN];
  if (!y) return null;
  const [ty, tm, td] = today.split("-").map(Number);
  return ty - y - (tm < mo || (tm === mo && td < da) ? 1 : 0);
}

/** "44 года" / "41 год" / "68 лет". */
export function yearsWord(n: number): string {
  return `${n} ${n % 10 === 1 && n % 100 !== 11 ? "год" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "года" : "лет"}`;
}

/**
 * "Пациентка № 1111, 44 года" — the overview never shows the name. The number is the last 4 digits
 * of the insurance number: the patient's number in this app.
 */
/** "44 let" / "41 let" / "1 rok" / "2 roky". */
export function yearsWordCs(n: number): string {
  return `${n} ${n === 1 ? "rok" : n >= 2 && n <= 4 ? "roky" : "let"}`;
}

export function patientLabel(p: DashboardData["patient"], lang: "ru" | "cs" = "ru"): string {
  if (lang === "cs") {
    const who = p.sex === "female" ? "Pacientka" : p.sex === "male" ? "Pacient" : "Pacient(ka)";
    return `${who}${p.insurance_last4 ? ` č. ${p.insurance_last4}` : ""}${p.age === null ? "" : `, ${yearsWordCs(p.age)}`}`;
  }
  const who = p.sex === "female" ? "Пациентка" : p.sex === "male" ? "Пациент" : "Пациент(ка)";
  return `${who}${p.insurance_last4 ? ` № ${p.insurance_last4}` : ""}${p.age === null ? "" : `, ${yearsWord(p.age)}`}`;
}

export function buildDashboardData(store: Store, patientId: number): DashboardData {
  const p = store.getPatient(patientId);
  if (!p) throw new Error(`Пациента с id ${patientId} нет в базе`);
  const groups = new Map<string, DashSeries>();
  const values = store.allLabValues(patientId);
  // Unit as normalized today (older rows were stored before e.g. "mmol/m" → "mmol/mol").
  const unitOf = (v: (typeof values)[number]) => normalizeUnit(v.unit) ?? v.unit_norm ?? "";
  // Unknown analytes: "S_Sodik" and "S_Sodík" are the same printed name.
  const nameKey = (v: (typeof values)[number]) => v.analyte_id ?? v.analyte.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const unitsSeen = new Map<string, Set<string>>();
  for (const v of values) {
    const u = unitOf(v);
    if (u && v.analyte_id) (unitsSeen.get(v.analyte_id) ?? unitsSeen.set(v.analyte_id, new Set()).get(v.analyte_id)!).add(u);
  }
  /**
   * A value printed without a unit (in the text of a discharge report) joins its analyte's series only when
   * exactly one of that analyte's units makes the number physically possible: WBC "7,6" → 10^9/l,
   * neutrophils "4,40" → 10^9/l (not the fraction "1"). Otherwise it stays a series of its own.
   */
  const unitForUnitless = (v: (typeof values)[number]): string => {
    const info = v.analyte_id ? ANALYTES.find((a) => a.id === v.analyte_id) : undefined;
    if (!info || v.value === null) return "";
    const fits = [...(unitsSeen.get(info.id) ?? [])].filter((u) => {
      const r = info.units[u];
      return r && v.value! >= r[0] && v.value! <= r[1];
    });
    if (fits.length === 1) return fits[0];
    // "B-NEU-ABS", "Neutrofily abs." — an absolute count: the 10^9/l series, not the percent one
    if (info.differential && /(^|[^\p{L}])abs\b|#/iu.test(v.analyte) && fits.includes("10^9/l")) return "10^9/l";
    return "";
  };
  for (const v of values) {
    // Different units are different series: values are never converted silently.
    const unit = unitOf(v) || unitForUnitless(v);
    const key = `${nameKey(v)}|${unit}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, analyte_id: v.analyte_id, name: v.analyte, unit: v.unit, points: [] }));
    if (v.unit || !g.unit) g.name = v.analyte; // latest printed name; a lab-sheet name wins over a text-only one
    g.unit = v.unit ?? g.unit;
    if (fractionAsPercent(v.unit_norm, v.value, v.ref_low, v.ref_high)) {
      const x = (n: number | null) => (n === null ? null : Math.round(n * 100000) / 1000);
      const lo = x(v.ref_low), hi = x(v.ref_high), value = x(v.value)!;
      g.points.push({
        date: v.doc_date, value, text: fmtNum(value), cmp: v.comparator, lo, hi,
        ref: `${lo !== null ? fmtNum(lo) : ""} - ${hi !== null ? fmtNum(hi) : ""}`,
        out: outOfRange(value, v.comparator, lo, hi), doc: v.document_id, lab: v.institution,
        printed: `в бланке ${v.value_text}${v.ref_text ? ` (норма ${v.ref_text})` : ""} — доля, пересчитано в %`,
        printed_cs: `ve zprávě ${v.value_text}${v.ref_text ? ` (norma ${v.ref_text})` : ""} — podíl, přepočteno na %`,
      });
      continue;
    }
    g.points.push({
      date: v.doc_date,
      value: v.value,
      text: v.value_text,
      cmp: v.comparator,
      lo: v.ref_low,
      hi: v.ref_high,
      ref: v.ref_text,
      // a mark set by hand where the document prints no norm wins; it is said so next to the value
      out: v.flag_by_hand ?? outOfRange(v.value, v.comparator, v.ref_low, v.ref_high),
      doc: v.document_id,
      lab: v.institution,
      ...(v.flag_by_hand ? {
        printed: `${v.flag_by_hand === "low" ? "понижено" : "повышено"} — отмечено вручную, в документе нормы нет`,
        printed_cs: `${v.flag_by_hand === "low" ? "snížená hodnota" : "zvýšená hodnota"} — zadáno ručně, dokument normu neuvádí`,
      } : {}),
    });
  }
  const items: DashItem[] = store.items(patientId).map((i) => ({
    date: i.doc_date,
    doc: i.document_id,
    docType: i.doc_type,
    who: i.study_type ?? i.doctor_specialty,
    section: i.section,
    quote: i.quote,
    icd10: i.icd10,
    drug: i.drug,
    dose: i.dose,
  }));
  const series = [...groups.values()];
  // "Pregabalin 75mg 2-0-3, Sorvasta 20mg 1-0-0": each drug of a line gets its own course (the timeline keeps the line)
  const courses = buildCourses(splitDrugLines(items));
  const computed = computeIndices(series);
  const medHistory = drugHistories(courses, items, store.actualIntake(patientId));
  applyStops(courses, medHistory);
  const vitals = vitalsFromItems(items, store.heights(patientId));
  const cardio = cardioStudies(items, store.translations("ru"));
  return {
    patient: { id: p.id, age: ageOn(p.birth_date, new Date().toISOString().slice(0, 10)), ...store.getProfile(p.id) },
    generated_at: new Date().toISOString(),
    documents: store.listDocuments(patientId).length,
    unconfirmed_documents: store.listDocuments(patientId).filter((d) => !d.confirmed_at).length,
    series,
    items,
    courses,
    med_history: medHistory,
    links: beforeAfter(courses, series),
    daily_from: store.dailyFrom(patientId),
    computed,
    panels: byHandStatus(summarizePanels(series, computed), store.panelStatus(patientId)),
    categories: categorize(series),
    cs: { panels: byHandStatus(summarizePanels(series, computed, "cs"), store.panelStatus(patientId)), categories: categorize(series, "cs") },
    diagnoses: doctorDiagnoses(items),
    docs: Object.fromEntries(store.listDocuments(patientId).map((d) => [d.id, { date: d.doc_date, type: d.doc_type, spec: d.study_type ?? d.doctor_specialty, inst: d.institution }])),
    meds_now: currentMedications(items, store.actualIntake(patientId)),
    own_complaints: store.ownComplaints(patientId),
    vitals,
    cardio,
    cardio_periods: cardioPeriods(courses, medHistory, cardio, vitals, items),
    procedures: procedures(items),
    usg: ultrasoundStudies(items, store.translations("ru")),
    imaging: imagingStudies(items, store.translations("ru")),
    ru: store.translations("ru"),
    cs_text: store.translations("cs"),
    icd: icdTitles(items.flatMap((i) => lineCodes(i.icd10, i.quote))),
    icd_codes: Object.fromEntries(items.map((i) => [i.quote, lineCodes(i.icd10, i.quote)] as const).filter(([, c]) => c.length)),
    history: (() => {
      // lines hidden by hand are left out of these two blocks only (the timeline keeps them)
      const hidden = new Set(store.hiddenHistory(patientId).map((h) => `${h.section}\u0000${h.quote}`));
      const rows = store.items(patientId, ["anamnesis", "diagnosis", "complaint"]).filter((r) => !hidden.has(`${r.section}\u0000${r.quote}`));
      const ru = store.translations("ru");
      return { anamnesis: historyByDocument(rows, "anamnesis", ru), diagnoses: historyByDocument(rows, "diagnosis", ru), complaints: historyByDocument(rows, "complaint", ru) };
    })(),
  };
}


/** The colour of a health group set by hand for the patient (red «внимание» → yellow «есть отклонения»); the findings stay as computed. */
function byHandStatus(panels: PanelSummary[], set: Record<string, string>): PanelSummary[] {
  return panels.map((p) => (set[p.id] && p.status !== "nodata" ? { ...p, status: set[p.id] as PanelSummary["status"], status_by_hand: true } : p));
}
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderDashboard(data: DashboardData): string {
  // "<" is escaped so "</script>" inside a quote cannot end the data block; U+2028/2029 break old JS parsers.
  const json = JSON.stringify({ ...data, patient_label: patientLabel(data.patient), patient_label_cs: patientLabel(data.patient, "cs") })
    .replace(/</g, "\\u003c")
    .split(String.fromCharCode(0x2028)).join(" ")
    .split(String.fromCharCode(0x2029)).join(" ");
  return `<!DOCTYPE html>
<html lang="ru" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<script>
  // Dark theme by default; the reader's own choice (the "Тема" button) is remembered.
  try { var t = localStorage.getItem("health-kite-theme"); if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t); } catch (e) {}
</script>
<title>health-kite — сводка анализов</title>
<style>
.viz-root {
  color-scheme: light;
  --page: #f9f9f9; --surface-1: #ffffff; --text-primary: #191919; --text-secondary: #666666;
  --grid: #e7e7e7; --axis: #c2c2c2; --band: #efefef; --norm-fill: rgba(0,138,23,0.14); --norm-line: rgba(0,138,23,0.6); --border: rgba(11,11,11,0.10);
  --series-1: #257de0; --c1:#257de0;--c2:#f47230;--c3:#00b894;--c4:#f2a600;--c5:#ee7fac;--c6:#008a17;--c7:#6a4ce2;--c8:#ec4647; --critical: #dc3c3d; --warning: #fbb315; --serious: #f18a59; --good-text: #006c10; --med: #00b894;
  --chart-line: #4a4a4a; --pt-ok: #1a9e3a;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --page: #0b0b0b; --surface-1: #191919; --text-primary: #efefef; --text-secondary: #9c9c9c;
    --grid: #303030; --axis: #474747; --band: #262626; --norm-fill: rgba(83,197,86,0.16); --norm-line: rgba(83,197,86,0.65); --border: rgba(255,255,255,0.10);
    --series-1: #338ced; --good-text: #53c556; --med: #00a888; --c1:#338ced;--c2:#e76624;--c3:#00a888;--c4:#d28e05;--c5:#e24d8b;--c6:#0aac23;--c7:#9887ef;--c8:#eb6263;
    --chart-line: #ffffff; --pt-ok: #53c556;
  }
}
:root[data-theme="dark"] .viz-root {
  color-scheme: dark;
  --page: #0b0b0b; --surface-1: #191919; --text-primary: #efefef; --text-secondary: #9c9c9c;
  --grid: #303030; --axis: #474747; --band: #262626; --norm-fill: rgba(83,197,86,0.16); --norm-line: rgba(83,197,86,0.65); --border: rgba(255,255,255,0.10);
  --series-1: #338ced; --good-text: #53c556; --med: #00a888; --c1:#338ced;--c2:#e76624;--c3:#00a888;--c4:#d28e05;--c5:#e24d8b;--c6:#0aac23;--c7:#9887ef;--c8:#eb6263;
    --chart-line: #ffffff; --pt-ok: #53c556;
}
* { box-sizing: border-box; }
body { margin: 0; }
.viz-root { font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text-primary); background: var(--page); min-height: 100vh; padding: 24px; }
h1 { font-size: 22px; margin: 0; } h2 { font-size: 17px; margin: 28px 0 10px; }
details.sec { margin: 0; font-size: inherit; }
details.sec > summary { list-style: none; display: flex; align-items: center; gap: 10px; min-height: 48px; margin: 16px 0 8px; color: var(--text-primary); border-bottom: 1px solid var(--grid); -webkit-tap-highlight-color: transparent; user-select: none; }
details.sec > summary::-webkit-details-marker { display: none; }

details.sec > summary h2 { margin: 0; padding: 8px 0; }
details.sec:not([open]) > summary { opacity: .85; }
.filters .secall { min-height: 36px; }
details.sec > summary h2 { flex: 1; }
.sectg { flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: 120px; min-height: 40px; padding: 0 16px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface-1); color: var(--text-primary); font-size: 14px; font-weight: 600; }
.sectg::after { content: "▾"; margin-left: 8px; font-size: 13px; }
details.sec[open] > summary .sectg::after { content: "▴"; }
details.sec > summary:hover .sectg, details.sec > summary:focus-visible .sectg { border-color: var(--series-1); }
.sectg .o { display: none; } details.sec[open] > summary .sectg .o { display: inline; } details.sec[open] > summary .sectg .c { display: none; }
.secend { display: flex; justify-content: center; margin: 14px 0 6px; }
.secclose { -webkit-appearance: none; appearance: none; display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 22px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface-1); color: var(--text-primary); font: inherit; font-size: 14px; font-weight: 600; box-shadow: none; cursor: pointer; }
.secclose:hover, .secclose:focus-visible { border-color: var(--series-1); }
.secclose:active { background: var(--band); }
.sub { color: var(--text-secondary); margin: 2px 0 16px; }
.filters { display: flex; gap: 8px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
.filters select, .filters button { font: inherit; padding: 5px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-1); color: var(--text-primary); }
#range { margin: 0 4px; }
.history { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(420px, 100%), 1fr)); gap: 12px; }
.history.one { grid-template-columns: 1fr; } .history li .src { color: var(--text-secondary); font-size: 12px; } .history li .src a { color: var(--series-1); }
.history .hcard h3 { display: block; margin-bottom: 2px; } .history .role { color: var(--text-secondary); font-size: 12px; margin-bottom: 6px; }
.history li .d { color: var(--text-secondary); font-size: 12px; margin-right: 4px; } .history li .hl { display: block; } .history li .hl::before { content: \"• \"; color: var(--text-secondary); } .history .cs { color: var(--text-secondary); font-size: 12px; display: block; }
.langsw { display: inline-flex; gap: 0; margin-left: 8px; vertical-align: middle; }
.langsw button { font: inherit; font-size: 12px; padding: 2px 9px; border: 1px solid var(--border); background: var(--surface-1); color: var(--text-secondary); cursor: pointer; }
.langsw button:first-child { border-radius: 6px 0 0 6px; } .langsw button:last-child { border-radius: 0 6px 6px 0; border-left: 0; }
.langsw button.on { color: var(--text-primary); background: var(--band); }
.card, .alerts, .timeline { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.card, .alerts, .timeline { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.tile .label { color: var(--text-secondary); font-size: 13px; } .tile .value { font-size: 26px; font-weight: 600; margin-top: 2px; }
.alerts ul { margin: 0; padding: 0; list-style: none; } .alerts li { padding: 4px 0; display: flex; gap: 8px; align-items: baseline; }
.badge.exp { background: transparent; color: var(--text-secondary); border: 1px solid var(--text-secondary); font-weight: 500; vertical-align: middle; margin-left: 6px; }
/* explanations under the section titles are not shown (the patient asked for the data only) */
.note.intro { display: none; }
.badge { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: var(--critical); color: #fff; white-space: nowrap; }
.muted { color: var(--text-secondary); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr)); gap: 12px; }
.card h3 { font-size: 15px; margin: 0; font-weight: 600; } .card .meta { color: var(--text-secondary); font-size: 12px; margin-bottom: 6px; }
.chart { position: relative; }
.chart svg { display: block; width: 100%; overflow: visible; }
.chart svg:focus-visible { outline: 2px solid var(--series-1); outline-offset: 2px; border-radius: 4px; }
.axis text, .tick { fill: var(--text-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
.endlabel { fill: var(--text-primary); font-size: 12px; font-weight: 600; }
.bandlabel { fill: var(--good-text); font-size: 10px; font-weight: 600; }
.tip { position: absolute; pointer-events: none; background: var(--surface-1); border: 1px solid var(--border); border-radius: 8px; padding: 6px 9px; font-size: 12px; box-shadow: 0 4px 14px rgba(0,0,0,.12); white-space: nowrap; display: none; z-index: 2; }
.tip .v { font-size: 14px; font-weight: 700; } .tip .k { display: inline-block; width: 12px; height: 2px; background: var(--series-1); vertical-align: middle; margin-right: 6px; }
.tip .k.out { background: var(--critical); } .tip .k.out.lo { background: var(--series-1); }
details { margin-top: 6px; font-size: 12px; } summary { cursor: pointer; color: var(--text-secondary); }
table { border-collapse: collapse; width: 100%; margin-top: 4px; } th, td { text-align: left; padding: 3px 6px; border-bottom: 1px solid var(--grid); font-variant-numeric: tabular-nums; }
.note { color: var(--text-secondary); font-size: 12px; margin-top: 4px; }
.timeline .doc.hl { background: color-mix(in srgb, var(--series-1) 12%, transparent); transition: background .4s; }
.timeline .doc { scroll-margin-top: 12px; }
.timeline .doc { padding: 10px 0; border-bottom: 1px solid var(--grid); } .timeline .doc:last-child { border-bottom: 0; }
.timeline .when { font-weight: 600; }
.timeline details.doc { font-size: 14px; margin-top: 0; } .timeline details.doc > summary.when { font-size: 15px; color: var(--text-primary); } .timeline .sec { color: var(--text-secondary); font-size: 12px; margin-top: 6px; }
.timeline ul { margin: 2px 0 0; padding-left: 18px; }
.empty { color: var(--text-secondary); padding: 20px 0; }
.foot { color: var(--text-secondary); font-size: 12px; margin-top: 28px; }
.review { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.review .summary { font-size: 15px; margin: 0 0 6px; }
.review h3.rev-sec { font-size: 16px; margin: 16px 0 6px; padding-top: 8px; border-top: 1px solid var(--border); }
.finding { border-top: 1px solid var(--grid); padding: 12px 0; } .finding:first-of-type { border-top: 0; }
.finding h4 { margin: 4px 0 2px; font-size: 15px; } .finding p { margin: 4px 0; }
.sev { display: inline-flex; gap: 4px; font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; }
.sev.discuss_soon { background: var(--serious); color: #fff; } .sev.attention { background: var(--warning); color: #0b0b0b; }
.sev.info { background: var(--band); color: var(--text-primary); }
.ver { font-size: 12px; margin-left: 6px; } .ver.verified { color: var(--good-text); } .ver.check { color: var(--text-primary); }
.ev li.cur { color: var(--text-primary); font-weight: 600; background: var(--band); border-left: 3px solid var(--series-1); border-radius: 4px; margin-left: -8px; padding: 1px 6px; list-style-position: inside; }
.ev li.stop { color: var(--critical); }
.ev { font-size: 12px; color: var(--text-secondary); margin: 4px 0 0; padding-left: 18px; }
.q { margin-top: 6px; } .q b { font-weight: 600; }
.medlabel { fill: var(--text-secondary); font-size: 11px; }
.meds .controls { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
.meds select { font: inherit; padding: 4px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-1); color: var(--text-primary); }
.meds .pairs { display: grid; grid-template-columns: 1fr; gap: 14px; }
/* A drug chart is its own collapsible block: full width, large text, a tap on the plot shows the value. */
details.cat.pair { margin-bottom: 0; font-size: 14px; }
details.cat.pair > summary { align-items: flex-start; min-height: 52px; }
details.cat.pair .ptitle { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 17px; }
details.cat.pair .ptitle .meta { font-size: 14px; }
details.cat.pair .pbody { padding: 4px 16px 14px; border-top: 1px solid var(--grid); }
.chart svg { touch-action: pan-y; }
.chart svg.big .axis text, .chart svg.big .tick { font-size: 14px; }
.chart svg.big .endlabel { font-size: 16px; }
.chart svg.big .bandlabel { font-size: 13px; }
.chart svg.big .medlabel { font-size: 14px; fill: var(--text-primary); }
.chart svg:not(.big) .axis text, .chart svg:not(.big) .tick { font-size: 12px; }
.chart svg:not(.big) .endlabel { font-size: 13px; }
.chart svg:not(.big) .medlabel { font-size: 12px; }
.tip { font-size: 14px; }
.ba { font-size: 13px; margin-top: 6px; } .ba b { font-weight: 600; }
.ba ul.seq { list-style: none; margin: 4px 0 6px; padding: 0; font-size: 16px; }
.ba ul.seq li { display: flex; gap: 14px; padding: 3px 0; border-bottom: 1px solid var(--grid); }
.ba ul.seq li .d { min-width: 96px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.ba ul.seq li .v { font-weight: 600; font-variant-numeric: tabular-nums; }
.ba ul.seq li.out .v { color: var(--critical); } .ba ul.seq li.out.lo .v { color: var(--series-1); }
.ba ul.seq li { flex-wrap: wrap; align-items: baseline; }
.ba ul.seq li .v { min-width: 130px; }
.ba ul.seq li .dz { color: var(--text-primary, inherit); }
.ba ul.seq li .dz small { color: var(--text-secondary); font-size: 13px; margin-left: 6px; }
.sumwrap { overflow-x: auto; margin: 6px 0 14px; }
table.sumt { border-collapse: collapse; font-size: 16px; font-variant-numeric: tabular-nums; }
table.sumt th { text-align: left; font-size: 13px; font-weight: 600; color: var(--text-secondary); padding: 4px 14px 6px 0; border-bottom: 1px solid var(--grid); vertical-align: bottom; }
table.sumt td { padding: 4px 14px 4px 0; border-bottom: 1px solid var(--grid); white-space: nowrap; }
table.sumt td.dz { white-space: normal; min-width: 150px; font-size: 15px; }
table.sumt td.d { color: var(--text-secondary); }
table.sumt td.v { font-weight: 600; }
table.sumt td.v.out { color: var(--critical); } table.sumt td.v.out.lo { color: var(--series-1); }
.periods { margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
.period { border-left: 3px solid var(--accent, #4a7bd0); padding: 4px 0 4px 10px; }
.period .when { font-weight: 600; }
.period ul { margin: 2px 0 2px 18px; padding: 0; }
.period .res { margin-top: 2px; }
.period .res ul { margin-top: 2px; } .period .res li.own { font-weight: 600; }
.period .miss { color: #b4531f; font-weight: 600; }
.caution { font-size: 12px; color: var(--text-secondary); margin-top: 4px; }
.course { padding: 8px 0; border-top: 1px solid var(--grid); } .course:first-child { border-top: 0; }
.swatch { display: inline-block; width: 14px; height: 6px; border-radius: 3px; background: var(--med); margin-right: 6px; vertical-align: middle; }
.study { padding: 10px 0; border-top: 1px solid var(--grid); } .study:first-of-type { border-top: 0; }
.study .topic { display: inline-block; font-size: 12px; padding: 1px 8px; border-radius: 999px; background: var(--band); }
.study .t { font-weight: 600; margin: 4px 0 2px; } .study .src { font-size: 12px; color: var(--text-secondary); }
.study p { margin: 4px 0; } .study a { color: var(--series-1); word-break: break-all; font-size: 13px; }
.health { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(360px, 100%), 1fr)); gap: 12px; }
.hcard { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
.hcard h3 { margin: 0 0 6px; font-size: 15px; display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
.cardio { display: flex; flex-direction: column; gap: 10px; }
.cardio .hcard h3 { justify-content: flex-start; flex-wrap: wrap; } .cardio .kind { font-weight: 600; } .cardio .src { font-size: 12px; font-weight: 400; color: var(--text-secondary); }
.cardio .src a { color: var(--series-1); }
.cperiods { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; }
table.cpt { margin: 0; width: 100%; table-layout: fixed; font-size: 14px; line-height: 1.4; }
table.cpt th { font-size: 13px; font-weight: 600; color: var(--text-secondary); padding: 10px 10px 6px; vertical-align: bottom; }
table.cpt th:nth-child(1) { width: 15%; } table.cpt th:nth-child(2) { width: 27%; }
table.cpt td { vertical-align: top; padding: 10px; overflow-wrap: anywhere; }
table.cpt tr.now td { background: color-mix(in srgb, var(--series-1) 6%, transparent); }
table.cpt td.per .dt { font-weight: 600; white-space: nowrap; } table.cpt td.per .who { color: var(--text-secondary); font-size: 12px; margin-top: 4px; }
table.cpt ul { margin: 0; padding-left: 16px; } table.cpt li { margin: 2px 0; }
table.cpt .chg { font-weight: 600; } table.cpt .stopd { color: var(--text-secondary); text-decoration: line-through; }
table.cpt .blk { margin-bottom: 8px; } table.cpt .blk:last-child { margin-bottom: 0; }
table.cpt .bt { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .03em; color: var(--text-secondary); margin-bottom: 2px; }
table.cpt .cst { margin-bottom: 4px; } table.cpt .cst .d { font-weight: 600; }
table.cpt .sym ul { font-size: 13px; }
table.cpt tr.base td { background: color-mix(in srgb, var(--text-secondary) 6%, transparent); }
table.cpt .shd { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
table.cpt .cnote { font-weight: 400; font-size: 12px; color: var(--text-secondary); }
table.cpt .stopli { color: var(--text-secondary); }
table.cpt .tmp { margin-top: 6px; font-size: 12px; color: var(--text-secondary); font-style: italic; } table.cpt .tmp b { font-weight: 600; }
.procs-ok { color: var(--text-secondary); }
@media (max-width: 640px) {
  table.cpt, table.cpt tbody, table.cpt tr, table.cpt td { display: block; width: auto; }
  table.cpt tr:first-child { display: none; }
  table.cpt tr { border-bottom: 2px solid var(--border); }
  table.cpt td { border-bottom: 0; padding: 6px 10px; }
  table.cpt td.per .dt { display: inline; margin-right: 4px; }
}
.hcard ul { margin: 0; padding-left: 18px; } .hcard li { margin: 2px 0; font-size: 13px; }
.st { font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; white-space: nowrap; }
.st.alert { background: var(--critical); color: #fff; } .st.attention { background: var(--warning); color: #0b0b0b; } .st.ok { background: var(--band); color: var(--good-text); } .st.nodata { background: var(--band); color: var(--text-secondary); }
.panel { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; }
.panel > h3 { margin: 0; font-size: 16px; } .panel .about { color: var(--text-secondary); font-size: 13px; margin: 4px 0 10px; }
.panel .grid { margin-top: 8px; } .panel table { margin-top: 8px; }
.calc { font-size: 11px; color: var(--text-secondary); border: 1px solid var(--border); border-radius: 999px; padding: 0 6px; margin-left: 6px; }
.stale { background: var(--band); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
.cats { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; }
.cats a { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 6px 12px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-1); color: var(--text-primary); text-decoration: none; font-size: 14px; }
.cats a .n { color: var(--text-secondary); font-size: 12px; } .cats a .hi { color: var(--critical); font-size: 12px; font-weight: 700; } .cats a .lo { color: var(--series-1); font-size: 12px; font-weight: 700; }
details.cat { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; margin-bottom: 12px; scroll-margin-top: 12px; }
details.cat > summary { display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 10px 16px; font-size: 16px; font-weight: 600; color: var(--text-primary); cursor: pointer; }
details.cat > summary .meta { font-size: 13px; font-weight: 400; color: var(--text-secondary); }
/* A closed table says it can be opened: an outlined chevron at the right of the title (turned up when open), a tint on hover. */
details.cat > summary { list-style: none; border-radius: 10px; } details.cat > summary::-webkit-details-marker { display: none; }
details.cat > summary:hover, details.cat > summary:focus-visible { background: var(--band); outline: none; }
details.cat > summary::after { content: "▾"; margin-left: auto; flex: none; width: 24px; height: 24px; box-sizing: border-box; display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--text-secondary); border-radius: 50%; color: var(--text-primary); font-size: 14px; line-height: 1; font-weight: 400; transition: transform .2s; }
details.cat[open] > summary::after { transform: rotate(180deg); }
details.cat[open] > summary { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.ltwrap { overflow-x: auto; -webkit-overflow-scrolling: touch; border-top: 1px solid var(--grid); }
/* Nothing wider than the screen (tablet with large text): blocks shrink, charts scale, other tables scroll inside themselves. */
.card, .hcard, .chart, .ba, h1, h2, h3, details { min-width: 0; max-width: 100%; }
.chart svg { max-width: 100%; height: auto; }
table:not(.lt) { display: block; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
table.lt { border-collapse: separate; border-spacing: 0; width: max-content; min-width: 100%; margin: 0; font-size: 14px; }
table.lt th, table.lt td { padding: 9px 12px; border-bottom: 1px solid var(--grid); white-space: nowrap; font-variant-numeric: tabular-nums; }
table.lt thead th { font-size: 12px; font-weight: 600; color: var(--text-primary); text-align: right; background: var(--band); border-bottom: 1px solid var(--axis); }
table.lt td.v { text-align: right; }
/* The name and the norm stay in view while the dates scroll: both columns are fixed-width and sticky. */
table.lt { --nmw: 120px; --refw: 76px; }
table.lt td.v { padding-left: 7px; padding-right: 7px; }
table.lt .nm { position: sticky; left: 0; z-index: 1; background: var(--surface-1); text-align: left; white-space: normal; overflow-wrap: anywhere;
  box-sizing: border-box; width: var(--nmw); min-width: var(--nmw); max-width: var(--nmw); padding: 6px 4px 6px 6px; line-height: 1.25; }
table.lt .ref { position: sticky; left: var(--nmw); z-index: 1; background: var(--surface-1); white-space: normal;
  box-sizing: border-box; width: var(--refw); min-width: var(--refw); max-width: var(--refw); padding: 6px 4px; line-height: 1.25; box-shadow: 1px 0 0 var(--grid); }
table.lt thead .nm, table.lt thead .ref { z-index: 2; background: var(--band); }
table.lt .nm .u { display: block; font-size: 12px; color: var(--text-secondary); }
table.lt td.ref { color: var(--text-secondary); font-size: 12px; text-align: left; }
table.lt td.v.out { font-weight: 700; }
table.lt td.v.out .f { display: inline-block; margin-left: 4px; padding: 0 5px; border-radius: 999px; background: var(--critical); color: #fff; font-size: 11px; font-weight: 700; }
table.lt td.v.out .f.lo { background: var(--series-1); }
table.lt td.empty { color: var(--axis); text-align: center; }
table.lt tbody tr:hover td { background: var(--band); }
@media (max-width: 1100px) { table.lt { font-size: 15px; } table.lt th, table.lt td { padding: 10px 8px; } } 
.hcard.open { cursor: pointer; transition: border-color .15s; } .hcard.open:hover, .hcard.open:focus-visible { border-color: var(--series-1); outline: none; }
#health .hcard { display: flex; flex-direction: column; }
#health .hcard .more { margin-top: auto; padding-top: 10px; }
.hcard .more span { display: inline-block; background: var(--series-1); color: #fff; font-size: 13px; font-weight: 600; padding: 7px 14px; border-radius: 8px; transition: filter .15s, transform .15s; }
.hcard.open:hover .more span, .hcard.open:focus-visible .more span { filter: brightness(1.15); transform: translateY(1px); }
.hcard .more .chartlink { color: var(--text-secondary); }
table.lt tr.hl th, table.lt tr.hl td { background: color-mix(in srgb, var(--series-1) 25%, var(--surface-1)); transition: background .4s; }
.gbtn { font: inherit; font-size: 13px; padding: 3px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-1); color: var(--series-1); cursor: pointer; margin-left: 8px; }
dialog.group { width: min(1200px, 96vw); max-height: 94vh; border: 1px solid var(--border); border-radius: 12px; background: var(--surface-1); color: var(--text-primary); padding: 16px 20px; }
dialog.group::backdrop { background: rgba(0,0,0,.6); }
dialog.group .top { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
dialog.group h3 { margin: 0; font-size: 18px; }
dialog.group .x { font: inherit; font-size: 20px; line-height: 1; background: none; border: 0; color: var(--text-secondary); cursor: pointer; }
.gbody { display: flex; gap: 16px; align-items: flex-start; margin-top: 10px; }
.gbody .chart { flex: 1; min-width: 0; }
.legend { width: 270px; flex: none; display: flex; flex-direction: column; gap: 2px; max-height: 66vh; overflow-y: auto; font-size: 13px; }
.legend .lbtns { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; } .legend .lbtns .gbtn { margin: 0; }
.legend .litem { font: inherit; text-align: left; display: flex; align-items: center; gap: 8px; padding: 4px 6px; border: 0; border-radius: 6px; background: none; color: var(--text-secondary); cursor: pointer; }
.legend .litem.on { color: var(--text-primary); } .legend .litem:hover, .legend .litem:focus-visible { background: var(--band); outline: none; }
.legend .lsw { flex: none; } .legend .lflag { margin-left: auto; font-size: 11px; color: var(--text-secondary); }
@media (max-width: 760px) { .gbody { flex-direction: column; } .legend { width: 100%; max-height: 30vh; } }
.tip .row { display: flex; gap: 6px; align-items: baseline; } .tip .sw { display: inline-block; width: 12px; height: 3px; border-radius: 2px; }
/* «Последняя запись» of the current drug scheme: the content is half the text size (7px), the column title stays. */
#meds-now > table td:last-child { font-size: 7px; }
/* The «Документ» column of the vitals table: half the text size (7px). */
#vitals th:last-child, #vitals td:last-child { font-size: 7px; }
/* Scroll hint of the analyses tables: a soft fade and a thin-outlined arrow on each side that has more columns
   (the left one stands right after the fixed «Показатель» / «Норма» columns), a shadow under the fixed columns once scrolled. */
.ltshell { position: relative; --stick: 196px; }
.ltshell::before, .ltshell::after { content: ""; position: absolute; top: 0; bottom: 0; width: 40px; z-index: 3; pointer-events: none; opacity: 0; transition: opacity .2s; }
.ltshell::after { right: 0; background: linear-gradient(to right, transparent, var(--band) 85%) top / 100% 38px no-repeat, linear-gradient(to right, transparent, var(--surface-1) 85%) 0 38px / 100% calc(100% - 38px) no-repeat; }
.ltshell::before { left: var(--stick); background: linear-gradient(to left, transparent, var(--band) 85%) top / 100% 38px no-repeat, linear-gradient(to left, transparent, var(--surface-1) 85%) 0 38px / 100% calc(100% - 38px) no-repeat; }
.ltshell.more-right::after, .ltshell.more-left::before { opacity: 1; }
.ltarr { position: absolute; top: 9px; z-index: 4; width: 22px; height: 22px; box-sizing: border-box; display: flex; align-items: center; justify-content: center; padding-bottom: 2px;
  border: 1px solid var(--text-secondary); border-radius: 50%; background: var(--band); color: var(--text-primary); font-size: 16px; line-height: 1; pointer-events: none; opacity: 0; transition: opacity .2s; }
.ltarr.l { left: calc(var(--stick) + 6px); } .ltarr.r { right: 6px; }
.ltshell.more-left .ltarr.l, .ltshell.more-right .ltarr.r { opacity: 1; }
.ltshell.more-left table.lt .ref { box-shadow: 10px 0 8px -6px rgba(0,0,0,.55), 1px 0 0 var(--grid); }
/* The analyses of a health group open under its card (full row); cards that follow fill the empty cells above. */
#health { grid-auto-flow: row dense; }
.hdetail { grid-column: 1 / -1; background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; min-width: 0; }
.hdetail[hidden] { display: none; }
.hdetail .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; font-size: 16px; }
.hdetail .bottom { margin-top: 10px; text-align: right; }
.tblbottom { padding: 8px 12px 10px; text-align: right; } .tblbottom .gbtn { margin-left: 0; }
.hdetail .gbtn { margin-left: 0; }
.hcard.expanded { border-color: var(--series-1); }
/* Text blocks are as large as the filter labels («Период»): 14px. Charts, badges and tooltips keep their own sizes. */
.note, .caution, .ev, .timeline .sec, .history .role, .history li .d, .panel .about, .study .src, .study a, .ba, .hcard li, details, .card .meta, .hcard .role { font-size: 14px; }
</style></head>
<body><div class="viz-root">
<h1 id="title"></h1>
<div class="sub" id="subtitle"></div>
<div class="filters">
  <label for="period" class="muted" data-t>Период</label>
  <select id="period">
    <option value="0" data-t>Всё время</option>
    <option value="12" data-t>Последний год</option>
    <option value="36" data-t>Последние 3 года</option>
    <option value="60" data-t>Последние 5 лет</option>
  </select>
  <span id="range" class="muted"></span>
  <button id="theme" type="button" data-t>Тема</button>
  <span class="langsw" id="glang"></span>
</div>
<div class="stale" id="unconfirmed" hidden></div>
<h2 id="anamnesis-title">Анамнез</h2>
<div class="note intro" style="margin:-4px 0 10px" id="anamnesis-note"></div>
<div class="history one" id="anamnesis"></div>
<h2 id="diagnoses-title">Диагнозы</h2>
<div class="note intro" style="margin:-4px 0 10px" id="diagnoses-note"></div>
<div class="history one" id="diagnoses"></div>
<h2 id="complaints-title">Жалобы</h2>
<div class="note intro" style="margin:-4px 0 10px" id="complaints-note"></div>
<div class="history one" id="complaints"></div>
<h2 data-t>Состояние здоровья: что не так</h2>
<div class="note intro" style="margin:-4px 0 10px" data-t>Сводка цифр из подтверждённых анализов по группам связанных показателей и диагнозы из выписок. Это не диагноз: что это значит, объяснит врач (или обзор Claude ниже).</div>
<div class="health" id="health"></div>
<h2 data-t>Актуальные схемы препаратов</h2>
<div class="note intro" style="margin:-4px 0 10px" id="meds-now-note"></div>
<div class="review" id="meds-now"></div>
<h2 data-t>История приема препаратов</h2>
<div class="review" id="med-history"></div>
<h2 data-t>Давление, рост / вес, ИМТ</h2>
<div class="note intro" style="margin:-4px 0 10px" id="vitals-note"></div>
<div class="review" id="vitals"></div>
<h2 data-t>Сердце: ЭКГ, УЗИ сердца, Холтер</h2>
<h3 style="margin:4px 0 6px" data-t>Схемы лечения по периодам</h3>
<div class="note intro" style="margin:-2px 0 8px" id="cperiods-note"></div>
<div class="cperiods" id="cperiods"></div>
<h3 style="margin:14px 0 6px" data-t>Все описания исследований</h3>
<div class="note intro" style="margin:-4px 0 10px" id="cardio-note"></div>
<div class="cardio" id="cardio"></div>
<h2 data-t>УЗИ остальных органов</h2>
<div class="note intro" style="margin:-4px 0 10px" id="usg-note"></div>
<div class="cardio" id="usg"></div>
<h2 data-t>Операции и процедуры</h2>
<div class="note intro" style="margin:-4px 0 10px" id="procs-note"></div>
<div class="cardio" id="procs"></div>
<h2 data-t>Вне нормы в последних анализах</h2>
<div class="alerts" id="alerts"></div>
<h2 id="lab-table" data-t>Все анализы по категориям</h2>
<div class="note intro" style="margin:-4px 0 10px" data-t>Каждая строка — показатель, столбцы — даты по возрастанию (свежие справа; таблицу можно листать вбок). ▲▼ — вне нормы бланка; нажмите на категорию, чтобы раскрыть или свернуть.</div>
<div class="cats" id="catnav"></div>
<div id="labtable"></div>
<h2 data-t>Препараты и показатели</h2>
<div class="review meds" id="meds"></div>
<h2 data-t>Группы связанных показателей</h2>
<div id="panels"></div>
<h2 data-t>Остальные показатели</h2>
<div class="note intro" style="margin:-4px 0 10px" data-t>График — только у показателей, измеренных хотя бы дважды. Измеренные один раз — только в таблице «Все анализы по категориям» выше; со вторым измерением показатель появится здесь.</div>
<div class="grid" id="charts"></div>
<h2 data-t>Заключения и исследования</h2>
<div class="timeline" id="timeline"></div>
<h2 id="review-title"><span data-t>Обзор: что видно по всем данным</span> <span class="badge exp" data-t>экспериментально</span></h2>
<div class="note" style="margin:-4px 0 10px" data-t>Экспериментальный раздел: текст написан программой (Claude, PubMed) по данным из базы и может ошибаться. Проверяйте по документам и обсуждайте с врачом.</div>
<div class="review" id="review"></div>
<h2 id="research-title"><span data-t>Свежие исследования по проблемам пациента</span> <span class="badge exp" data-t>экспериментально</span></h2>
<div class="note" style="margin:-4px 0 10px" data-t>Экспериментальный раздел: текст написан программой (Claude, PubMed) по данным из базы и может ошибаться. Проверяйте по документам и обсуждайте с врачом.</div>
<div class="review" id="research"></div>
<dialog class="group" id="groupDlg" aria-labelledby="groupTitle">
  <div class="top"><h3 id="groupTitle"></h3><button class="x" type="button" id="groupClose" aria-label="Закрыть">✕</button></div>
  <div class="note" id="groupAbout"></div>
  <div class="gbody"><div class="legend" id="groupLegend"></div><div class="chart" id="groupChart"></div></div>
  <div class="note" id="groupNote"></div>
</dialog>
<div class="foot" data-t>Построено по подтверждённым данным health-kite. Нормы — те, что напечатаны в бланках лабораторий. Это обзор для разговора с врачом, а не диагноз.</div>
</div>
<script id="data" type="application/json">${json}</script>
<script>
(function () {
  "use strict";
  var DATA = JSON.parse(document.getElementById("data").textContent);
  var NS = "http://www.w3.org/2000/svg";
  // ---------- language: Russian (default) / Czech; the choice is remembered on this device ----------
  var LANG = "ru";
  try { if (localStorage.getItem("health-kite-lang") === "cs") LANG = "cs"; } catch (e) {}
  var CS = {"Рентген":"RTG","КТ":"CT","МРТ":"MR","Денситометрия":"Denzitometrie","Сцинтиграфия":"Scintigrafie","Снимок":"Zobrazovací vyšetření","экспериментально":"experimentální","В первую очередь":"Především","Риски":"Rizika","Рекомендации: что обсудить с врачом":"Doporučení: co probrat s lékařem","Анализы":"Rozbory","Обследования":"Vyšetření","Процедуры":"Výkony","К каким врачам":"K jakým lékařům","Другие наблюдения":"Další postřehy","Экспериментальный раздел: текст написан программой (Claude, PubMed) по данным из базы и может ошибаться. Проверяйте по документам и обсуждайте с врачом.":"Experimentální oddíl: text napsal program (Claude, PubMed) z údajů v databázi a může se mýlit. Ověřujte podle dokumentů a proberte s lékařem.","внимание":"pozor","впервые назначен: ":"poprvé předepsán: ","отменён: ":"vysazen: ","снова назначен: ":"znovu předepsán: ","в списке препаратов от {0} его уже нет (последняя запись {1}) · ":"v seznamu léků ze dne {0} už není (poslední záznam {1}) · "," · отменён ":" · vysazen "," · нет в списке препаратов с ":" · není v seznamu léků od ","Период":"Období","Всё время":"Celé období","Последний год":"Poslední rok","Последние 3 года":"Poslední 3 roky","Последние 5 лет":"Posledních 5 let","Тема":"Motiv","Состояние здоровья: что не так":"Zdravotní stav: co není v pořádku","Сводка цифр из подтверждённых анализов по группам связанных показателей и диагнозы из выписок. Это не диагноз: что это значит, объяснит врач (или обзор Claude ниже).":"Souhrn čísel z potvrzených rozborů podle skupin souvisejících ukazatelů a diagnózy z lékařských zpráv. Není to diagnóza: co to znamená, vysvětlí lékař (nebo přehled od Claude níže).","Вне нормы в последних анализах":"Mimo normu v posledních rozborech","Все анализы по категориям":"Všechny rozbory podle kategorií","Каждая строка — показатель, столбцы — даты по возрастанию (свежие справа; таблицу можно листать вбок). ▲▼ — вне нормы бланка; нажмите на категорию, чтобы раскрыть или свернуть.":"Každý řádek je ukazatel, sloupce jsou data vzestupně (nejnovější vpravo; tabulku lze posouvat do strany). ▲▼ — mimo normu z laboratorní zprávy; kliknutím na kategorii ji rozbalíte nebo sbalíte.","Обзор: что видно по всем данным":"Přehled: co je vidět ze všech dat","Препараты и показатели":"Léky a ukazatele","Группы связанных показателей":"Skupiny souvisejících ukazatelů","Остальные показатели":"Ostatní ukazatele","График — только у показателей, измеренных хотя бы дважды. Измеренные один раз — только в таблице «Все анализы по категориям» выше; со вторым измерением показатель появится здесь.":"Graf mají jen ukazatele změřené alespoň dvakrát. Ty změřené jednou jsou jen v tabulce „Všechny rozbory podle kategorií“ výše; po druhém měření se ukazatel objeví zde.","Заключения и исследования":"Závěry a vyšetření","Свежие исследования по проблемам пациента":"Nové studie k problémům pacienta","Построено по подтверждённым данным health-kite. Нормы — те, что напечатаны в бланках лабораторий. Это обзор для разговора с врачом, а не диагноз.":"Sestaveno z potvrzených dat health-kite. Normy jsou ty, které jsou vytištěny v laboratorních zprávách. Je to přehled pro rozhovor s lékařem, nikoli diagnóza.","Закрыть":"Zavřít","health-kite — сводка анализов":"health-kite — přehled rozborů","Диагнозы":"Diagnózy","Заключение":"Závěr","Препараты":"Léky","Рекомендации":"Doporučení","Данные осмотра / исследования":"Nálezy z vyšetření","Жалобы":"Obtíže","Анамнез":"Anamnéza","Заключение врача":"Lékařská zpráva","Исследование":"Vyšetření","▲ выше нормы":"▲ nad normou","▼ ниже нормы":"▼ pod normou","▲ выше":"▲ nad","▼ ниже":"▼ pod","выше нормы":"nad normou","ниже нормы":"pod normou","Данные обезличены: без имени и даты рождения · сводка построена ":"Data jsou anonymizována: bez jména a data narození · přehled vytvořen ","Предпросмотр: {0} из {1} документов добавлены только по автоматическим проверкам, без вашей проверки в отчёте. В них вошли лишь значения, прошедшие все проверки; остальные ждут ручной сверки.":"Náhled: {0} z {1} dokumentů bylo přidáno jen na základě automatických kontrol, bez vaší kontroly ve zprávě. Zahrnuty jsou pouze hodnoty, které prošly všemi kontrolami; ostatní čekají na ruční ověření.","Только анализы за последний год (с {0}): последнее измерение показателя вне нормы бланка.":"Pouze rozbory za poslední rok (od {0}): poslední měření ukazatele je mimo normu z laboratorní zprávy.","За последний год все последние измерения в пределах норм, напечатанных в бланках.":"Za poslední rok jsou všechna poslední měření v mezích norem vytištěných v laboratorních zprávách.","норма ":"norma "," норма ":" norma ","Пока нет показателей, измеренных дважды.":"Zatím nejsou žádné ukazatele změřené dvakrát.","Нет анализов за выбранный период.":"Žádné rozbory ve zvoleném období.","Подборка ещё не составлена. Запустите: npm run db -- research":"Výběr ještě nebyl sestaven. Spusťte: npm run db -- research","После подборки в базу добавились данные — список проблем мог измениться. Обновить: npm run db -- research":"Po sestavení výběru přibyla v databázi data — seznam problémů se mohl změnit. Aktualizovat: npm run db -- research","Подходящих свежих исследований не нашлось.":"Nebyly nalezeny žádné vhodné nové studie.","Подобрано {0} в PubMed (Национальная медицинская библиотека США): систематические обзоры, метаанализы, рандомизированные исследования и клинические рекомендации за последние 3 года. Пересказ — {1} по аннотации. В PubMed отправлялись только медицинские термины: {2}. Исследования описывают группы людей, а не вас лично — обсуждайте с врачом.":"Vybráno {0} v PubMed (Národní lékařská knihovna USA): systematické přehledy, metaanalýzy, randomizované studie a klinická doporučení za poslední 3 roky. Převyprávění — {1} podle abstraktu. Do PubMed byly odeslány pouze lékařské termíny: {2}. Studie popisují skupiny lidí, nikoli vás osobně — probírejte je s lékařem.","Приём ":"Užívání "," · дальше ":" · poté ","До назначения: ":"Před nasazením: ","анализов нет":"žádné rozbory","Во время приёма: ":"Během užívání: ","После замены":"Po výměně"," на ":" za ","анализов ещё нет":"zatím žádné rozbory","Этот показатель обычно не связывают с этим препаратом — пара выбрана вручную.":"Tento ukazatel se s tímto lékem obvykle nespojuje — dvojice byla vybrána ručně.","В подтверждённых выписках нет назначенных препаратов.":"V potvrzených zprávách nejsou žádné předepsané léky.","Полоса — время приёма по выпискам: от первого назначения до замены другим препаратом той же группы (серая черта) или до конца данных. Когда приём реально начался и закончился, выписки точно не говорят. Совпадение по времени — не доказательство, что изменение вызвано препаратом. Обсуждайте с врачом.":"Pruh je doba užívání podle zpráv: od prvního předepsání do výměny jiným lékem stejné skupiny (šedá čárka) nebo do konce dat. Kdy užívání skutečně začalo a skončilo, zprávy přesně neuvádějí. Časová shoda není důkaz, že změnu způsobil lék. Probírejte s lékařem.","Препарат и его анализы":"Lék a jeho rozbory","Другая пара":"Jiná dvojice","Препарат":"Lék","Показатель":"Ukazatel","— выберите показатель —":"— vyberte ukazatel —","обычно связан с препаратом":"obvykle spojeno s lékem","другие показатели":"další ukazatele","Сравнить":"Porovnat","с показателем":"s ukazatelem"," · связанные показатели: ":" · související ukazatele: "," · связанных показателей в базе нет":" · související ukazatele v databázi nejsou","документ №":"dokument č. ","● обсудить с врачом в ближайшее время":"● probrat s lékařem v nejbližší době","▲ обратить внимание":"▲ věnovat pozornost","○ к сведению":"○ pro informaci","Обзор ещё не составлен. Запустите: npm run db -- review":"Přehled ještě nebyl sestaven. Spusťte: npm run db -- review","После этого обзора в базу добавились или изменились данные — обзор мог устареть. Обновить: npm run db -- review":"Po vytvoření tohoto přehledu přibyla nebo se změnila data v databázi — přehled mohl zastarat. Aktualizovat: npm run db -- review","Чего не хватает для выводов":"Co chybí pro závěry","Отброшенные выводы без подтверждения в данных ({0})":"Zamítnuté závěry bez potvrzení v datech ({0})","Составлено {0} ({1}) по подтверждённым данным. Модель видела год рождения, но не имя. Это наблюдения и вопросы для врача, а не диагноз и не назначение лечения.":"Vytvořeno {0} ({1}) z potvrzených dat. Model viděl rok narození, ale ne jméno. Jsou to postřehy a otázky pro lékaře, nikoli diagnóza ani předpis léčby.","✓ ссылки и числа проверены":"✓ odkazy a čísla ověřeny","⚠ проверьте: есть замечания":"⚠ zkontrolujte: jsou připomínky","✕ не подтверждено":"✕ nepotvrzeno","Вопрос врачу: ":"Otázka pro lékaře: ","Текст обзора и подборки написан по-русски (его составляет модель); переведён только интерфейс.":"Text přehledu a výběru studií je napsán rusky (sestavuje ho model); přeloženo je pouze rozhraní.","посчитано программой":"spočítal program","измерений: ":"měření: "," · последнее ":" · poslední ","Нечисловые результаты — только в таблице.":"Nečíselné výsledky jsou jen v tabulce.","Нормы в разных бланках различаются; закрашена норма последнего анализа.":"Normy se v různých zprávách liší; vybarvena je norma posledního rozboru.","есть отклонения":"jsou odchylky","в норме":"v normě","нет данных":"žádná data",": показать анализы группы в таблице":": zobrazit rozbory skupiny v tabulce","Анализы группы в таблице ↓":"Rozbory skupiny v tabulce ↓","Общий график":"Společný graf","Значение":"Hodnota","Норма":"Norma","Дата":"Datum","Документ":"Dokument","Таблица значений":"Tabulka hodnot","с ":"od "," · по ":" · do ","(заменён на ":"(nahrazen "," по ":" do "," — продолжается по последней выписке":" — pokračuje podle poslední zprávy"," измерений, последнее ":" měření, poslední ","норма":"norma"," — конец приёма":" — konec užívání",", дальше ":", poté "," — общий график":" — společný graf","Показать все":"Zobrazit vše","Скрыть все":"Skrýt vše","Только вне нормы":"Jen mimo normu","Свернуть ↑":"Sbalit ↑","Анализы":"Laboratorní výsledky","История приема препаратов":"Historie užívání léků","Препаратов: {0} — нажмите, чтобы раскрыть":"Léků: {0} — kliknutím rozbalíte","Актуальные схемы препаратов":"Aktuální schémata léků","Давление, рост / вес, ИМТ":"Tlak, výška / váha, BMI","← Все пациенты":"← Všichni pacienti","Проверка документов":"Kontrola dokumentů","· всё проверено":"· vše zkontrolováno","ждут:":"čeká:","Выйти":"Odhlásit se","Сердце: ЭКГ, УЗИ сердца, Холтер":"Srdce: EKG, echokardiografie, Holter","УЗИ остальных органов":"Ultrazvuk ostatních orgánů","УЗИ":"USG","печень":"játra","желчный пузырь и протоки":"žlučník a žlučovody","селезёнка":"slezina","поджелудочная":"pankreas","аорта":"aorta","почки":"ledviny","мочевой пузырь":"močový měchýř","простата":"prostata","мошонка, яички":"skrotum, varlata","матка, яичники":"děloha, vaječníky","щитовидная железа":"štítná žláza","молочные железы":"prsy","сосуды":"cévy","лимфоузлы":"lymfatické uzliny","брюшная полость":"dutina břišní","В подтверждённых документах нет описаний УЗИ других органов.":"V potvrzených dokumentech nejsou popisy ultrazvuku dalších orgánů.","От новых к старым. УЗИ всех органов, кроме сердца (оно — в секции выше). Описания из документов (на русском — перевод; оригинал — в режиме «Čeština» и по ссылке на документ); дата — дата документа, дата самого УЗИ, если врач её указал, — в тексте. Текст, перенесённый врачом без изменений из более ранней записи, не повторяется.":"Od nejnovějších po nejstarší. Ultrazvuk všech orgánů kromě srdce (to je v oddílu výše). Popisy doslova z dokumentů; datum je datum dokumentu, datum samotného vyšetření, pokud ho lékař uvedl, je v textu. Text, který lékař beze změny převzal z dřívějšího záznamu, se neopakuje.","ожирение (ИМТ 30 и выше)":"obezita (BMI 30 a více)","Жирным — ИМТ 30 и выше: ожирение.":"Tučně — BMI 30 a více: obezita.","ЭКГ (кардиограмма)":"EKG","УЗИ сердца (эхокардиография)":"Echokardiografie","Холтер ЭКГ (суточная запись ЭКГ)":"Holter EKG","Холтер давления (суточное измерение АД)":"Holter TK (ABPM)","В подтверждённых документах нет описаний ЭКГ, УЗИ сердца и Холтера.":"V potvrzených dokumentech nejsou popisy EKG, echokardiografie ani Holteru.","От новых к старым. Описания из документов (на русском — перевод; оригинал — в режиме «Čeština» и по ссылке на документ); дата — дата документа (дата самого исследования, если врач её указал, — в тексте). Текст, перенесённый врачом без изменений из более ранней записи, не повторяется.":"Od nejnovějších po nejstarší. Popisy doslova z dokumentů (originál; ruský překlad je v ruské verzi); datum je datum dokumentu (datum samotného vyšetření, pokud ho lékař uvedl, je v textu). Text, který lékař beze změny převzal z dřívějšího záznamu, se neopakuje.","В подтверждённых документах нет списка препаратов.":"V potvrzených dokumentech není seznam léků.","По последнему списку препаратов в документах — от {0} ({1}). Это то, что записал врач, а не подтверждённый приём. Схема 1-0-0 — таблеток утром, днём и вечером.":"Podle posledního seznamu léků v dokumentech — ze dne {0} ({1}). Je to to, co zapsal lékař, ne potvrzené užívání. Schéma 1-0-0 znamená tablety ráno, v poledne a večer.","Доза / схема":"Dávka / schéma","Впервые в записях":"Poprvé v záznamech","Последняя запись":"Poslední záznam","раньше: ":"dříve: ","доза изменена ({0} → {1}): ":"změna dávky ({0} → {1}): ","перерыв в приёме: ":"přestávka v užívání: ","реально не принимает (отмечено вручную)":"ve skutečnosti neužívá (zadáno ručně)"," (отмечено вручную)":" (zadáno ručně)","реально принимает (отмечено вручную)":"skutečně užívá (zadáno ručně)"," · реально не принимает (отмечено вручную)":" · ve skutečnosti neužívá (zadáno ručně)"," — реально принимает (отмечено вручную)":" — skutečně užívá (zadáno ručně)","цвет задан вручную":"barva nastavena ručně","доза не указана":"dávka neuvedena","реально принимает (отмечено вручную); в последнем списке врача нет":"skutečně užívá (zadáno ručně); v posledním seznamu lékaře není","в документах последний раз: {0} ({1})":"v dokumentech naposledy: {0} ({1})","Со слов пациента (записано вручную, не из документов):":"Podle pacienta (zapsáno ručně, ne z dokumentů):","Из заключений врачей:":"Ze zpráv lékařů:","до {0}":"před {0}","реально принимает (отмечено вручную); в документе: ":"skutečně užívá (zadáno ručně); ve zprávě: ","В списке врача есть, но реально не принимает (отмечено вручную):":"V seznamu lékaře je, ale ve skutečnosti neužívá (zadáno ručně):","Записано позже, не в этом списке (одной строкой в документе другого врача) — проверьте, принимает ли:":"Zapsáno později, mimo tento seznam (jedním řádkem ve zprávě jiného lékaře) — ověřte, zda lék užívá:","раньше отменён: {0} — «{1}»":"dříve vysazen: {0} — „{1}“","Доза":"Dávka","Были в прошлых записях, в последнем списке нет ({0})":"Byly v dřívějších záznamech, v posledním seznamu nejsou ({0})","Давление, мм рт. ст.":"Tlak, mmHg","Пульс, уд/мин":"Puls, tepů/min","Рост, см":"Výška, cm","Вес, кг":"Váha, kg","ИМТ":"BMI","В подтверждённых осмотрах нет давления, роста и веса.":"V potvrzených vyšetřeních není tlak, výška ani váha.","От новых к старым, за всё время. Значения взяты из текста осмотров в документах.":"Od nejnovějších po nejstarší, za celou dobu. Hodnoty jsou převzaty z textu vyšetření v dokumentech.","Рост — заданный в базе по периодам (а не напечатанный в документе); ИМТ посчитан по нему.":"Výška je zadaná v databázi podle období (ne vytištěná v dokumentu); BMI je spočítáno z ní.","Левотироксин":"Levotyroxin","Тиамазол":"Thiamazol","Метформин":"Metformin","Ситаглиптин":"Sitagliptin","Статин":"Statin","Препарат железа":"Přípravek železa","Витамин D":"Vitamin D","Витамин B12":"Vitamin B12","Кальций":"Vápník","Магний":"Hořčík","клинические рекомендации":"klinická doporučení","метаанализ":"metaanalýza","систематический обзор":"systematický přehled","рандомизированное исследование":"randomizovaná studie","Скрыть с графика":"Skrýt z grafu","Показать на графике":"Zobrazit v grafu","Шкала общая для всех: серая полоса — норма бланка (низ — нижняя граница, верх — верхняя). У каждого значения своя норма из его бланка, поэтому разные единицы можно сравнивать. Наведите на линию — всплывёт, что это за анализ, и настоящие числа за эту дату. Клик по показателю в списке слева — показать или скрыть; ▲▼ — бывал вне нормы.":"Stupnice je společná pro všechny: pruh je norma z laboratorní zprávy (dole spodní hranice, nahoře horní). Každá hodnota má vlastní normu ze své zprávy, proto lze porovnávat různé jednotky. Najeďte na čáru — zobrazí se, o jaký rozbor jde, a skutečná čísla k danému datu. Kliknutím na ukazatel v seznamu vlevo ho zobrazíte nebo skryjete; ▲▼ — byl někdy mimo normu.","Без нормы в бланке, поэтому не на общем графике: {0} — смотрите их отдельные графики в группе.":"Bez normy ve zprávě, proto ne na společném grafu: {0} — viz jejich samostatné grafy ve skupině.","Выберите показатели в списке слева или нажмите «Показать все».":"Vyberte ukazatele v seznamu vlevo nebo klikněte na „Zobrazit vše“.","Общий график: ":"Společný graf: ","верхняя граница":"horní hranice","нижняя граница":"dolní hranice","выше нормы ▲":"nad normou ▲","ниже нормы ▼":"pod normou ▼","всего анализов":"celkem rozborů","показателей: ":"ukazatelů: "," · дат: ":" · dat: "," · вне нормы в последнем анализе: ":" · mimo normu v posledním rozboru: ","Нет заключений за выбранный период.":"Žádné závěry ve zvoleném období.","По периодам между анализами:":"Podle období mezi rozbory:",": приём и анализы по периодам":": užívání a rozbory podle období","общее для {0} графиков выше":"společné pro {0} grafů výše","к графику выше":"ke grafu výše","через день (obden)":"obden (ob den)","Сводная таблица анализов и дозы:":"Souhrnná tabulka rozborů a dávek:","все значения в {0}":"všechny hodnoty v {0}","Холестерин":"Cholesterol","LDL":"LDL","HDL":"HDL","non-HDL":"non-HDL","до назначения":"před nasazením","каждый день":"denně","мг":"mg","мкг":"µg","г":"g","МЕ":"IU","мл":"ml","Схема задана вручную: каждый день с {0}. Записи «через день» (obden) после этой даты в дозах не учитываются ({1}) — они остаются в документах и в хронологии.":"Schéma zadáno ručně: denně od {0}. Záznamy „obden“ po tomto datu se v dávkách nezohledňují ({1}) — zůstávají v dokumentech a v chronologii.",": сводная таблица анализов и дозы":": souhrnná tabulka rozborů a dávek","В документах не найдено ни одной записи о приёме препарата.":"V dokumentech nebyl nalezen žádný záznam o užívání léku.","До первого назначения":"Před prvním předepsáním","Препарат в документах ещё не упоминается.":"Lék v dokumentech ještě není zmíněn.","Результат анализа: ":"Výsledek rozboru: ","начало":"začátek","после последнего анализа":"po posledním rozboru","доза: ":"dávka: ","доза в документе не указана":"dávka v dokumentu neuvedena","Не нашла документа за этот период, где написано, что препарат принимается.":"Pro toto období nebyl nalezen dokument, ve kterém by bylo uvedeno, že se lék užívá.","Последняя запись раньше: ":"Poslední dřívější záznam: ","доза не указана":"dávka neuvedena","Результат анализа в конце периода: ":"Výsledek rozboru na konci období: ","Результаты анализов в конце периода:":"Výsledky rozborů na konci období:","Результаты анализов:":"Výsledky rozborů:","Холестерин общий":"Celkový cholesterol","LDL («плохой»)":"LDL („špatný“)","HDL («хороший»)":"HDL („dobrý“)","Триглицериды":"Triglyceridy","ТТГ":"TSH","свободный Т4":"volný T4","Глюкоза":"Glukóza","Ферритин":"Feritin","Гемоглобин":"Hemoglobin","Железо":"Železo","анализа после этого ещё нет":"rozbor po tomto zatím není"," · МКБ-10 ":" · MKN-10 ","Общий холестерин / HDL":"Celkový cholesterol / HDL","non-HDL (общий − HDL)":"non-HDL (celkový − HDL)","Триглицериды / HDL":"Triglyceridy / HDL","Индекс атерогенности плазмы log(TG/HDL)":"Aterogenní index plazmy log(TG/HDL)","NLR — нейтрофилы / лимфоциты":"NLR — neutrofily / lymfocyty","Схемы лечения по периодам":"Léčebná schémata podle období","Все описания исследований":"Všechny popisy vyšetření","В подтверждённых документах нет препаратов, назначенных кардиологом.":"V potvrzených dokumentech nejsou léky předepsané kardiologem.","От новых к старым. Новый период начинается, когда меняется схема препаратов для сердца (те, что хоть раз назначал кардиолог): назначение, отмена, другая доза, или препарата уже нет в более позднем списке — как в «Истории приема препаратов». Жирным — что изменилось в начале периода, зачёркнуто — что отменено. Дозу меняет только кардиолог: другие врачи переписывают схему по-своему. Это то, что записано в документах, а не подтверждённый приём.":"Od nejnovějších po nejstarší. Nové období začíná, když se změní schéma léků na srdce (těch, které aspoň jednou předepsal kardiolog): nasazení, vysazení, jiná dávka nebo lék už chybí v pozdějším seznamu — jako v „Historii užívání léků“. Tučně — co se na začátku období změnilo, přeškrtnuto — co bylo vysazeno. Dávku mění jen kardiolog: ostatní lékaři schéma přepisují po svém. Je to to, co je zapsáno v dokumentech, ne potvrzené užívání.","Схема препаратов":"Schéma léků","УЗИ сердца":"Echokardiografie","ЭКГ":"EKG","Холтер / СМАД":"Holter / ABPM","Давление / пульс":"Tlak / puls","СМАД":"ABPM","Холтер":"Holter","по сей день":"dosud","до ":"do ","было: ":"dříve: ","новый":"nový","пульс ":"puls ","отменён":"vysazen","Симптомы":"Příznaky a nálezy","Холтер ЭКГ":"Holter EKG","СМАД (суточное давление)":"ABPM (24h tlak)","за этот период исследований и измерений нет":"za toto období nejsou vyšetření ani měření","Операции и процедуры":"Operace a výkony","В подтверждённых документах нет описаний операций и процедур.":"V potvrzených dokumentech nejsou popisy operací ani výkonů.","От новых к старым. Только то, что в документах записано как сделанное: протокол, выписка или более поздняя запись («состояние после…», «в 2020 удаление…»); запланированные и предложенные процедуры сюда не входят. Если врачи написали только год или месяц — показан он; если даты нет нигде — «до» даты первой записи. Под датой — что документы пишут о ходе и результате, каждая фраза один раз, сначала из самого протокола.":"Od nejnovějších po nejstarší. Pouze to, co je v dokumentech zapsáno jako provedené: protokol, propouštěcí zpráva nebo pozdější záznam („stav po…“, „2020 strumektomie…“); plánované a nabízené výkony sem nepatří. Pokud lékaři uvedli jen rok nebo měsíc, je uveden ten; pokud datum není nikde, je uvedeno „před“ datem prvního záznamu. Pod datem je, co dokumenty píší o průběhu a výsledku, každá věta jednou, nejprve z protokolu samotného.","дата документа":"datum dokumentu","временно: ":"dočasně: ","назначен {0}":"nasazen {0}","отменён {0}":"vysazen {0}","доза изменена {0}":"dávka změněna {0}","доза увеличена {0} на {1} в день":"dávka zvýšena {0} o {1} denně","доза уменьшена {0} на {1} в день":"dávka snížena {0} o {1} denně","Открыть в «Заключения и исследования»":"Otevřít v „Závěry a vyšetření“","результатов этой схемы в документах ещё нет":"výsledky tohoto schématu v dokumentech zatím nejsou","после этой смены схемы исследований и измерений не было":"po této změně schématu nebyla vyšetření ani měření","исходное состояние":"výchozí stav","до первой схемы кардиолога":"před prvním schématem kardiologa","От старых к новым. Новый период начинается, когда меняется схема препаратов для сердца (те, что хоть раз назначал кардиолог): назначение, отмена, другая доза, или препарата уже нет в более позднем списке — как в «Истории приема препаратов». В «Симптомах» — результат этой схемы: исследования и давление после её начала, включая визит, на котором схему поменяли снова (врач сначала обследует, потом меняет лечение). Первая строка — состояние до лечения. Жирным — что изменилось в начале периода, зачёркнуто — что отменено. Дозу меняет только кардиолог: другие врачи переписывают схему по-своему. Это то, что записано в документах, а не подтверждённый приём.":"Od nejstarších po nejnovější. Nové období začíná, když se změní schéma léků na srdce (těch, které aspoň jednou předepsal kardiolog): nasazení, vysazení, jiná dávka nebo lék už chybí v pozdějším seznamu — jako v „Historii užívání léků“. V „Příznacích“ je výsledek tohoto schématu: vyšetření a tlak po jeho zahájení včetně návštěvy, na které bylo schéma znovu změněno (lékař nejdřív vyšetří, pak mění léčbu). První řádek je stav před léčbou. Tučně — co se na začátku období změnilo, přeškrtnuto — co bylo vysazeno. Dávku mění jen kardiolog: ostatní lékaři schéma přepisují po svém. Je to to, co je zapsáno v dokumentech, ne potvrzené užívání.","Результаты":"Výsledky","схема с {0}":"schéma od {0}","От старых к новым. Каждая строка — период между визитами, когда менялась схема препаратов для сердца (те, что хоть раз назначал кардиолог): назначение, отмена, другая доза, или препарата уже нет в более позднем списке — как в «Истории приема препаратов». В строке — схема, которую принимали ДО этого периода, и рядом её результат: исследования и давление этого периода (на визите врач сначала обследует, потом меняет лечение). Поэтому в первой строке схемы ещё нет — это состояние до лечения, а в последней строке — текущая схема, результатов которой ещё нет. Жирным — что изменилось, зачёркнуто — что отменено. Дозу меняет только кардиолог: другие врачи переписывают схему по-своему. Это то, что записано в документах, а не подтверждённый приём.":"Od nejstarších po nejnovější. Každý řádek je období mezi návštěvami, kdy se měnilo schéma léků na srdce (těch, které aspoň jednou předepsal kardiolog): nasazení, vysazení, jiná dávka nebo lék už chybí v pozdějším seznamu — jako v „Historii užívání léků“. V řádku je schéma užívané PŘED tímto obdobím a vedle jeho výsledek: vyšetření a tlak z tohoto období (na návštěvě lékař nejdřív vyšetří, pak mění léčbu). Proto v prvním řádku schéma ještě není — je to stav před léčbou, a v posledním řádku je současné schéma, jehož výsledky zatím nejsou. Tučně — co se změnilo, přeškrtnuto — co bylo vysazeno. Dávku mění jen kardiolog: ostatní lékaři schéma přepisují po svém. Je to to, co je zapsáno v dokumentech, ne potvrzené užívání.","Свернуть всё":"Sbalit vše","Развернуть всё":"Rozbalit vše","Свернуть":"Sbalit","Развернуть":"Rozbalit","Свернуть секцию ↑":"Sbalit oddíl ↑"};
  /** The Czech text for a Russian one (the Russian text itself is the key); unknown text stays as it is. */
  function L(ru) { return LANG === "cs" && ru !== undefined && ru !== null && CS[ru] !== undefined ? CS[ru] : ru; }
  /** Text from the documents (Czech) in Russian mode: its stored Russian translation; as printed in Czech mode or without one. */
  function T(x) {
    if (!x) return x;
    if (LANG === "ru") return DATA.ru && DATA.ru[x] !== undefined ? DATA.ru[x] : x;
    return DATA.cs_text && DATA.cs_text[x] !== undefined ? DATA.cs_text[x] : x;
  }
  /** "I50.9 — Сердечная недостаточность неуточнённая": each code of a line (its own and those in its text) with the official title. */
  function icdText(code, text) {
    var codes = (DATA.icd_codes && text !== undefined && DATA.icd_codes[text]) || (code ? [code] : []);
    return codes.map(function (c) { var t = DATA.icd && DATA.icd[c]; return t ? c + " — " + t[LANG] : c; }).join("; ");
  }
  /** L() with {0}, {1}… filled in. */
  function LF(ru) { var s = L(ru); for (var i = 1; i < arguments.length; i++) s = s.split("{" + (i - 1) + "}").join(arguments[i]); return s; }
  function labOf(p) { return p.lab ? L(p.lab) : p.lab; }
  function pr(p) { return LANG === "cs" && p.printed_cs ? p.printed_cs : p.printed; }
  function panelsL() { return LANG === "cs" ? DATA.cs.panels : DATA.panels; }
  function categoriesL() { return LANG === "cs" ? DATA.cs.categories : DATA.categories; }
  /** Static texts of the page: marked with data-t, the Russian original is kept in data-ru. */
  function applyStatic() {
    document.documentElement.setAttribute("lang", LANG === "cs" ? "cs" : "ru");
    document.title = L("health-kite — сводка анализов");
    document.querySelectorAll("[data-t]").forEach(function (e) {
      if (e.getAttribute("data-ru") === null) e.setAttribute("data-ru", e.textContent);
      e.textContent = L(e.getAttribute("data-ru"));
    });
    document.getElementById("groupClose").setAttribute("aria-label", L("Закрыть"));
    var g = document.getElementById("glang");
    g.replaceChildren();
    [["ru", "Русский"], ["cs", "Čeština"]].forEach(function (l) {
      var b = el("button", { type: "button", class: LANG === l[0] ? "on" : "", "aria-pressed": LANG === l[0] ? "true" : "false" }, l[1]);
      b.addEventListener("click", function () { setLang(l[0]); });
      g.appendChild(b);
    });
  }
  function setLang(l) {
    if (l === LANG) return;
    LANG = l;
    try { localStorage.setItem("health-kite-lang", l); } catch (e) {}
    render();
  }
  var SECTION = { diagnosis: "Диагнозы", conclusion: "Заключение", medication: "Препараты", recommendation: "Рекомендации",
    finding: "Данные осмотра / исследования", complaint: "Жалобы", anamnesis: "Анамнез" };
  var SECTION_ORDER = ["conclusion", "diagnosis", "medication", "recommendation", "finding", "complaint", "anamnesis"];
  var DOC_TYPE = { doctor_conclusion: "Заключение врача", imaging_report: "Исследование", lab_results: "Анализы" };
  /** The source document in words: "Заключение врача: Nefrologické vyšetření · Affidea Nefromed s.r.o., Nefrologie · 26.11.2026" (the date is left out when it stands next to it). */
  function docRef(id, noDate) {
    var d = DATA.docs && DATA.docs[id];
    if (!d) return L("документ №") + id;
    var out = L(DOC_TYPE[d.type] || d.type) + (d.spec ? ": " + T(d.spec) : "");
    if (d.inst) out += " · " + d.inst;
    return noDate ? out : out + " · " + fmtDate(d.date);
  }
  /** Documents that have an entry in «Заключения и исследования» (a doctor's conclusion or a study report). */
  var TL_DOCS = {};
  (DATA.items || []).forEach(function (i) { TL_DOCS[i.doc] = true; });
  /** Opens the document's entry in «Заключения и исследования»: shows all time if the period hides it, unfolds it and scrolls to it. */
  function openTimelineDoc(id) {
    var d = document.getElementById("doc-" + id);
    if (!d) { var per = document.getElementById("period"); per.value = "0"; render(); d = document.getElementById("doc-" + id); }
    if (!d) return;
    var sec = d.closest("details.sec");
    if (sec) sec.open = true;
    d.open = true;
    d.classList.add("hl");
    setTimeout(function () { d.classList.remove("hl"); }, 2000);
    d.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  /** A doctor's conclusion or a study: a link to its entry in «Заключения и исследования»; other documents: to the original. */
  function docLink(id, noDate) {
    if (TL_DOCS[id]) {
      var a = el("a", { href: "#doc-" + id, class: "tl-link", title: L("Открыть в «Заключения и исследования»") }, docRef(id, noDate) + " ↓");
      a.addEventListener("click", function (ev) { ev.preventDefault(); openTimelineDoc(id); });
      return a;
    }
    return originalLink(id, noDate);
  }
  /** The source document as a link to its original when the app knows the page, else as text. */
  function originalLink(id, noDate) {
    var href = DATA.doc_links && DATA.doc_links[id];
    if (!href) return document.createTextNode(docRef(id, noDate));
    var a = el("a", { href: href, target: "_blank", rel: "noopener" }, docRef(id, noDate) + " ↗");
    return a;
  }
  /** Where a value comes from: the document, or "calculated by the program" for an index. */
  function srcOf(p) { return p.lab === "посчитано программой" ? L(p.lab) : docRef(p.doc, true); }

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function svg(tag, attrs, text) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function fmtDate(iso) { var p = iso.split("-"); return p[2] + "." + p[1] + "." + p[0]; }
  function fmtRange(lo, hi) {
    if (lo !== null && hi !== null) return fmtNum(lo) + "–" + fmtNum(hi);
    if (hi !== null) return "< " + fmtNum(hi);
    if (lo !== null) return "> " + fmtNum(lo);
    return "—";
  }
  function t(iso) { return Date.parse(iso + "T00:00:00Z"); }
  function outLabel(o) { return o === "high" ? L("▲ выше нормы") : o === "low" ? L("▼ ниже нормы") : ""; }
  function niceTicks(min, max, count) {
    var span = max - min || Math.abs(max) || 1;
    var step = Math.pow(10, Math.floor(Math.log10(span / count)));
    var err = span / count / step;
    if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
    var ticks = [];
    for (var v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) ticks.push(+v.toFixed(10));
    return ticks.length > 5 ? ticks.filter(function (_, i) { return i % 2 === 0; }) : ticks;
  }
  function fmtNum(v) { return String(+v.toPrecision(6)).replace(".", ","); }

  // ---------- period filter: scopes everything below it ----------
  function cutoff() {
    var months = +document.getElementById("period").value;
    if (!months) return null;
    var all = DATA.series.flatMap(function (s) { return s.points.map(function (p) { return p.date; }); })
      .concat(DATA.items.map(function (i) { return i.date; })).sort();
    if (!all.length) return null;
    var last = new Date(t(all[all.length - 1]));
    last.setUTCMonth(last.getUTCMonth() - months);
    return last.toISOString().slice(0, 10);
  }

  function render() {
    applyStatic();
    // drug names are Russian class names: keep the original and show the Czech one in Czech mode
    DATA.courses.forEach(function (c) { if (c.name_ru === undefined) c.name_ru = c.name; c.name = L(T(c.name_ru)) + (c.brands && c.brands.length ? " (" + c.brands.join(", ") + ")" : ""); });
    // analyte names and units as printed (Czech): in Russian mode their translation, everywhere the series are shown
    DATA.series.forEach(function (s) { if (s.name_orig === undefined) { s.name_orig = s.name; s.unit_orig = s.unit; } s.name = T(s.name_orig); s.unit = T(s.unit_orig); });
    var from = cutoff();
    var inRange = function (d) { return !from || d >= from; };
    IN_RANGE = inRange;
    var series = DATA.series.map(function (s) {
      return { key: s.key, analyte_id: s.analyte_id, name: T(s.name), unit: T(s.unit), points: s.points.filter(function (p) { return inRange(p.date); }) };
    }).filter(function (s) { return s.points.length > 0; });
    var computed = DATA.computed.map(function (s) {
      return { key: s.key, analyte_id: s.analyte_id, name: L(s.name), unit: s.unit, computed: true, points: s.points.filter(function (p) { return inRange(p.date); }) };
    }).filter(function (s) { return s.points.length > 0; });
    var inPanel = {};
    panelsL().forEach(function (p) { p.keys.forEach(function (k) { inPanel[k] = p.id; }); });
    var items = DATA.items.filter(function (i) { return inRange(i.date); });

    document.getElementById("title").textContent = LANG === "cs" ? DATA.patient_label_cs : DATA.patient_label;
    document.getElementById("subtitle").textContent =
      L("Данные обезличены: без имени и даты рождения · сводка построена ") + fmtDate(DATA.generated_at.slice(0, 10));

    var dates = series.flatMap(function (s) { return s.points.map(function (p) { return p.date; }); })
      .concat(items.map(function (i) { return i.date; })).sort();
    // "Now" = the last measurement was out of range AND it was taken within the last 12 months:
    // an old result that was never repeated is not "now".
    var yearAgo = new Date(DATA.generated_at);
    yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
    var yearAgoIso = yearAgo.toISOString().slice(0, 10);
    var latestOut = series.filter(function (s) { var p = s.points[s.points.length - 1]; return p.out && p.date >= yearAgoIso; });

    var unc = document.getElementById("unconfirmed");
    if (DATA.unconfirmed_documents) {
      unc.hidden = false;
      unc.textContent = LF("Предпросмотр: {0} из {1} документов добавлены только по автоматическим проверкам, без вашей проверки в отчёте. В них вошли лишь значения, прошедшие все проверки; остальные ждут ручной сверки.", DATA.unconfirmed_documents, DATA.documents);
    }

    // the dates of the data, next to the period filter
    document.getElementById("range").textContent = dates.length ? fmtDate(dates[0]) + " — " + fmtDate(dates[dates.length - 1]) : "";

    // alerts
    var alerts = document.getElementById("alerts");
    alerts.replaceChildren();
    alerts.appendChild(el("div", { class: "note", style: "margin:0 0 6px" }, LF("Только анализы за последний год (с {0}): последнее измерение показателя вне нормы бланка.", fmtDate(yearAgoIso))));
    if (!latestOut.length) alerts.appendChild(el("div", { class: "muted" }, L("За последний год все последние измерения в пределах норм, напечатанных в бланках.")));
    else {
      var ul = el("ul");
      latestOut.forEach(function (s) {
        var p = s.points[s.points.length - 1];
        var li = el("li");
        li.appendChild(el("span", { class: "badge" }, p.out === "high" ? L("▲ выше") : L("▼ ниже")));
        li.appendChild(el("b", null, s.name));
        li.appendChild(el("span", null, T(p.text) + " " + (s.unit || "")));
        li.appendChild(el("span", { class: "muted" }, L("норма ") + fmtRange(p.lo, p.hi) + " · " + fmtDate(p.date)));
        ul.appendChild(li);
      });
      alerts.appendChild(ul);
    }

    // charts: out of range first, then by number of measurements
    var charts = document.getElementById("charts");
    charts.replaceChildren();
    // Chart time axis spans the lab values only (a 2015 check-up must not squeeze 2021–2026 charts).
    var labDates = series.flatMap(function (s) { return s.points.map(function (p) { return p.date; }); }).sort();
    var xMin = labDates.length ? t(labDates[0]) : 0, xMax = labDates.length ? t(labDates[labDates.length - 1]) : 0;
    if (xMax - xMin < 864e5 * 60) { xMin -= 864e5 * 30; xMax += 864e5 * 30; }
    // A chart needs a trend: two or more numeric measurements. One measurement goes to the table.
    var numericCount = function (s) { return s.points.filter(function (p) { return p.value !== null; }).length; };
    var byOutThenName = function (a, b) {
      var ao = a.points[a.points.length - 1].out ? 1 : 0, bo = b.points[b.points.length - 1].out ? 1 : 0;
      return bo - ao || b.points.length - a.points.length || a.name.localeCompare(b.name);
    };
    CURRENT = series.concat(computed);
    historySection();
    medsNowSection();
    vitalsSection();
    cardioPeriodsSection();
    cardioSection();
    proceduresSection();
    usgSection();
    healthSection();
    MOVED = movedToDrugs(series.concat(computed), numericCount);
    panelsSection(series.concat(computed), xMin, xMax, numericCount);
    var rest = series.filter(function (s) { return !inPanel[s.key]; });
    var multi = rest.filter(function (s) { return numericCount(s) >= 2; }).sort(byOutThenName);
    multi.forEach(function (s) { charts.appendChild(card(s, xMin, xMax)); });
    if (!multi.length) charts.appendChild(el("div", { class: "empty" }, series.length ? L("Пока нет показателей, измеренных дважды.") : L("Нет анализов за выбранный период.")));
    labTableSection(series);

    timeline(items);
    reviewSection();
    medsSection(xMin, xMax);
    researchSection();
  }

  // ---------- fresh research from PubMed (not affected by the period filter) ----------
  function researchSection() {
    var root = document.getElementById("research");
    root.replaceChildren();
    var r = DATA.research;
    if (!r) { root.appendChild(el("div", { class: "muted" }, L("Подборка ещё не составлена. Запустите: npm run db -- research"))); return; }
    if (LANG === "cs") root.appendChild(el("div", { class: "note" }, L("Текст обзора и подборки написан по-русски (его составляет модель); переведён только интерфейс.")));
    if (r.stale) root.appendChild(el("div", { class: "stale" }, L("После подборки в базу добавились данные — список проблем мог измениться. Обновить: npm run db -- research")));
    if (!r.studies.length) root.appendChild(el("div", { class: "muted" }, L("Подходящих свежих исследований не нашлось.")));
    r.studies.forEach(function (s) {
      var d = el("div", { class: "study" });
      d.appendChild(el("span", { class: "topic" }, s.problem));
      d.appendChild(el("div", { class: "t" }, s.title));
      d.appendChild(el("div", { class: "src" }, s.journal + " · " + s.year + " · " + L(s.type)));
      d.appendChild(el("p", null, s.summary));
      s.checks.forEach(function (c) { d.appendChild(el("div", { class: "note" }, "⚠ " + c.message)); });
      // only PubMed links are shown, built from the article id
      if (/^[0-9]+$/.test(s.pmid) && s.url === "https://pubmed.ncbi.nlm.nih.gov/" + s.pmid + "/") d.appendChild(el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.url));
      root.appendChild(d);
    });
    r.notes.forEach(function (n) { root.appendChild(el("div", { class: "note" }, n)); });
    root.appendChild(el("div", { class: "note", style: "margin-top:8px" },
      LF("Подобрано {0} в PubMed (Национальная медицинская библиотека США): систематические обзоры, метаанализы, рандомизированные исследования и клинические рекомендации за последние 3 года. Пересказ — {1} по аннотации. В PubMed отправлялись только медицинские термины: {2}. Исследования описывают группы людей, а не вас лично — обсуждайте с врачом.",
        fmtDate(r.created_at.slice(0, 10)), r.model, r.problems.map(function (p) { return p.query; }).join("; "))));
  }

  function seriesByKey(k) { for (var i = 0; i < DATA.series.length; i++) if (DATA.series[i].key === k) return DATA.series[i]; return null; }
  function linkFor(courseId, seriesKey) {
    for (var i = 0; i < DATA.links.length; i++) if (DATA.links[i].course === courseId && DATA.links[i].series === seriesKey) return DATA.links[i];
    return null;
  }
  function outMark(o) { return o === "high" ? " ▲" : o === "low" ? " ▼" : ""; }

  function pairCard(course, s, xMin, xMax) {
    var c = el("details", { class: "cat pair", open: "" });
    var sm = el("summary");
    var ttl = el("span", { class: "ptitle" });
    ttl.appendChild(el("b", null, course.name + " → " + s.name + (s.unit ? ", " + s.unit : "")));
    ttl.appendChild(el("span", { class: "meta" }, course.combined
      ? course.combined.map(function (o) { return o.name + ": " + historyPeriod(o, histOf(o.id)); }).join(" · ")
      : L("Приём ") + coursePeriod(course) + (course.replaced_by ? L(" · дальше ") + L(course.replaced_by.name) : "")));
    sm.appendChild(ttl);
    c.appendChild(sm);
    var body = el("div", { class: "pbody" });
    c.appendChild(body);
    var num = s.points.filter(function (p) { return p.value !== null; });
    var box = el("div", { class: "chart" });
    body.appendChild(box);
    var lo = Math.min(xMin, Date.parse(course.events[0].date + "T00:00:00Z")), hi = xMax;
    // The drug and the others of its group on the same chart: where one ends, the next begins.
    var lanes = course.group
      ? DATA.courses.filter(function (o) { return o.group === course.group && (o === course || (s.analyte_id && o.targets.indexOf(s.analyte_id) >= 0)); })
      : [course];
    requestAnimationFrame(function () { drawChart(box, s, num, lo, hi, lanes, true); });
    var l = linkFor(course.id, s.key);
    if (course.combined) {
      // the whole course of the analyte from the last value before the first drug, each with the drug taken then
      var first = course.events[0].date, pick = function (p) { return { date: p.date, text: p.text, out: p.out }; };
      var bef = num.filter(function (p) { return p.date < first; }).pop();
      l = { before: bef ? pick(bef) : null, during: num.filter(function (p) { return p.date >= first; }).map(pick), after_end: [] };
    }
    var ba = el("div", { class: "ba" });
    ba.appendChild(el("b", null, L("До назначения: ")));
    if (l && l.before) ba.appendChild(document.createTextNode(l.before.text + " " + (s.unit || "") + outMark(l.before.out) + " (" + fmtDate(l.before.date) + ")"));
    else ba.appendChild(document.createTextNode(L("анализов нет")));
    // the prescriptions of the chart's drugs (as shown with the charts), oldest first
    var doseAt = doseLookup(lanes);
    // one analysis per line (date, value, dose at that time): easy to read on a tablet
    var seq = function (list) {
      var ul = el("ul", { class: "seq" });
      list.forEach(function (p) {
        var li = el("li", p.out ? { class: "out" + (p.out === "low" ? " lo" : "") } : null);
        li.appendChild(el("span", { class: "d" }, fmtDate(p.date)));
        li.appendChild(el("span", { class: "v" }, T(p.text) + (s.unit ? " " + s.unit : "") + outMark(p.out)));
        var r = doseAt(p.date);
        var dz = el("span", { class: "dz" });
        if (r) {
          dz.appendChild(document.createTextNode((lanes.length > 1 ? r.c.name + " " : "") + doseLabel(r.c, r.e, p.date, true)));
          dz.title = fmtDate(r.e.date) + ": «" + T(r.e.quote) + "», " + docRef(r.e.doc, true);
        }
        li.appendChild(dz);
        ul.appendChild(li);
      });
      return ul;
    };
    ba.appendChild(el("br"));
    ba.appendChild(el("b", null, L("Во время приёма: ")));
    if (l && l.during.length) ba.appendChild(seq(l.during));
    else ba.appendChild(document.createTextNode(L("анализов нет")));
    if (course.end) {
      ba.appendChild(el("br"));
      ba.appendChild(el("b", null, L("После замены") + (course.replaced_by ? L(" на ") + L(course.replaced_by.name) : "") + ": "));
      if (l && l.after_end.length) ba.appendChild(seq(l.after_end));
      else ba.appendChild(document.createTextNode(L("анализов ещё нет")));
    }
    body.appendChild(ba);
    return c;
  }

  /** Several drugs of one group as one «course» for the charts: oldest first, all their prescriptions together. */
  function combinedCourse(same) {
    var events = [];
    same.forEach(function (o) { o.events.forEach(function (e) { events.push(e); }); });
    events.sort(function (a, b) { return a.date.localeCompare(b.date) || a.doc - b.doc; });
    var targets = [];
    same.forEach(function (o) { o.targets.forEach(function (t) { if (targets.indexOf(t) < 0) targets.push(t); }); });
    return { id: same[same.length - 1].id, name: same.map(function (o) { return o.name; }).join(" → "), group: same[0].group, targets: targets,
      events: events, end: null, replaced_by: null, brands: [], combined: same };
  }

  /** The drug and the others of its group that act on any of these analytes (the lanes of its charts). */
  function courseLanes(course, list) {
    return course.group
      ? DATA.courses.filter(function (o) { return o.group === course.group && (o === course || list.some(function (s) { return s.analyte_id && o.targets.indexOf(s.analyte_id) >= 0; })); })
      : [course];
  }

  /**
   * One «по периодам» block for all charts of a drug, under the last of them: the stretches run between the dates
   * of any of these analyses, so the same text is not repeated under every chart.
   */
  /** For a date: the latest prescription of these drugs written on or before it (as shown with the charts) — the dose taken then, as far as the documents show. */
  function doseLookup(lanes) {
    var rx = [];
    lanes.forEach(function (o) { shownEvents(o).forEach(function (e) { rx.push({ c: o, e: e }); }); });
    rx.sort(function (a, b) { return a.e.date.localeCompare(b.e.date) || a.e.doc - b.e.doc; });
    return function (date) { var r = null; rx.forEach(function (x) { if (x.e.date <= date) r = x; }); return r; };
  }

  /**
   * All analytes of a drug's charts in one table, like the list under a single chart: a row per analysis date
   * (from the last one before the first prescription), a column per analyte, and the dose taken then.
   */
  function summaryTable(course, list) {
    var lanes = courseLanes(course, list);
    var doseAt = doseLookup(lanes);
    var start = course.events[0].date;
    var all = {};
    list.forEach(function (s) { s.points.forEach(function (p) { if (p.value !== null) all[p.date] = 1; }); });
    var dates = Object.keys(all).sort();
    var before = dates.filter(function (d) { return d < start; }).pop();
    dates = dates.filter(function (d) { return d >= start || d === before; });
    var wrap = el("div", { class: "sumwrap" });
    var tb = el("table", { class: "sumt" });
    var hr = el("tr");
    hr.appendChild(el("th", null, L("Дата")));
    // one unit for all columns (lipids: mmol/l) is written once above the table, not in every header
    var units = {};
    list.forEach(function (s) { units[s.unit || ""] = 1; });
    var oneUnit = Object.keys(units).length === 1 ? Object.keys(units)[0] : null;
    if (oneUnit) wrap.appendChild(el("div", { class: "muted", style: "font-size:13px;margin-bottom:2px" }, LF("все значения в {0}", oneUnit)));
    list.forEach(function (s) { hr.appendChild(el("th", null, (SHORT_LABEL[s.analyte_id] ? L(SHORT_LABEL[s.analyte_id]) : analyteLabel(s)) + (!oneUnit && s.unit ? ", " + s.unit : ""))); });
    hr.appendChild(el("th", null, L("Доза")));
    tb.appendChild(hr);
    dates.forEach(function (d) {
      var tr = el("tr");
      tr.appendChild(el("td", { class: "d" }, fmtDate(d)));
      list.forEach(function (s) {
        var p = null;
        s.points.forEach(function (x) { if (x.date === d && x.value !== null) p = x; });
        tr.appendChild(el("td", { class: "v" + (p && p.out ? " out" + (p.out === "low" ? " lo" : "") : "") }, p ? T(p.text) + outMark(p.out) : "—"));
      });
      var r = d < start ? null : doseAt(d);
      var dz = el("td", { class: "dz" }, r ? (lanes.length > 1 ? r.c.name + " " : "") + doseLabel(r.c, r.e, d, true) : L("до назначения"));
      if (r) dz.title = fmtDate(r.e.date) + ": «" + T(r.e.quote) + "», " + docRef(r.e.doc, true);
      tr.appendChild(dz);
      tb.appendChild(tr);
    });
    wrap.appendChild(tb);
    return wrap;
  }

  function sharedPeriods(course, list) {
    var box = el("details", { class: "cat pair shared", open: "" });
    var sm = el("summary");
    var ttl = el("span", { class: "ptitle" });
    ttl.appendChild(el("b", null, course.name + L(": сводная таблица анализов и дозы")));
    ttl.appendChild(el("span", { class: "meta" }, LF("общее для {0} графиков выше", list.length)));
    sm.appendChild(ttl);
    box.appendChild(sm);
    var body = el("div", { class: "pbody" });
    var dFrom = DATA.daily_from && course.drug_id && DATA.daily_from[course.drug_id];
    if (dFrom) {
      var hidden = course.events.length - shownEvents(course).length;
      body.appendChild(el("div", { class: "caution", style: "margin:8px 0" },
        LF("Схема задана вручную: каждый день с {0}. Записи «через день» (obden) после этой даты в дозах не учитываются ({1}) — они остаются в документах и в хронологии.", fmtDate(dFrom), hidden)));
    }
    body.appendChild(summaryTable(course, list));
    box.appendChild(body);
    return box;
  }

  var REL_LABEL = { chol: "Холестерин общий", ldl: "LDL («плохой»)", hdl: "HDL («хороший»)", tg: "Триглицериды", non_hdl: "non-HDL", tsh: "ТТГ", ft4: "свободный Т4", glucose: "Глюкоза", hba1c: "HbA1c", ferritin: "Ферритин", hgb: "Гемоглобин", iron: "Железо" };
  var REL_ORDER = ["chol", "ldl", "hdl", "tg", "non_hdl"];
  /**
   * Charts of a group that move to a drug's block «Препарат и его анализы»: the lipid charts a statin has no chart of
   * its own for (ratios, AIP — printed or computed) are shown under the statin's charts, in the same card, and leave
   * «Холестерин и жиры». Only when the statin block has charts; otherwise they stay in the group.
   */
  var MOVE_TO_DRUG = { lipids: "statin" };
  var MOVED = { keys: {}, byGroup: {}, shown: {}, covered: {} };
  function movedToDrugs(all, numericCount) {
    var out = { keys: {}, byGroup: {}, shown: {}, covered: {} };
    panelsL().forEach(function (p) {
      var grp = MOVE_TO_DRUG[p.id];
      if (!grp) return;
      var courses = DATA.courses.filter(function (c) { return c.group === grp; });
      var targets = {};
      courses.forEach(function (c) { c.targets.forEach(function (t) { targets[t] = 1; }); });
      // the drug block shows its charts only for target analytes with a numeric value
      var hasOwn = DATA.series.some(function (s) { return s.analyte_id && targets[s.analyte_id] && s.points.some(function (x) { return x.value !== null; }); });
      if (!courses.length || !hasOwn) return;
      var members = p.keys.map(function (k) { return all.filter(function (s) { return s.key === k; })[0]; }).filter(Boolean);
      // charts the drug block already has (Статин → Холестерин, LDL, HDL, TG, non-HDL): not repeated in the group
      members.forEach(function (s) {
        if (s.analyte_id && targets[s.analyte_id] && DATA.series.some(function (x) { return x.key === s.key && x.points.some(function (q) { return q.value !== null; }); })) out.covered[s.key] = 1;
      });
      var list = members.filter(function (s) { return numericCount(s) >= 2 && !out.covered[s.key]; });
      list.forEach(function (s) { out.keys[s.key] = 1; });
      if (list.length) out.byGroup[grp] = list;
    });
    return out;
  }
  /** Column headers of the summary table: short, so the table fits a tablet. */
  var SHORT_LABEL = { chol: "Холестерин", ldl: "LDL", hdl: "HDL", tg: "Триглицериды", non_hdl: "non-HDL" };
  function relOrder(x) { var i = REL_ORDER.indexOf(x.analyte_id); return i < 0 ? 99 : i; }
  function analyteLabel(x) { return REL_LABEL[x.analyte_id] ? L(REL_LABEL[x.analyte_id]) : T(x.name); }

  function medsSection(xMin, xMax) {
    var root = document.getElementById("meds");
    var histRoot = document.getElementById("med-history");
    root.replaceChildren();
    histRoot.replaceChildren();
    if (!DATA.courses.length) {
      root.appendChild(el("div", { class: "muted" }, L("В подтверждённых выписках нет назначенных препаратов.")));
      histRoot.appendChild(el("div", { class: "muted" }, L("В подтверждённых выписках нет назначенных препаратов.")));
      return;
    }
    root.appendChild(el("div", { class: "caution", style: "margin:0 0 10px" },
      L("Полоса — время приёма по выпискам: от первого назначения до замены другим препаратом той же группы (серая черта) или до конца данных. Когда приём реально начался и закончился, выписки точно не говорят. Совпадение по времени — не доказательство, что изменение вызвано препаратом. Обсуждайте с врачом.")));

    // newest first: the drug with the most recent prescription is on top (then the later start) (DATA.courses itself stays oldest-first for the end/replacement logic)
    var lastOf = function (c) { return c.events[c.events.length - 1].date; };
    var newestFirst = DATA.courses.slice().reverse().sort(function (a, b) { return lastOf(b).localeCompare(lastOf(a)) || b.events[0].date.localeCompare(a.events[0].date); });
    // every drug with each analyte it is meant to affect, newest first
    var auto = el("div", { class: "pairs" });
    var nAuto = 0;
    var groupShown = {};
    newestFirst.forEach(function (c) {
      // all charts of the drug one after another, then one shared «по периодам» block under them
      var hasData = function (s) { return s.analyte_id && s.points.some(function (p) { return p.value !== null; }); };
      var list = DATA.series.filter(function (s) { return hasData(s) && c.targets.indexOf(s.analyte_id) >= 0; })
        .sort(function (a, b) { return relOrder(a) - relOrder(b); });
      // drugs of one group that replaced each other (Glucophage → Maysiglu): one chart per analyte for all of them,
      // so the whole course of the values is seen and, at every analysis, which drug was taken then
      if (c.group) {
        if (groupShown[c.group]) return;
        var same = DATA.courses.filter(function (o) { return o.group === c.group && DATA.series.some(function (s) { return hasData(s) && o.targets.indexOf(s.analyte_id) >= 0; }); });
        if (same.length > 1) {
          groupShown[c.group] = 1;
          c = combinedCourse(same);
          list = DATA.series.filter(function (s) { return hasData(s) && c.targets.indexOf(s.analyte_id) >= 0; }).sort(function (a, b) { return relOrder(a) - relOrder(b); });
        }
      }
      list.forEach(function (s) { auto.appendChild(pairCard(c, s, xMin, xMax)); nAuto++; });
      if (list.length > 1) auto.appendChild(sharedPeriods(c, list));
      var moved = MOVED.byGroup[c.group];
      if (list.length && moved && moved.length && !MOVED.shown[c.group]) {
        MOVED.shown[c.group] = true;
        var g = el("div", { class: "grid" });
        moved.forEach(function (s) { g.appendChild(card(s, xMin, xMax)); });
        auto.appendChild(g);
      }
    });
    if (nAuto) {
      root.appendChild(el("h3", { style: "margin:4px 0 8px" }, L("Препарат и его анализы")));
      root.appendChild(auto);
    }

    // every drug with its prescriptions as written
    // its own section «История приема препаратов», collapsed by default
    var hist = el("details", { class: "medhist" });
    hist.appendChild(el("summary", { style: "font-size:14px" }, LF("Препаратов: {0} — нажмите, чтобы раскрыть", newestFirst.length)));
    var list = el("div", { style: "margin-top:6px" });
    hist.appendChild(list);
    newestFirst.forEach(function (c) {
      var d = el("div", { class: "course" });
      var h = el("div");
      h.appendChild(el("span", { class: "swatch" }));
      h.appendChild(el("b", null, c.name));
      var mh = histOf(c.id);
      h.appendChild(el("span", null, " · " + historyPeriod(c, mh) + (c.replaced_by ? " → " + L(c.replaced_by.name) : "")));
      var targets = DATA.series.filter(function (s) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0; }).map(function (s) { return T(s.name); });
      h.appendChild(el("span", { class: "muted" }, targets.length ? L(" · связанные показатели: ") + targets.join(", ") : L(" · связанных показателей в базе нет")));
      d.appendChild(h);
      var ul = el("ul", { class: "ev" });
      // only what changes the picture: the first prescription, stops, new prescriptions after a stop, a later list without it
      var line = function (label, e, cls) {
        ul.appendChild(el("li", cls ? { class: cls } : null, L(label) + fmtDate(e.date) + (e.who ? " · " + T(e.who) : "") + " · «" + T(e.quote) + "» · " + docRef(e.doc, true)));
      };
      if (mh) {
        line("впервые назначен: ", mh.first);
        mh.changes.forEach(function (x) {
          if (x.kind === "dose") { line(LF("доза изменена ({0} → {1}): ", T(x.prev) || "—", T(x.dose) || "—"), x, null); return; }
          line(x.kind === "stop" ? "отменён: " : x.kind === "pause" ? "перерыв в приёме: " : "снова назначен: ", x, x.kind === "stop" || x.kind === "pause" ? "stop" : null);
        });
        if (mh.by_hand) ul.appendChild(el("li", mh.by_hand.not_taking ? { class: "stop" } : null, (mh.by_hand.not_taking ? L("реально не принимает (отмечено вручную)") : L("реально принимает (отмечено вручную)") + (mh.by_hand.dose ? ": " + T(mh.by_hand.dose) : "")) + (mh.by_hand.note ? " — " + T(mh.by_hand.note) : "")));
        if (mh.by_hand && mh.by_hand.history_note) ul.appendChild(el("li", { class: "stop" }, T(mh.by_hand.history_note) + L(" (отмечено вручную)")));
        if (mh.gone) ul.appendChild(el("li", { class: "stop" }, LF("в списке препаратов от {0} его уже нет (последняя запись {1}) · ", fmtDate(mh.gone.date), fmtDate(mh.gone.last)) + docRef(mh.gone.doc, true)));
      }
      d.appendChild(ul);
      list.appendChild(d);
    });
    histRoot.appendChild(hist);
  }

  // ---------- Claude's review (covers all data, not affected by the period filter) ----------
  var SEV = { discuss_soon: "● обсудить с врачом в ближайшее время", attention: "▲ обратить внимание", info: "○ к сведению" };
  function reviewSection() {
    var root = document.getElementById("review");
    root.replaceChildren();
    var r = DATA.review;
    if (!r) {
      root.appendChild(el("div", { class: "muted" }, L("Обзор ещё не составлен. Запустите: npm run db -- review")));
      return;
    }
    if (LANG === "cs") {
      root.appendChild(el("div", { class: "note" }, L("Текст обзора и подборки написан по-русски (его составляет модель); переведён только интерфейс.")));
    }
    if (r.stale) root.appendChild(el("div", { class: "stale" }, L("После этого обзора в базу добавились или изменились данные — обзор мог устареть. Обновить: npm run db -- review")));
    root.appendChild(el("p", { class: "summary" }, r.summary));
    r.summary_checks.forEach(function (c) { root.appendChild(el("div", { class: "note" }, "⚠ " + c.message)); });
    var shown = r.findings.filter(function (f) { return f.status !== "rejected"; });
    if (!shown.some(function (f) { return f.group; })) shown.forEach(function (f) { root.appendChild(finding(f)); });
    else {
      // a review written with sections: what matters most, risks, what to discuss (by kind), the rest
      var head = function (t) { root.appendChild(el("h3", { class: "rev-sec" }, L(t))); };
      var put = function (title, xs) { if (!xs.length) return; head(title); xs.forEach(function (f) { root.appendChild(finding(f)); }); };
      var of = function (g) { return shown.filter(function (f) { return (f.group || "other") === g; }); };
      put("В первую очередь", of("priority"));
      put("Риски", of("risk"));
      var recs = of("recommendation");
      if (recs.length) {
        head("Рекомендации: что обсудить с врачом");
        [["lab", "Анализы"], ["exam", "Обследования"], ["procedure", "Процедуры"], ["referral", "К каким врачам"], [null, "Другие наблюдения"]].forEach(function (t) {
          var xs = recs.filter(function (f) { return (f.rec_type || null) === t[0]; });
          if (!xs.length) return;
          root.appendChild(el("div", { class: "sec", style: "margin-top:8px" }, L(t[1])));
          xs.forEach(function (f) { root.appendChild(finding(f)); });
        });
      }
      put("Другие наблюдения", of("other"));
    }
    if (r.data_gaps.length) {
      root.appendChild(el("div", { class: "sec", style: "margin-top:10px" }, L("Чего не хватает для выводов")));
      var ul = el("ul");
      r.data_gaps.forEach(function (g) { ul.appendChild(el("li", null, g)); });
      root.appendChild(ul);
    }
    var rejected = r.findings.filter(function (f) { return f.status === "rejected"; });
    if (rejected.length) {
      var d = el("details");
      d.appendChild(el("summary", null, LF("Отброшенные выводы без подтверждения в данных ({0})", rejected.length)));
      rejected.forEach(function (f) { d.appendChild(finding(f)); });
      root.appendChild(d);
    }
    root.appendChild(el("div", { class: "note" }, LF("Составлено {0} ({1}) по подтверждённым данным. Модель видела год рождения, но не имя. Это наблюдения и вопросы для врача, а не диагноз и не назначение лечения.", fmtDate(r.created_at.slice(0, 10)), r.model)));
  }
  function finding(f) {
    var d = el("div", { class: "finding" });
    var top = el("div");
    top.appendChild(el("span", { class: "sev " + f.severity }, L(SEV[f.severity]) || f.severity));
    top.appendChild(el("span", { class: "ver " + f.status }, f.status === "verified" ? L("✓ ссылки и числа проверены") : f.status === "check" ? L("⚠ проверьте: есть замечания") : L("✕ не подтверждено")));
    d.appendChild(top);
    d.appendChild(el("h4", null, f.title));
    d.appendChild(el("p", null, f.explanation));
    f.checks.filter(function (c) { return c.level !== "ok"; }).forEach(function (c) { d.appendChild(el("div", { class: "note" }, "⚠ " + c.message)); });
    if (f.evidence.length) {
      var ul = el("ul", { class: "ev" });
      f.evidence.forEach(function (e) { ul.appendChild(el("li", null, fmtDate(e.date) + " · " + e.label + " · " + docRef(e.doc, true))); });
      d.appendChild(ul);
    }
    if (f.question_for_doctor) {
      var q = el("div", { class: "q" });
      q.appendChild(el("b", null, L("Вопрос врачу: ")));
      q.appendChild(document.createTextNode(f.question_for_doctor));
      d.appendChild(q);
    }
    return d;
  }

  // ---------- one analyte = one small chart (single series: no legend; the title names it) ----------
  function card(s, xMin, xMax) {
    var c = el("div", { class: "card" });
    var h3 = el("h3", null, s.name + (s.unit ? ", " + s.unit : ""));
    if (s.computed) h3.appendChild(el("span", { class: "calc" }, L("посчитано программой")));
    c.appendChild(h3);
    var last = s.points[s.points.length - 1];
    c.appendChild(el("div", { class: "meta" }, L("измерений: ") + s.points.length + L(" · последнее ") + fmtDate(last.date)));
    var num = s.points.filter(function (p) { return p.value !== null; });
    if (num.length) {
      var box = el("div", { class: "chart" });
      c.appendChild(box);
      var lanes = DATA.courses.filter(function (c) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0; });
      requestAnimationFrame(function () { drawChart(box, s, num, xMin, xMax, lanes); });
    } else {
      c.appendChild(el("div", { class: "note" }, L("Нечисловые результаты — только в таблице.")));
    }
    var refs = {};
    s.points.forEach(function (p) { refs[fmtRange(p.lo, p.hi)] = 1; });
    if (Object.keys(refs).length > 1) c.appendChild(el("div", { class: "note" }, L("Нормы в разных бланках различаются; закрашена норма последнего анализа.")));
    c.appendChild(table(s));
    return c;
  }

  // ---------- "what is wrong": one card per group, then doctors' diagnoses ----------
  // ---------- anamnesis and diagnoses from doctors' conclusions, by doctor; Russian / original (Czech) ----------
  var IN_RANGE = function () { return true; };
  var HTXT = {
    ru: { anamnesis: "Анамнез", diagnoses: "Диагнозы", complaints: "Жалобы", noDoctor: "Врач не указан в документе",
      noteA: "Из заключений всех врачей одним списком, от новых записей к старым. Повторы убраны: каждая запись показана один раз — самая ранняя, с датой и ссылкой на документ. Это пересказ записей, не оценка.",
      noteD: "Только то, что записал врач в заключении, — от всех врачей одним списком, от новых записей к старым. Повторы убраны: каждый диагноз показан один раз — самая ранняя запись, с датой и ссылкой на документ. Коды МКБ-10 — как напечатаны, рядом официальное название кода.",
      noteC: "С чем пациент приходил к врачам: жалобы из заключений всех врачей одним списком, от новых записей к старым. Повторы убраны: каждая жалоба показана один раз — самая ранняя запись, с датой и ссылкой на документ.",
      none: "В подтверждённых заключениях нет записей." },
    cs: { anamnesis: "Anamnéza", diagnoses: "Diagnózy", complaints: "Obtíže", noDoctor: "Lékař v dokumentu neuveden",
      noteA: "Ze zpráv všech lékařů v jednom seznamu, od nejnovějších záznamů po nejstarší. Opakování jsou odstraněna: každý záznam je uveden jednou — ten nejstarší, s datem a odkazem na dokument. Text je opis originálu.",
      noteD: "Pouze to, co lékař zapsal ve zprávě, — od všech lékařů v jednom seznamu, od nejnovějších záznamů po nejstarší. Opakování jsou odstraněna: každá diagnóza je uvedena jednou — nejstarší záznam, s datem a odkazem na dokument. Kódy MKN-10 jsou uvedeny tak, jak jsou v dokumentu, vedle nich oficiální název kódu.",
      noteC: "S čím pacient přicházel k lékařům: obtíže ze zpráv všech lékařů v jednom seznamu, od nejnovějších záznamů po nejstarší. Opakování jsou odstraněna: každá obtíž je uvedena jednou — nejstarší záznam, s datem a odkazem na dokument.",
      none: "V potvrzených zprávách nejsou žádné záznamy." }
  };
  /** Anamnesis or diagnoses: one list across doctors, each statement at its earliest record, with the link to its document. */
  function listBlock(id, entries, label, note) {
    var root = document.getElementById(id);
    root.replaceChildren();
    var H = HTXT[LANG];
    document.getElementById(id + "-title").firstChild.textContent = H[label];
    document.getElementById(id + "-note").textContent = H[note];
    var list = entries.filter(function (e) { return IN_RANGE(e.date); });
    if (!list.length) { root.appendChild(el("div", { class: "muted" }, H.none)); return; }
    var c = el("div", { class: "hcard" });
    var ul = el("ul");
    list.forEach(function (e) {
      var li = el("li");
      li.appendChild(el("span", { class: "d" }, fmtDate(e.date)));
      // the statements of one document together: one date, one link, each statement on its own line
      var many = e.lines.length > 1;
      e.lines.forEach(function (x) {
        var t = (LANG === "ru" && x.ru ? x.ru : T(x.text)) + (icdText(x.icd10, x.text) ? " [" + icdText(x.icd10, x.text) + "]" : "");
        if (many) li.appendChild(el("span", { class: "hl" }, t)); else li.appendChild(document.createTextNode(t));
      });
      var src = el("span", { class: "src" });
      src.appendChild(document.createTextNode(" — "));
      src.appendChild(docLink(e.doc, true));
      li.appendChild(src);
      ul.appendChild(li);
    });
    c.appendChild(ul);
    root.appendChild(c);
  }
  function historySection() {
    listBlock("anamnesis", DATA.history.anamnesis, "anamnesis", "noteA");
    listBlock("diagnoses", DATA.history.diagnoses, "diagnoses", "noteD");
    listBlock("complaints", DATA.history.complaints || [], "complaints", "noteC");
    // the patient's own words first (written by hand, not from a document), then the doctors' records
    var own = DATA.own_complaints || [];
    if (own.length) {
      var croot = document.getElementById("complaints");
      var card = el("div", { class: "hcard" });
      card.appendChild(el("div", { class: "sec" }, L("Со слов пациента (записано вручную, не из документов):")));
      var ol = el("ol");
      own.forEach(function (x) {
        var li = el("li", null, T(x.text));
        li.appendChild(el("span", { class: "src" }, " — " + fmtDate(x.date)));
        ol.appendChild(li);
      });
      card.appendChild(ol);
      var head = el("div", { class: "sec" }, L("Из заключений врачей:"));
      croot.insertBefore(head, croot.firstChild);
      croot.insertBefore(card, head);
    }
  }

  // ---------- what is taken now: the drugs of the latest medication list, with doses as written ----------
  function plainTable(head, rows) {
    var tb = el("table");
    var hr = el("tr");
    head.forEach(function (h) { hr.appendChild(el("th", null, L(h))); });
    tb.appendChild(hr);
    rows.forEach(function (cells) {
      var r = el("tr");
      cells.forEach(function (c) {
        var td = el("td");
        if (c && c.nodeType) td.appendChild(c); else td.textContent = c === null || c === undefined ? "" : c;
        r.appendChild(td);
      });
      tb.appendChild(r);
    });
    return tb;
  }
  function medsNowSection() {
    var root = document.getElementById("meds-now");
    var note = document.getElementById("meds-now-note");
    root.replaceChildren();
    var m = DATA.meds_now;
    if (!m || !m.as_of) { note.textContent = ""; root.appendChild(el("div", { class: "muted" }, L("В подтверждённых документах нет списка препаратов."))); return; }
    note.textContent = LF("По последнему списку препаратов в документах — от {0} ({1}). Это то, что записал врач, а не подтверждённый приём. Схема 1-0-0 — таблеток утром, днём и вечером.", fmtDate(m.as_of), docRef(m.doc, true));
    root.appendChild(plainTable(["Препарат", "Доза / схема", "Впервые в записях", "Последняя запись"], m.current.map(function (d) {
      var dose;
      if (d.actual && d.actual.dose) {
        // how she really takes it (set by hand) first, the document's dose under it
        dose = el("span");
        dose.appendChild(el("b", null, T(d.actual.dose)));
        dose.appendChild(el("span", { class: "muted", style: "display:block;font-size:12px" }, L("реально принимает (отмечено вручную); в документе: ") + (T(d.dose) || "—")));
      } else dose = el("span", null, T(d.dose) || "—");
      if (d.actual && d.actual.note) dose.appendChild(el("span", { class: "muted", style: "display:block;font-size:12px" }, T(d.actual.note)));
      if (d.prev_dose) dose.appendChild(el("span", { class: "muted", style: "display:block;font-size:12px" }, L("раньше: ") + T(d.prev_dose.dose) + " (" + fmtDate(d.prev_dose.date) + ")"));
      return [el("b", null, T(d.drug)), dose, fmtDate(d.since), fmtDate(d.last) + " · " + docRef(d.doc, true)];
    }).concat((m.by_hand || []).map(function (d) {
      // taken as marked by hand, not in the doctor's latest list (Zolpidem ½, Guttalax)
      var dose = el("span");
      dose.appendChild(el("b", null, T(d.dose) || L("доза не указана")));
      dose.appendChild(el("span", { class: "muted", style: "display:block;font-size:12px" }, L("реально принимает (отмечено вручную); в последнем списке врача нет") +
        (d.seen ? "; " + LF("в документах последний раз: {0} ({1})", T(d.seen.dose) || "—", fmtDate(d.seen.date)) : "")));
      if (d.note) dose.appendChild(el("span", { class: "muted", style: "display:block;font-size:12px" }, T(d.note)));
      return [el("b", null, T(d.drug)), dose, "—", d.seen ? fmtDate(d.seen.date) + " · " + docRef(d.seen.doc, true) : "—"];
    }))));
    // in the list, but she does not take it (marked by hand)
    if (m.not_taking && m.not_taking.length) {
      var nt = el("div", { class: "note", style: "margin-top:10px" });
      nt.appendChild(el("div", null, L("В списке врача есть, но реально не принимает (отмечено вручную):")));
      var ntl = el("ul");
      m.not_taking.forEach(function (d) {
        var li = el("li");
        li.appendChild(el("b", null, T(d.drug)));
        li.appendChild(document.createTextNode(" " + (T(d.dose) || "") + (d.note ? " — " + T(d.note) : "") + " · " + fmtDate(d.last) + " · " + docRef(d.doc, true)));
        ntl.appendChild(li);
      });
      nt.appendChild(ntl);
      root.appendChild(nt);
    }
    // a drug written alone in a later document (another doctor's copy of the old list) — shown, but not as the scheme
    if (m.later && m.later.length) {
      var lt = el("div", { class: "note", style: "margin-top:10px" });
      lt.appendChild(el("div", null, L("Записано позже, не в этом списке (одной строкой в документе другого врача) — проверьте, принимает ли:")));
      var ul = el("ul");
      m.later.forEach(function (d) {
        var li = el("li", null, "");
        li.appendChild(el("b", null, T(d.drug)));
        li.appendChild(document.createTextNode(" " + (T(d.dose) || "") + " — " + fmtDate(d.date) + " · " + docRef(d.doc, true)));
        if (d.stopped) li.appendChild(el("span", { class: "muted", style: "display:block;font-size:12px" }, LF("раньше отменён: {0} — «{1}»", fmtDate(d.stopped.date), T(d.stopped.quote))));
        ul.appendChild(li);
      });
      lt.appendChild(ul);
      root.appendChild(lt);
    }
  }

  // ---------- blood pressure, pulse, height, weight, BMI: every examination that prints them, newest first ----------
  function vitalsSection() {
    var root = document.getElementById("vitals");
    var note = document.getElementById("vitals-note");
    root.replaceChildren();
    var v = DATA.vitals || [];
    if (!v.length) { note.textContent = ""; root.appendChild(el("div", { class: "muted" }, L("В подтверждённых осмотрах нет давления, роста и веса."))); return; }
    note.textContent = L("От новых к старым, за всё время. Значения взяты из текста осмотров в документах.") +
      (v.some(function (r) { return r.height_set; }) ? " " + L("Рост — заданный в базе по периодам (а не напечатанный в документе); ИМТ посчитан по нему.") : "") +
      (v.some(function (r) { return r.bmi !== null && r.bmi >= 30; }) ? " " + L("Жирным — ИМТ 30 и выше: ожирение.") : "");
    var n = function (x) { return x === null || x === undefined ? "—" : fmtNum(x); };
    root.appendChild(plainTable(["Дата", "Давление, мм рт. ст.", "Пульс, уд/мин", "Рост, см", "Вес, кг", "ИМТ", "Документ"], v.map(function (r) {
      // BMI 30 and above is obesity (WHO): shown in bold
      var bt = r.bmi === null ? "—" : String(Math.round(r.bmi));
      var bmi = r.bmi !== null && r.bmi >= 30 ? el("b", { class: "obese", title: L("ожирение (ИМТ 30 и выше)") }, bt) : bt;
      return [fmtDate(r.date), r.bp || "—", n(r.pulse), n(r.height), n(r.weight), bmi, docRef(r.doc, true)];
    })));
  }

  // ---------- heart by treatment periods: the drug scheme (from the drug history) and what the heart looked like in each period ----------
  /** One kind of findings in the «Симптомы» cell: a title, then each study with its date and every line of its description. */
  var CP_KINDS = [["echo", "УЗИ сердца"], ["ecg", "ЭКГ"], ["holter", "Холтер ЭКГ"], ["abpm", "СМАД (суточное давление)"]];
  function cpBlock(title) { var b = el("div", { class: "blk" }); b.appendChild(el("div", { class: "bt" }, L(title))); return b; }
  function symptomsCell(p) {
    var td = el("td", { class: "sym" });
    CP_KINDS.forEach(function (k) {
      var list = p.studies.filter(function (e) { return e.kind === k[0]; });
      if (!list.length) return;
      var b = cpBlock(k[1]);
      list.forEach(function (e) {
        var s = el("div", { class: "cst" });
        s.appendChild(el("span", { class: "d" }, fmtDate(e.date) + " "));
        var ul = el("ul");
        e.lines.forEach(function (l) { ul.appendChild(el("li", null, LANG === "ru" && l.ru ? l.ru : T(l.text))); });
        s.appendChild(ul);
        b.appendChild(s);
      });
      td.appendChild(b);
    });
    if (p.vitals.length) {
      var b = cpBlock("Давление / пульс");
      b.appendChild(el("div", { class: "vt" }, p.vitals.map(function (r) {
        return fmtDate(r.date) + ": " + (r.bp || "—") + (r.pulse !== null ? ", " + L("пульс ") + r.pulse : "");
      }).join(" · ")));
      td.appendChild(b);
    }
    if (!td.childNodes.length) td.appendChild(el("span", { class: "muted" }, p.to === null ? L("результатов этой схемы в документах ещё нет") : L("после этой смены схемы исследований и измерений не было")));
    return td;
  }
  /** "2.5 mg 1-0-1 (zvýšeno)" → "2.5 mg 1-0-1": the doctor's note on the change is said by the table itself. */
  function cleanDose(d) { return String(d).replace(/\\s*\\((?:zvýšeno|sníženo|navýšeno|nově|nyní)\\)/gi, "").trim(); }
  /** What changed and when: «назначен 29.09.2026», «отменён 29.09.2026», «доза увеличена 29.09.2026 на 2,5 мг в день: 5 → 7,5 мг в день». */
  function changeText(c) {
    var when = fmtDate(c.date);
    if (c.kind === "start") return LF("назначен {0}", when);
    if (c.kind === "stop") return LF("отменён {0}", when);
    var was = L("было: ") + T(cleanDose(c.prev));
    if (c.daily_prev === null || c.daily_new === null || c.daily_prev === c.daily_new) return LF("доза изменена {0}", when) + " · " + was;
    var u = c.unit ? " " + L(UNIT_RU[c.unit] || c.unit) : "";
    var diff = Math.round(Math.abs(c.daily_new - c.daily_prev) * 1000) / 1000;
    return LF(c.daily_new > c.daily_prev ? "доза увеличена {0} на {1} в день" : "доза уменьшена {0} на {1} в день", when, fmtNum(diff) + u) +
      ": " + fmtNum(c.daily_prev) + u + " → " + fmtNum(c.daily_new) + u + " · " + was;
  }
  var UNIT_RU = { mg: "мг", "µg": "мкг", g: "г", ml: "мл", IU: "МЕ" };
  function cardioPeriodsSection() {
    var root = document.getElementById("cperiods");
    var note = document.getElementById("cperiods-note");
    root.replaceChildren();
    var all = DATA.cardio_periods || [];
    if (!all.length) { note.textContent = ""; root.appendChild(el("div", { class: "muted", style: "padding:10px" }, L("В подтверждённых документах нет препаратов, назначенных кардиологом."))); return; }
    note.textContent = L("От старых к новым. Каждая строка — период между визитами, когда менялась схема препаратов для сердца (те, что хоть раз назначал кардиолог): назначение, отмена, другая доза, или препарата уже нет в более позднем списке — как в «Истории приема препаратов». В строке — схема, которую принимали ДО этого периода, и рядом её результат: исследования и давление этого периода (на визите врач сначала обследует, потом меняет лечение). Поэтому в первой строке схемы ещё нет — это состояние до лечения, а в последней строке — текущая схема, результатов которой ещё нет. Жирным — что изменилось, зачёркнуто — что отменено. Дозу меняет только кардиолог: другие врачи переписывают схему по-своему. Это то, что записано в документах, а не подтверждённый приём.");
    var tb = el("table", { class: "cpt" });
    var hr = el("tr");
    ["Период", "Схема препаратов", "Результаты"].forEach(function (h) { hr.appendChild(el("th", null, L(h))); });
    tb.appendChild(hr);
    /** The scheme of period p: its drugs with what changed and when, the document that set it, drugs given for a while. */
    var schemeCell = function (p) {
      var sch = el("td", { class: "sch" });
      var hd = el("div", { class: "shd" }, LF("схема с {0}", fmtDate(p.from)) + " · ");
      p.docs.forEach(function (d, i) { if (i) hd.appendChild(document.createTextNode(", ")); hd.appendChild(docLink(d.doc, true)); });
      sch.appendChild(hd);
      var ul = el("ul");
      p.drugs.forEach(function (d) {
        var ch = p.changes.filter(function (c) { return c.name === d.name && c.kind !== "stop"; })[0];
        var li = el("li", ch ? { class: "chg" } : null, d.name + (d.dose ? " " + T(cleanDose(d.dose)) : ""));
        if (ch) li.appendChild(el("div", { class: "cnote" }, changeText(ch)));
        ul.appendChild(li);
      });
      p.changes.filter(function (c) { return c.kind === "stop"; }).forEach(function (c) {
        var li = el("li", { class: "stopli" });
        li.appendChild(el("span", { class: "stopd" }, c.name));
        li.appendChild(el("div", { class: "cnote" }, changeText(c)));
        ul.appendChild(li);
      });
      sch.appendChild(ul);
      // a drug given only around an operation (instead of another one): not part of the scheme
      p.temporary.forEach(function (t) {
        var n = el("div", { class: "tmp" });
        n.appendChild(el("b", null, L("временно: ") + t.name + (t.dose ? " " + T(t.dose) : "")));
        n.appendChild(document.createTextNode(" · " + fmtDate(t.date) + " · «" + T(t.note) + "»"));
        sch.appendChild(n);
      });
      return sch;
    };
    var periodCell = function (from, to, last) {
      var per = el("td", { class: "per", "data-h": L("Период") });
      if (last) { per.appendChild(el("div", { class: "dt" }, L("с ") + fmtDate(from))); per.appendChild(el("div", { class: "dt" }, L("по сей день"))); }
      else if (to === null || to === from) per.appendChild(el("div", { class: "dt" }, fmtDate(from)));
      else { per.appendChild(el("div", { class: "dt" }, fmtDate(from) + " —")); per.appendChild(el("div", { class: "dt" }, fmtDate(to))); }
      return per;
    };
    // row i: the period of the i-th change, the scheme taken BEFORE it (i-1) and what was seen in it — that scheme's result
    all.forEach(function (p, i) {
      if (!(IN_RANGE(p.from) || (p.to && IN_RANGE(p.to)) || p.to === null)) return;
      var tr = el("tr", i === 0 ? { class: "base" } : null);
      // the last period ends where the current scheme begins: only its visit day
      tr.appendChild(periodCell(p.from, p.to === null ? p.from : p.to, false));
      if (i === 0) {
        var b0 = el("td", { class: "sch muted" });
        b0.appendChild(el("div", null, L("до первой схемы кардиолога")));
        b0.appendChild(el("div", { class: "cnote" }, L("исходное состояние")));
        tr.appendChild(b0);
      } else tr.appendChild(schemeCell(all[i - 1]));
      tr.appendChild(symptomsCell(p));
      tb.appendChild(tr);
    });
    // the scheme taken now: its result is not known yet
    var cur = all[all.length - 1];
    var tr = el("tr", { class: "now" });
    tr.appendChild(periodCell(cur.from, null, true));
    tr.appendChild(schemeCell(cur));
    tr.appendChild(el("td", { class: "sym" }, ""));
    tr.lastChild.appendChild(el("span", { class: "muted" }, L("результатов этой схемы в документах ещё нет")));
    tb.appendChild(tr);
    root.appendChild(tb);
  }

  // ---------- heart: ECG, echocardiography, Holter ECG, ABPM — every description, newest first, with its document ----------
  var CARDIO_KIND = { ecg: "ЭКГ (кардиограмма)", echo: "УЗИ сердца (эхокардиография)", holter: "Холтер ЭКГ (суточная запись ЭКГ)", abpm: "Холтер давления (суточное измерение АД)" };
  function cardioSection() {
    var root = document.getElementById("cardio");
    var note = document.getElementById("cardio-note");
    root.replaceChildren();
    var v = (DATA.cardio || []).filter(function (e) { return IN_RANGE(e.date); });
    if (!v.length) { note.textContent = ""; root.appendChild(el("div", { class: "muted" }, L("В подтверждённых документах нет описаний ЭКГ, УЗИ сердца и Холтера."))); return; }
    note.textContent = L("От новых к старым. Описания из документов (на русском — перевод; оригинал — в режиме «Čeština» и по ссылке на документ); дата — дата документа (дата самого исследования, если врач её указал, — в тексте). Текст, перенесённый врачом без изменений из более ранней записи, не повторяется.");
    v.forEach(function (e) {
      var c = el("div", { class: "hcard" });
      var h = el("h3");
      h.appendChild(el("span", { class: "d" }, fmtDate(e.date)));
      h.appendChild(el("span", { class: "kind" }, L(CARDIO_KIND[e.kind] || e.kind)));
      var src = el("span", { class: "src" });
      src.appendChild(docLink(e.doc, true));
      h.appendChild(src);
      c.appendChild(h);
      var ul = el("ul");
      e.lines.forEach(function (l) {
        var li = el("li");
        li.appendChild(document.createTextNode(LANG === "ru" && l.ru ? l.ru : T(l.text)));
        ul.appendChild(li);
      });
      c.appendChild(ul);
      root.appendChild(c);
    });
  }

  // ---------- operations and procedures: what was done, when, and what the documents say about the result; newest first ----------
  function proceduresSection() {
    var root = document.getElementById("procs");
    var note = document.getElementById("procs-note");
    root.replaceChildren();
    var v = (DATA.procedures || []).filter(function (p) { return IN_RANGE(p.date || p.before); });
    // X-ray, CT, MRI, densitometry go into the same list, by date
    var img = (DATA.imaging || []).filter(function (e) { return IN_RANGE(e.date); });
    if (!v.length && !img.length) { note.textContent = ""; root.appendChild(el("div", { class: "muted" }, L("В подтверждённых документах нет описаний операций и процедур."))); return; }
    note.textContent = L("От новых к старым. Только то, что в документах записано как сделанное: протокол, выписка или более поздняя запись («состояние после…», «в 2020 удаление…»); запланированные и предложенные процедуры сюда не входят. Если врачи написали только год или месяц — показан он; если даты нет нигде — «до» даты первой записи. Под датой — что документы пишут о ходе и результате, каждая фраза один раз, сначала из самого протокола.");
    var cards = v.map(function (p) { return { when: p.date || p.before || "", card: procedureCard(p) }; })
      .concat(img.map(function (e) { return { when: e.date, card: imagingCard(e) }; }));
    cards.sort(function (a, b) { return b.when.localeCompare(a.when); });
    cards.forEach(function (x) { root.appendChild(x.card); });
  }
  function procedureCard(p) {
      var c = el("div", { class: "hcard" });
      var h = el("h3");
      // only a year or a month may be written ("2018", "2026-05"); not dated at all — "before" the first mention
      var w = !p.date ? LF("до {0}", fmtDate(p.before)) : p.date.length === 4 ? p.date : p.date.length === 7 ? p.date.slice(5) + "." + p.date.slice(0, 4) : fmtDate(p.date);
      h.appendChild(el("span", { class: "d" }, w));
      // a plain «Операция» gets the name of the operation from its protocol: "Operační výkon: Plastika hydrocele l.dx"
      var title = LANG === "cs" ? p.title_cs : p.title;
      var named = p.kind === "surgery" ? p.lines.filter(function (l) { return /^\\s*(?:Operační\\s+)?výkon\\s*:/i.test(l.text); })[0] : null;
      if (named) { var nm = T(named.text).replace(/^[^:]*:\\s*/, "").trim(); if (nm) title += ": " + nm; }
      h.appendChild(el("span", { class: "kind" }, title));
      if (p.date_from_doc) h.appendChild(el("span", { class: "src" }, L("дата документа")));
      c.appendChild(h);
      var ul = el("ul");
      var lastDoc = null;
      p.lines.forEach(function (l) {
        var li = el("li");
        li.appendChild(document.createTextNode(T(l.text)));
        if (l.doc !== lastDoc) {
          var s = el("span", { class: "muted" }, " · " + fmtDate(l.date) + " · ");
          s.appendChild(docLink(l.doc, true));
          li.appendChild(s);
        }
        lastDoc = l.doc;
        ul.appendChild(li);
      });
      c.appendChild(ul);
      return c;
  }

  // ---------- ultrasound of the other organs: every description, newest first, with its document ----------
  var USG_ORGAN = { liver: "печень", gallbladder: "желчный пузырь и протоки", spleen: "селезёнка", pancreas: "поджелудочная", aorta: "аорта", kidneys: "почки", bladder: "мочевой пузырь", prostate: "простата", scrotum: "мошонка, яички", pelvis: "матка, яичники", thyroid: "щитовидная железа", breast: "молочные железы", vessels: "сосуды", nodes: "лимфоузлы", abdomen: "брюшная полость" };
  function usgSection() {
    var root = document.getElementById("usg");
    var note = document.getElementById("usg-note");
    root.replaceChildren();
    var v = (DATA.usg || []).filter(function (e) { return IN_RANGE(e.date); });
    if (!v.length) { note.textContent = ""; root.appendChild(el("div", { class: "muted" }, L("В подтверждённых документах нет описаний УЗИ других органов."))); return; }
    note.textContent = L("От новых к старым. УЗИ всех органов, кроме сердца (оно — в секции выше). Описания из документов (на русском — перевод; оригинал — в режиме «Čeština» и по ссылке на документ); дата — дата документа, дата самого УЗИ, если врач её указал, — в тексте. Текст, перенесённый врачом без изменений из более ранней записи, не повторяется.");
    v.forEach(function (e) {
      var c = el("div", { class: "hcard" });
      var h = el("h3");
      h.appendChild(el("span", { class: "d" }, fmtDate(e.date)));
      h.appendChild(el("span", { class: "kind" }, L("УЗИ") + (e.organs.length ? ": " + e.organs.map(function (o) { return L(USG_ORGAN[o] || o); }).join(", ") : "")));
      var src = el("span", { class: "src" });
      src.appendChild(docLink(e.doc, true));
      h.appendChild(src);
      c.appendChild(h);
      var ul = el("ul");
      e.lines.forEach(function (l) {
        var li = el("li");
        li.appendChild(document.createTextNode(LANG === "ru" && l.ru ? l.ru : T(l.text)));
        ul.appendChild(li);
      });
      c.appendChild(ul);
      root.appendChild(c);
    });
  }

  // ---------- X-ray, CT, MRI, densitometry, scintigraphy: a card of the «Операции и процедуры» list ----------
  var IMAGING_KIND = { xray: "Рентген", ct: "КТ", mri: "МРТ", dxa: "Денситометрия", nuclear: "Сцинтиграфия", other: "Снимок" };
  function imagingCard(e) {
    var c = el("div", { class: "hcard" });
    var h = el("h3");
    // a quoting doctor may write only the month or year: "Rtg LSp (6/25)"
    h.appendChild(el("span", { class: "d" }, e.date.length === 4 ? e.date : e.date.length === 7 ? e.date.slice(5) + "." + e.date.slice(0, 4) : fmtDate(e.date)));
    var kind = L(IMAGING_KIND[e.kind] || "Снимок"), study = e.study ? T(e.study) : "";
    h.appendChild(el("span", { class: "kind" }, !study ? kind : study.toLowerCase().indexOf(kind.toLowerCase()) === 0 ? study : kind + ": " + study));
    c.appendChild(h);
    var ul = el("ul");
    e.lines.forEach(function (l, n) {
      var li = el("li", null, LANG === "ru" && l.ru ? l.ru : T(l.text));
      if (n === 0) { var s = el("span", { class: "muted" }, " · "); s.appendChild(docLink(e.doc, true)); li.appendChild(s); }
      ul.appendChild(li);
    });
    c.appendChild(ul);
    return c;
  }

  function healthSection() {
    var root = document.getElementById("health");
    root.replaceChildren();
    var ST = { alert: L("внимание"), attention: L("есть отклонения"), ok: L("в норме"), nodata: L("нет данных") };
    var RANK = { alert: 0, attention: 1, ok: 2 };
    var FIRST = ["glucose", "lipids"];
    panelsL().filter(function (p) { return p.status !== "nodata"; })
      // sugar first, cholesterol second, whatever their state; the rest by how alarming they are
      .sort(function (a, b) { var pa = FIRST.indexOf(a.id), pb = FIRST.indexOf(b.id); pa = pa < 0 ? FIRST.length : pa; pb = pb < 0 ? FIRST.length : pb; return pa - pb || RANK[a.status] - RANK[b.status]; })
      .forEach(function (p) {
        var c = el("div", { class: "hcard open", tabindex: "0", role: "button", "aria-expanded": "false", "aria-label": p.title + L(": показать анализы группы в таблице") });
        var h = el("h3");
        h.appendChild(el("span", null, p.title));
        h.appendChild(el("span", { class: "st " + p.status }, ST[p.status]));
        if (p.status_by_hand) h.appendChild(el("span", { class: "muted", style: "font-size:12px;font-weight:400;margin-left:6px" }, L("цвет задан вручную")));
        c.appendChild(h);
        var ul = el("ul");
        p.findings.forEach(function (f) {
          var li = el("li", null, f.text);
          if (f.level === "out") li.style.fontWeight = "600";
          ul.appendChild(li);
        });
        c.appendChild(ul);
        var more = el("div", { class: "more" });
        more.appendChild(el("span", null, L("Анализы группы в таблице ↓")));
        c.appendChild(more);
        // The analyses of the group open right under the card; «Свернуть» brings back the cards.
        var detail = el("div", { class: "hdetail" });
        detail.hidden = true;
        var label = more.firstChild;
        function fillDetail() {
          detail.replaceChildren();
          var rows = p.keys.map(function (k) { return CURRENT.filter(function (s) { return s.key === k; })[0]; }).filter(Boolean);
          var top = el("div", { class: "top" });
          top.appendChild(el("b", null, p.title));
          top.appendChild(collapseBtn());
          detail.appendChild(top);
          if (!rows.length) { detail.appendChild(el("div", { class: "muted" }, L("Нет анализов за выбранный период."))); return; }
          var shell = buildLabTable(rows, datesOf(rows)), wrap = shell.scroller;
          detail.appendChild(shell);
          var bottom = el("div", { class: "bottom" });
          bottom.appendChild(collapseBtn());
          detail.appendChild(bottom);
          // the newest dates are on the right: show them first
          requestAnimationFrame(function () { wrap.scrollLeft = wrap.scrollWidth; });
        }
        function collapseBtn() {
          var b = el("button", { type: "button", class: "gbtn" }, L("Свернуть ↑"));
          b.addEventListener("click", function (e) { e.stopPropagation(); setOpen(false, true); });
          return b;
        }
        function setOpen(on, back) {
          if (on) { OPEN_HEALTH[p.id] = true; fillDetail(); } else delete OPEN_HEALTH[p.id];
          detail.hidden = !on;
          c.classList.toggle("expanded", on);
          c.setAttribute("aria-expanded", on ? "true" : "false");
          label.textContent = on ? L("Свернуть ↑") : L("Анализы группы в таблице ↓");
          if (on) detail.scrollIntoView({ behavior: "smooth", block: "nearest" });
          else if (back) c.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        c.addEventListener("click", function () { setOpen(detail.hidden, false); });
        c.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(detail.hidden, false); } });
        root.appendChild(c);
        root.appendChild(detail);
        if (OPEN_HEALTH[p.id]) setOpen(true, false);
      });
  }
  var OPEN_HEALTH = {};

  // ---------- groups of related analytes: charts side by side (single values are in the table of all analyses) ----------
  function panelsSection(all, xMin, xMax, numericCount) {
    var root = document.getElementById("panels");
    root.replaceChildren();
    panelsL().forEach(function (p) {
      var members = p.keys.map(function (k) { return all.filter(function (s) { return s.key === k; })[0]; }).filter(Boolean);
      if (!members.length) return;
      var withTrend = members.filter(function (s) { return numericCount(s) >= 2; });
      // «Холестерин и жиры» with a statin: every chart is in «Препарат и его анализы» — the group is not shown
      var left = withTrend.filter(function (s) { return !MOVED.keys[s.key] && !MOVED.covered[s.key]; });
      if (MOVE_TO_DRUG[p.id] && withTrend.length && !left.length) return;
      withTrend = MOVE_TO_DRUG[p.id] ? left : withTrend;
      if (!withTrend.length) return; // measured once: only in the table «Все анализы по категориям»
      var box = el("div", { class: "panel", id: "panel-" + p.id });
      var ph = el("h3", null, p.title);
      var gb = el("button", { class: "gbtn", type: "button" }, L("Общий график"));
      gb.addEventListener("click", function () { openGroup(p); });
      ph.appendChild(gb);
      box.appendChild(ph);
      box.appendChild(el("div", { class: "about" }, p.about));
      var g = el("div", { class: "grid" });
      withTrend.forEach(function (s) { g.appendChild(card(s, xMin, xMax)); });
      box.appendChild(g);
      root.appendChild(box);
    });
  }

  function table(s) {
    var d = el("details");
    d.appendChild(el("summary", null, L("Таблица значений")));
    var tb = el("table");
    var hr = el("tr");
    ["Дата", "Значение", "Норма", "", "Документ"].forEach(function (h) { hr.appendChild(el("th", null, L(h))); });
    tb.appendChild(hr);
    s.points.slice().reverse().forEach(function (p) {
      var r = el("tr");
      [fmtDate(p.date), T(p.text) + " " + (s.unit || ""), p.ref || fmtRange(p.lo, p.hi), outLabel(p.out), srcOf(p)]
        .forEach(function (v) { r.appendChild(el("td", null, v)); });
      tb.appendChild(r);
    });
    d.appendChild(tb);
    return d;
  }

  /** «obden» / «ob den» / «через день»: every other day. */
  function everyOtherDay(e) { return /\\bob\\s?den\\b|через день/i.test((e.dose || "") + " " + e.quote); }
  var UNIT_RU = { mg: "мг", "мг": "мг", ug: "мкг", "µg": "мкг", "μg": "мкг", mcg: "мкг", "мкг": "мкг", g: "г", "г": "г", iu: "МЕ", "ме": "МЕ", ml: "мл", "мл": "мл" };
  var UNIT_RE = "(mg|мг|ug|µg|μg|mcg|мкг|g|г|iu|ме|ml|мл)";
  var SCHEME_RE = /\\d+(?:[.,\\/]\\d+)?\\s*-\\s*\\d+(?:[.,\\/]\\d+)?\\s*-\\s*\\d+(?:[.,\\/]\\d+)?/;
  /** The unit the drug is written with in its other records ("Atoris 10 mg"), for a record that prints only "10". */
  function courseUnit(c) {
    for (var i = 0; i < c.events.length; i++) {
      var m = new RegExp("\\\\d\\\\s*" + UNIT_RE + "(?![\\\\p{L}])", "iu").exec(c.events[i].dose || "");
      if (m) return UNIT_RU[m[1].toLowerCase()];
    }
    return "";
  }
  /**
   * One form for every dose: "10 мг · 0-0-1 · через день (obden)". The amount gets the drug's unit when the record
   * leaves it out; "через день" when the record says obden, or (inferDaily) when the analysis date is before a hand-set
   * «every day from» date, "каждый день" after it. The record itself stays in the tooltip.
   */
  function doseLabel(c, e, at, inferDaily) {
    var d = e.dose || "";
    var sch = SCHEME_RE.exec(d);
    var rest = sch ? d.replace(sch[0], " ") : d;
    var m = new RegExp("(\\\\d+(?:[.,]\\\\d+)?)\\\\s*\\\\??\\\\s*" + UNIT_RE + "?(?![\\\\p{L}])", "iu").exec(rest);
    var parts = [];
    if (m) parts.push(m[1].replace(".", ",") + " " + L(m[2] ? UNIT_RU[m[2].toLowerCase()] : courseUnit(c)));
    if (sch) parts.push(sch[0].replace(/\\s+/g, ""));
    var from = DATA.daily_from && c.drug_id && DATA.daily_from[c.drug_id];
    if (everyOtherDay(e) || (inferDaily && from && at < from)) parts.push(L("через день (obden)"));
    else if (from && (inferDaily ? at : e.date) >= from) parts.push(L("каждый день"));
    return parts.length ? parts.join(" · ").replace(/\\s+·/g, " ·").trim() : (d ? T(d) : L("доза не указана"));
  }
  /** The prescriptions shown with the drug charts: after a hand-set «every day from» date, lists still written «obden» are left out. */
  function shownEvents(c) {
    var from = DATA.daily_from && c.drug_id && DATA.daily_from[c.drug_id];
    return from ? c.events.filter(function (e) { return !(e.date >= from && everyOtherDay(e)); }) : c.events;
  }

  // "Левотироксин: 25 мкг с 20.12.2025 → 50 мкг с 20.06.2026" — every prescription with its own date
  function shortDose(d) { d = T(d); var m = d && /\\d+(?:[.,]\\d+)?\\s*[^\\s\\d]+/.exec(d); return m ? m[0] : (d || ""); }
  function laneText(c) {
    // a repeated prescription with the same dose is not repeated in the text (its tick stays on the chart)
    return c.name + ": " + c.events.filter(function (e, i, a) { return i === 0 || shortDose(e.dose) !== shortDose(a[i - 1].dose); }).map(function (e) {
      var d = shortDose(e.dose);
      return (d ? d + " " : "") + L("с ") + fmtDate(e.date);
    }).join(" → ") + (c.end ? L(" · по ") + fmtDate(c.end) + (c.replaced_by ? " " + L("(заменён на ") + L(c.replaced_by.name) + ")" : "") : "");
  }
  /** "с 17.02.2023 по 03.02.2025" or "с 17.02.2023 — по сей день по выпискам". */
  function histOf(id) { for (var i = 0; i < DATA.med_history.length; i++) if (DATA.med_history[i].course === id) return DATA.med_history[i]; return null; }
  /** «с 06.05.2024 · отменён 29.09.2026» / «… · нет в списке с 28.05.2026» / «… — продолжается по последней выписке». */
  function historyPeriod(c, mh) {
    if (!mh) return coursePeriod(c);
    var onOff = mh.changes.filter(function (x) { return x.kind !== "dose"; });
    var lastStop = onOff.length && (onOff[onOff.length - 1].kind === "stop" || onOff[onOff.length - 1].kind === "pause") ? onOff[onOff.length - 1] : null;
    // a stop the doctor wrote is said first; the hand mark adds what she really does
    if (mh.by_hand && mh.by_hand.not_taking && lastStop && lastStop.kind === "stop") return L("с ") + fmtDate(mh.first.date) + L(" · отменён ") + fmtDate(lastStop.date);
    if (mh.by_hand) return L("с ") + fmtDate(mh.first.date) + (mh.by_hand.not_taking ? L(" · реально не принимает (отмечено вручную)") : L(" — реально принимает (отмечено вручную)"));
    // after a pause she made (forgot, ran out) the course goes on from its first prescription
    var start = mh.changes.filter(function (x, i, all) { return x.kind === "restart" && !(i > 0 && all.slice(0, i).filter(function (y) { return y.kind !== "dose"; }).pop().kind === "pause"); }).pop() || mh.first;
    if (lastStop) return L("с ") + fmtDate(mh.first.date) + L(" · отменён ") + fmtDate(lastStop.date);
    if (mh.gone) return L("с ") + fmtDate(start.date) + L(" · нет в списке препаратов с ") + fmtDate(mh.gone.date);
    if (c.end) return coursePeriod(c);
    return L("с ") + fmtDate(start.date) + L(" — продолжается по последней выписке");
  }
  function coursePeriod(c) {
    return L("с ") + fmtDate(c.events[0].date) + (c.end ? L(" по ") + fmtDate(c.end) : L(" — продолжается по последней выписке"));
  }

  function drawChart(box, s, pts, xMin, xMax, lanes, big) {
    lanes = lanes || [];
    // big: charts of drugs — taller, larger text and points, readable on a tablet
    // big (drug charts): no dose text above the plot, only the bar and ticks (doses are in the tick titles)
    var LANE = big ? 18 : 22;
    var W = Math.max(box.clientWidth, 220), H = (big ? 320 : 210) + lanes.length * LANE;
    var m = { l: big ? 56 : 48, r: big ? 78 : 66, t: 16 + lanes.length * LANE, b: big ? 36 : 28 };
    var last = pts[pts.length - 1];
    var lo = last.lo, hi = last.hi;
    var vals = pts.map(function (p) { return p.value; });
    if (lo !== null) vals.push(lo);
    if (hi !== null) vals.push(hi);
    var yMin = Math.min.apply(null, vals), yMax = Math.max.apply(null, vals);
    var pad = (yMax - yMin) * 0.12 || Math.abs(yMax) * 0.1 || 1;
    yMin -= pad; yMax += pad;
    var span0 = yMax - yMin;
    if (lo === null && hi !== null && hi - yMin < span0 * 0.2) yMin = hi - span0 * 0.2;
    if (hi === null && lo !== null && yMax - lo < span0 * 0.2) yMax = lo + span0 * 0.2;
    if (Math.min.apply(null, pts.map(function (p) { return p.value; })) >= 0 && yMin < 0) yMin = 0;
    var ticks = niceTicks(yMin, yMax, 4);
    yMin = Math.min(yMin, ticks[0]); yMax = Math.max(yMax, ticks[ticks.length - 1]);
    var X = function (d) { return m.l + (t(d) - xMin) / (xMax - xMin || 1) * (W - m.l - m.r); };
    var Y = function (v) { return m.t + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - m.t - m.b); };

    var root = svg("svg", { viewBox: "0 0 " + W + " " + H, height: H, tabindex: "0", role: "img", class: big ? "big" : "",
      "aria-label": s.name + ": " + pts.length + L(" измерений, последнее ") + last.text + " " + (s.unit || "") + " (" + fmtDate(last.date) + ")" });

    // reference band (latest printed range), recessive
    if (lo !== null || hi !== null) {
      var y0 = Y(hi !== null ? Math.min(hi, yMax) : yMax), y1 = Y(lo !== null ? Math.max(lo, yMin) : yMin);
      root.appendChild(svg("rect", { x: m.l, y: y0, width: W - m.l - m.r, height: Math.max(0, y1 - y0), fill: "var(--norm-fill)" }));
      // dashed lines on the printed limits (only real limits, not the edge of the chart)
      [[hi, y0, hi !== null && hi <= yMax], [lo, y1, lo !== null && lo >= yMin]].forEach(function (b) {
        if (b[2]) root.appendChild(svg("line", { x1: m.l, x2: W - m.r, y1: b[1], y2: b[1], stroke: "var(--norm-line)", "stroke-width": 1.5, "stroke-dasharray": "5 3" }));
      });
      if (y1 - y0 >= 16) root.appendChild(svg("text", { x: m.l + 4, y: y0 + 12, class: "bandlabel" }, L("норма")));
    }
    // gridlines + y ticks
    var g = svg("g", { class: "axis" });
    ticks.forEach(function (v) {
      g.appendChild(svg("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: "var(--grid)", "stroke-width": 1 }));
      g.appendChild(svg("text", { x: m.l - 6, y: Y(v) + 4, "text-anchor": "end" }, fmtNum(v)));
    });
    // x axis: baseline + date ticks
    g.appendChild(svg("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: "var(--axis)", "stroke-width": 1 }));
    var spanYears = (xMax - xMin) / (365.25 * 864e5);
    var xt = [];
    if (spanYears >= 2) {
      for (var yr = new Date(xMin).getUTCFullYear() + 1; Date.UTC(yr, 0, 1) <= xMax; yr++) xt.push([Date.UTC(yr, 0, 1), String(yr)]);
      while (xt.length > 6) xt = xt.filter(function (_, i) { return i % 2 === 0; });
    } else {
      var d0 = new Date(xMin); d0.setUTCDate(1); d0.setUTCMonth(d0.getUTCMonth() + 1);
      var stepM = spanYears > 1 ? 3 : spanYears > 0.4 ? 2 : 1;
      for (; d0.getTime() <= xMax; d0.setUTCMonth(d0.getUTCMonth() + stepM))
        xt.push([d0.getTime(), String(d0.getUTCMonth() + 1).padStart(2, "0") + "." + d0.getUTCFullYear()]);
      while (xt.length > 5) xt = xt.filter(function (_, i) { return i % 2 === 0; });
    }
    xt.forEach(function (x) {
      var px = m.l + (x[0] - xMin) / (xMax - xMin || 1) * (W - m.l - m.r);
      g.appendChild(svg("text", { x: px, y: H - m.b + (big ? 22 : 17), "text-anchor": "middle" }, x[1]));
    });
    root.appendChild(g);

    // medication lanes above the plot: a bar from the first prescription onward, a tick at every
    // prescription (dose changes), a hairline through the plot at each, and a visible text label
    lanes.forEach(function (c, li) {
      var yLane = (big ? -2 : 6) + li * LANE;
      var left = m.l, right = W - m.r;
      var evs = big ? shownEvents(c) : c.events;
      if (!evs.length) return;
      var xs = evs.map(function (e) { return Math.min(Math.max(X(e.date), left), right); });
      var xEnd = c.end ? Math.min(Math.max(X(c.end), left), right) : right;
      var lane = svg("g", {});
      if (big) lane.appendChild(svg("rect", { x: xs[0], y: m.t, width: Math.max(2, xEnd - xs[0]), height: H - m.b - m.t, fill: "var(--med)", opacity: 0.10 }));
      lane.appendChild(svg("rect", { x: xs[0], y: yLane + 9, width: Math.max(2, xEnd - xs[0]), height: big ? 9 : 6, rx: 4, fill: "var(--med)", opacity: big ? 0.55 : 0.35 }));
      if (c.end) {
        var cap = svg("rect", { x: xEnd - 1.5, y: yLane + 4, width: 3, height: 16, rx: 1, fill: "var(--text-secondary)" });
        cap.appendChild(svg("title", {}, fmtDate(c.end) + ": " + c.name + L(" — конец приёма") + (c.replaced_by ? L(", дальше ") + L(c.replaced_by.name) : "")));
        lane.appendChild(cap);
        lane.appendChild(svg("line", { x1: xEnd, x2: xEnd, y1: m.t, y2: H - m.b, stroke: "var(--text-secondary)", "stroke-width": 1, "stroke-dasharray": "3 3", opacity: 0.6 }));
      }
      evs.forEach(function (e, i) {
        var tk = svg("rect", { x: xs[i] - (big ? 2.5 : 1.5), y: yLane + 6, width: big ? 5 : 3, height: big ? 15 : 12, rx: 1.5, fill: "var(--med)" });
        tk.appendChild(svg("title", {}, fmtDate(e.date) + ": " + c.name + (e.dose ? " " + T(e.dose) : "") + " — «" + T(e.quote) + "», " + docRef(e.doc, true)));
        lane.appendChild(tk);
        lane.appendChild(svg("line", { x1: xs[i], x2: xs[i], y1: m.t, y2: H - m.b, stroke: "var(--med)", "stroke-width": big ? 1.5 : 1, opacity: 0.6 }));
      });
      root.appendChild(lane);
      if (big) return;
      var label = svg("text", { x: xs[0], y: yLane + 4, class: "medlabel" }, laneText(c, false));
      lane.appendChild(label);
      // keep the label inside the chart: shift left if it overflows on the right
      requestAnimationFrame(function () {
        var w = label.getComputedTextLength ? label.getComputedTextLength() : 0;
        if (xs[0] + w > W - 4) label.setAttribute("x", Math.max(4, W - 4 - w));
        if (w > W - 8) { label.setAttribute("x", 4); label.setAttribute("textLength", W - 8); label.setAttribute("lengthAdjust", "spacingAndGlyphs"); }
      });
    });

    // the line (white in the dark theme) and the points: green within the printed norm, red above, blue below;
    // a point without a printed norm takes the line color
    function pointColor(p) { return p.out === "high" ? "var(--critical)" : p.out === "low" ? "var(--series-1)" : p.lo !== null || p.hi !== null ? "var(--pt-ok)" : "var(--chart-line)"; }
    if (pts.length > 1) {
      root.appendChild(svg("path", { d: pts.map(function (p, i) { return (i ? "L" : "M") + X(p.date) + "," + Y(p.value); }).join(""),
        fill: "none", stroke: "var(--chart-line)", "stroke-width": big ? 3 : 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    }
    pts.forEach(function (p) {
      root.appendChild(svg("circle", { cx: X(p.date), cy: Y(p.value), r: big ? 6.5 : 5, fill: pointColor(p),
        stroke: "var(--surface-1)", "stroke-width": 2 }));
      if (p.out) root.appendChild(svg("text", { x: X(p.date), y: Y(p.value) + (p.out === "high" ? (big ? -12 : -9) : (big ? 22 : 17)), "text-anchor": "middle", class: "tick" }, p.out === "high" ? "▲" : "▼"));
    });
    // end label: the latest value only
    root.appendChild(svg("text", { x: X(last.date) + (big ? 12 : 9), y: Y(last.value) + 5, class: "endlabel" }, last.text));

    // hover / keyboard: crosshair snaps to the nearest measurement
    var cross = svg("line", { y1: m.t, y2: H - m.b, stroke: "var(--axis)", "stroke-width": 1, visibility: "hidden" });
    root.appendChild(cross);
    var hit = svg("rect", { x: m.l - 12, y: 0, width: W - m.l - m.r + 24, height: H, fill: "transparent" });
    root.appendChild(hit);
    var tip = el("div", { class: "tip" });
    box.appendChild(root);
    box.appendChild(tip);
    var current = -1;
    function show(i) {
      current = i;
      var p = pts[i], x = X(p.date);
      cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.setAttribute("visibility", "visible");
      tip.replaceChildren();
      tip.appendChild(el("div", { style: "font-weight:600" }, s.name));
      var l1 = el("div"); l1.appendChild(el("span", { class: "k" + (p.out ? " out" + (p.out === "low" ? " lo" : "") : "") })); l1.appendChild(el("span", { class: "v" }, T(p.text) + " " + (s.unit || "")));
      tip.appendChild(l1);
      tip.appendChild(el("div", { class: "muted" }, fmtDate(p.date) + " · " + L("норма ") + fmtRange(p.lo, p.hi)));
      if (p.out) tip.appendChild(el("div", null, outLabel(p.out)));
      tip.appendChild(el("div", { class: "muted" }, srcOf(p)));
      if (p.printed) tip.appendChild(el("div", { class: "muted" }, "* " + pr(p)));
      tip.style.display = "block";
      var scale = box.clientWidth / W;
      var left = x * scale + 12;
      if (left + tip.offsetWidth > box.clientWidth) left = x * scale - tip.offsetWidth - 12;
      tip.style.left = Math.max(0, left) + "px";
      tip.style.top = Math.max(0, Y(p.value) * scale - tip.offsetHeight - 8) + "px";
    }
    function hide() { cross.setAttribute("visibility", "hidden"); tip.style.display = "none"; }
    function nearest(evt) {
      var r = root.getBoundingClientRect();
      var x = (evt.clientX - r.left) * (W / r.width);
      var best = 0;
      pts.forEach(function (p, i) { if (Math.abs(X(p.date) - x) < Math.abs(X(pts[best].date) - x)) best = i; });
      return best;
    }
    hit.addEventListener("pointermove", function (e) { show(nearest(e)); });
    hit.addEventListener("pointerdown", function (e) { show(nearest(e)); });
    hit.addEventListener("pointerleave", hide);
    root.addEventListener("focus", function () { show(pts.length - 1); });
    root.addEventListener("blur", hide);
    root.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { show(Math.max(0, current - 1)); e.preventDefault(); }
      if (e.key === "ArrowRight") { show(Math.min(pts.length - 1, current + 1)); e.preventDefault(); }
    });
  }

  // ---------- one big chart per group: every analyte against its own printed norm ----------
  // Units differ (g/l, µmol/l, %), so each value is placed relative to the norm of its own blank:
  // 0 = lower limit, 1 = upper limit. One shared axis, and the tooltip shows the real values.
  var CURRENT = [];
  var GROUP_MAX = 8; // validated categorical slots; more series would need invented colors
  var CLAMP_LO = -1.5, CLAMP_HI = 2.5;
  function normOf(p) {
    if (p.value === null) return null;
    if (p.lo !== null && p.hi !== null && p.hi > p.lo) return (p.value - p.lo) / (p.hi - p.lo);
    if (p.lo === null && p.hi !== null && p.hi > 0) return p.value / p.hi;
    if (p.hi === null && p.lo !== null && p.lo > 0) return (p.value - p.lo) / p.lo;
    return null;
  }
  function flagged(s) { return s.points.some(function (q) { return q.out; }); }

  function openGroup(panel) {
    var dlg = document.getElementById("groupDlg");
    document.getElementById("groupTitle").textContent = panel.title + L(" — общий график");
    document.getElementById("groupAbout").textContent = panel.about;
    var members = panel.keys.map(function (k) { return CURRENT.filter(function (s) { return s.key === k; })[0]; }).filter(Boolean);
    var withNorm = members.filter(function (s) { return s.points.some(function (q) { return normOf(q) !== null; }); });
    var noNorm = members.filter(function (s) { return withNorm.indexOf(s) < 0; });
    // A line keeps its style while it is on (style follows the analyte, not its rank). The first 8 lines
    // get the 8 validated colours; more lines reuse them with a dashed pattern (colour + dash).
    var state = withNorm.map(function (s) { return { s: s, slot: -1, on: false }; });
    function freeSlot() {
      for (var i = 0; ; i++) if (!state.some(function (x) { return x.on && x.slot === i; })) return i;
    }
    function turn(x, on) { if (on && !x.on) { x.slot = freeSlot(); x.on = true; } else if (!on) { x.on = false; x.slot = -1; } }
    var start = state.filter(function (x) { return flagged(x.s); });
    if (start.length < 3) start = start.concat(state.filter(function (x) { return start.indexOf(x) < 0; }).slice(0, 3 - start.length));
    start.slice(0, GROUP_MAX).forEach(function (x) { turn(x, true); });
    var lanes = DATA.courses.filter(function (c) { return members.some(function (s) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0; }); });

    var legend = document.getElementById("groupLegend");
    var chart = document.getElementById("groupChart");
    var api = null;
    function fillLegend() {
      legend.replaceChildren();
      var bar = el("div", { class: "lbtns" });
      var all = el("button", { type: "button", class: "gbtn" }, L("Показать все"));
      all.addEventListener("click", function () { state.forEach(function (x) { turn(x, true); }); fillLegend(); draw(); });
      var none = el("button", { type: "button", class: "gbtn" }, L("Скрыть все"));
      none.addEventListener("click", function () { state.forEach(function (x) { turn(x, false); }); fillLegend(); draw(); });
      var out = el("button", { type: "button", class: "gbtn" }, L("Только вне нормы"));
      out.addEventListener("click", function () { state.forEach(function (x) { turn(x, false); }); state.forEach(function (x) { if (flagged(x.s)) turn(x, true); }); fillLegend(); draw(); });
      bar.appendChild(all); bar.appendChild(none); bar.appendChild(out);
      legend.appendChild(bar);
      state.forEach(function (x) {
        var item = el("button", { type: "button", class: "litem" + (x.on ? " on" : ""), "aria-pressed": x.on ? "true" : "false" });
        var sw = svg("svg", { width: 22, height: 8, class: "lsw" });
        if (x.on) sw.appendChild(svg("line", { x1: 1, x2: 21, y1: 4, y2: 4, stroke: lineColor(x.slot), "stroke-width": 3, "stroke-dasharray": lineDash(x.slot), "stroke-linecap": "round" }));
        else sw.appendChild(svg("line", { x1: 1, x2: 21, y1: 4, y2: 4, stroke: "var(--axis)", "stroke-width": 1 }));
        item.appendChild(sw);
        item.appendChild(el("span", null, x.s.name + (x.s.unit ? ", " + x.s.unit : "")));
        if (flagged(x.s)) item.appendChild(el("span", { class: "lflag" }, "▲▼"));
        item.title = x.on ? L("Скрыть с графика") : L("Показать на графике");
        item.addEventListener("click", function () { turn(x, !x.on); fillLegend(); draw(); });
        item.addEventListener("mouseenter", function () { if (api && x.on) api.highlight(x.s.key); });
        item.addEventListener("mouseleave", function () { if (api) api.highlight(null); });
        legend.appendChild(item);
      });
    }
    var notes = [L("Шкала общая для всех: серая полоса — норма бланка (низ — нижняя граница, верх — верхняя). У каждого значения своя норма из его бланка, поэтому разные единицы можно сравнивать. Наведите на линию — всплывёт, что это за анализ, и настоящие числа за эту дату. Клик по показателю в списке слева — показать или скрыть; ▲▼ — бывал вне нормы.")];
    if (noNorm.length) notes.push(LF("Без нормы в бланке, поэтому не на общем графике: {0} — смотрите их отдельные графики в группе.", noNorm.map(function (s) { return s.name; }).join(", ")));
    document.getElementById("groupNote").textContent = notes.join(" ");
    fillLegend();
    if (!dlg.open) dlg.showModal();
    function draw() {
      api = drawGroup(chart, state.filter(function (x) { return x.on; }).map(function (x) { return { s: x.s, color: lineColor(x.slot), dash: lineDash(x.slot) }; }), lanes);
    }
    draw();
  }
  function lineColor(slot) { return "var(--c" + ((slot % GROUP_MAX) + 1) + ")"; }
  function lineDash(slot) { var k = Math.floor(slot / GROUP_MAX); return k === 0 ? "" : k === 1 ? "7 4" : "2 4"; }
  document.getElementById("groupClose").addEventListener("click", function () { document.getElementById("groupDlg").close(); });
  document.getElementById("groupDlg").addEventListener("click", function (e) { if (e.target === e.currentTarget) e.currentTarget.close(); });

  function drawGroup(box, list, lanes) {
    box.replaceChildren();
    if (!list.length) { box.appendChild(el("div", { class: "empty" }, L("Выберите показатели в списке слева или нажмите «Показать все»."))); return null; }
    var LANE = 20;
    var W = Math.max(box.clientWidth, 240), H = Math.max(380, Math.min(560, window.innerHeight * 0.62)) + lanes.length * LANE;
    var m = { l: 112, r: 24, t: 16 + lanes.length * LANE, b: 30 };
    var lines = list.map(function (x) {
      return { x: x, pts: x.s.points.filter(function (q) { return normOf(q) !== null; }).map(function (q) { return { p: q, y: normOf(q) }; }), marks: [] };
    });
    var dates = [], ys = [];
    lines.forEach(function (l) { l.pts.forEach(function (q) { dates.push(t(q.p.date)); ys.push(q.y); }); });
    var xMin = Math.min.apply(null, dates), xMax = Math.max.apply(null, dates);
    if (xMax - xMin < 864e5 * 60) { xMin -= 864e5 * 30; xMax += 864e5 * 30; }
    var xPad = (xMax - xMin) * 0.03; xMin -= xPad; xMax += xPad;
    var yMin = Math.max(CLAMP_LO, Math.min(0, Math.min.apply(null, ys)) - 0.15);
    var yMax = Math.min(CLAMP_HI, Math.max(1, Math.max.apply(null, ys)) + 0.15);
    var X = function (ms) { return m.l + (ms - xMin) / (xMax - xMin || 1) * (W - m.l - m.r); };
    var clamp = function (v) { return Math.max(yMin, Math.min(yMax, v)); };
    var Y = function (v) { return m.t + (1 - (clamp(v) - yMin) / (yMax - yMin)) * (H - m.t - m.b); };

    var root = svg("svg", { viewBox: "0 0 " + W + " " + H, height: H, tabindex: "0", role: "img", "aria-label": L("Общий график: ") + list.map(function (x) { return x.s.name; }).join(", ") });
    root.appendChild(svg("rect", { x: m.l, y: Y(1), width: W - m.l - m.r, height: Y(0) - Y(1), fill: "var(--norm-fill)" }));
    var g = svg("g", { class: "axis" });
    [[1, L("верхняя граница")], [0, L("нижняя граница")]].forEach(function (r) {
      g.appendChild(svg("line", { x1: m.l, x2: W - m.r, y1: Y(r[0]), y2: Y(r[0]), stroke: "var(--norm-line)", "stroke-width": 1.5, "stroke-dasharray": "5 3" }));
      g.appendChild(svg("text", { x: m.l - 8, y: Y(r[0]) + 4, "text-anchor": "end" }, r[1]));
    });
    g.appendChild(svg("text", { x: m.l - 8, y: Y(0.5) + 4, "text-anchor": "end" }, L("норма")));
    if (Y(yMax) < Y(1) - 24) g.appendChild(svg("text", { x: m.l - 8, y: (Y(yMax) + Y(1)) / 2 + 4, "text-anchor": "end" }, L("выше нормы ▲")));
    if (Y(yMin) > Y(0) + 24) g.appendChild(svg("text", { x: m.l - 8, y: (Y(yMin) + Y(0)) / 2 + 4, "text-anchor": "end" }, L("ниже нормы ▼")));
    g.appendChild(svg("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: "var(--axis)", "stroke-width": 1 }));
    var spanYears = (xMax - xMin) / (365.25 * 864e5), xt = [];
    if (spanYears >= 2) {
      for (var yr = new Date(xMin).getUTCFullYear() + 1; Date.UTC(yr, 0, 1) <= xMax; yr++) xt.push([Date.UTC(yr, 0, 1), String(yr)]);
      while (xt.length > 8) xt = xt.filter(function (_, i) { return i % 2 === 0; });
    } else {
      var d0 = new Date(xMin); d0.setUTCDate(1); d0.setUTCMonth(d0.getUTCMonth() + 1);
      var stepM = spanYears > 1 ? 2 : 1;
      for (; d0.getTime() <= xMax; d0.setUTCMonth(d0.getUTCMonth() + stepM))
        xt.push([d0.getTime(), String(d0.getUTCMonth() + 1).padStart(2, "0") + "." + d0.getUTCFullYear()]);
      while (xt.length > 9) xt = xt.filter(function (_, i) { return i % 2 === 0; });
    }
    xt.forEach(function (x) { g.appendChild(svg("text", { x: X(x[0]), y: H - m.b + 16, "text-anchor": "middle" }, x[1])); });
    root.appendChild(g);

    lanes.forEach(function (c, li) {
      var yLane = 6 + li * LANE, left = m.l, right = W - m.r;
      var xs = c.events.map(function (e) { return Math.min(Math.max(X(t(e.date)), left), right); });
      var xEnd = c.end ? Math.min(Math.max(X(t(c.end)), left), right) : right;
      root.appendChild(svg("rect", { x: xs[0], y: yLane + 9, width: Math.max(2, xEnd - xs[0]), height: 6, rx: 3, fill: "var(--med)", opacity: 0.35 }));
      if (c.end) {
        var cap = svg("rect", { x: xEnd - 1.5, y: yLane + 4, width: 3, height: 16, rx: 1, fill: "var(--text-secondary)" });
        cap.appendChild(svg("title", {}, fmtDate(c.end) + ": " + c.name + L(" — конец приёма") + (c.replaced_by ? L(", дальше ") + L(c.replaced_by.name) : "")));
        root.appendChild(cap);
        root.appendChild(svg("line", { x1: xEnd, x2: xEnd, y1: m.t, y2: H - m.b, stroke: "var(--text-secondary)", "stroke-width": 1, "stroke-dasharray": "3 3", opacity: 0.6 }));
      }
      c.events.forEach(function (e, i) {
        var tk = svg("rect", { x: xs[i] - 1.5, y: yLane + 6, width: 3, height: 12, rx: 1.5, fill: "var(--med)" });
        tk.appendChild(svg("title", {}, fmtDate(e.date) + ": " + c.name + (e.dose ? " " + T(e.dose) : "") + " — «" + T(e.quote) + "»"));
        root.appendChild(tk);
        root.appendChild(svg("line", { x1: xs[i], x2: xs[i], y1: m.t, y2: H - m.b, stroke: "var(--med)", "stroke-width": 1, opacity: 0.5 }));
      });
      var label = svg("text", { x: xs[0], y: yLane + 4, class: "medlabel" }, laneText(c));
      root.appendChild(label);
      requestAnimationFrame(function () {
        var w = label.getComputedTextLength ? label.getComputedTextLength() : 0;
        if (xs[0] + w > W - 4) label.setAttribute("x", Math.max(4, W - 4 - w));
      });
    });

    lines.forEach(function (l) {
      var grp = svg("g", {});
      if (l.pts.length > 1) grp.appendChild(svg("path", { d: l.pts.map(function (q, i) { return (i ? "L" : "M") + X(t(q.p.date)) + "," + Y(q.y); }).join(""),
        fill: "none", stroke: l.x.color, "stroke-width": 2, "stroke-dasharray": l.x.dash, "stroke-linejoin": "round", "stroke-linecap": "round", class: "gline" }));
      l.pts.forEach(function (q) {
        var cx = X(t(q.p.date)), cy = Y(q.y);
        grp.appendChild(svg("circle", { cx: cx, cy: cy, r: 4.5, fill: l.x.color, stroke: "var(--surface-1)", "stroke-width": 2 }));
        if (q.y > yMax || q.y < yMin) grp.appendChild(svg("text", { x: cx, y: cy + (q.y > yMax ? -8 : 16), "text-anchor": "middle", class: "tick" }, (q.y > yMax ? "↑ " : "↓ ") + T(q.p.text)));
      });
      l.g = grp;
      root.appendChild(grp);
    });
    // the name of the line under the pointer, right next to it
    var nameTag = svg("text", { class: "endlabel", visibility: "hidden" });
    root.appendChild(nameTag);

    var cross = svg("line", { y1: m.t, y2: H - m.b, stroke: "var(--axis)", "stroke-width": 1, visibility: "hidden" });
    root.appendChild(cross);
    var hit = svg("rect", { x: m.l - 12, y: 0, width: W - m.l - m.r + 24, height: H, fill: "transparent" });
    root.appendChild(hit);
    var tip = el("div", { class: "tip" });
    box.appendChild(root);
    box.appendChild(tip);
    var uniq = dates.filter(function (d, i) { return dates.indexOf(d) === i; }).sort(function (a, b) { return a - b; });

    function highlight(key) {
      lines.forEach(function (l) {
        var on = !key || l.x.s.key === key;
        l.g.setAttribute("opacity", on ? 1 : 0.25);
        var path = l.g.querySelector("path");
        if (path) path.setAttribute("stroke-width", key && on ? 3.5 : 2);
      });
    }
    // The line nearest to the pointer at this date (or, between measurements, nearest along its segment).
    function lineAt(px, py) {
      var best = null, bestD = 1e9;
      lines.forEach(function (l) {
        var xy = l.pts.map(function (q) { return [X(t(q.p.date)), Y(q.y)]; });
        for (var i = 0; i < xy.length; i++) {
          var d = Math.hypot(xy[i][0] - px, xy[i][1] - py);
          if (i + 1 < xy.length && px >= xy[i][0] && px <= xy[i + 1][0]) {
            var k = (px - xy[i][0]) / ((xy[i + 1][0] - xy[i][0]) || 1);
            d = Math.min(d, Math.abs(xy[i][1] + k * (xy[i + 1][1] - xy[i][1]) - py));
          }
          if (d < bestD) { bestD = d; best = l; }
        }
      });
      return bestD <= 28 ? best : null;
    }
    var current = -1;
    function show(i, near) {
      current = i;
      var d = uniq[i], x = X(d);
      cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.setAttribute("visibility", "visible");
      highlight(near ? near.x.s.key : null);
      tip.replaceChildren();
      if (near) {
        var head = el("div", { class: "row" });
        head.appendChild(el("span", { class: "sw", style: "background:" + near.x.color }));
        head.appendChild(el("b", null, near.x.s.name + (near.x.s.unit ? ", " + near.x.s.unit : "")));
        tip.appendChild(head);
        var lastQ = near.pts[near.pts.length - 1];
        nameTag.textContent = near.x.s.name;
        nameTag.setAttribute("x", Math.min(X(t(lastQ.p.date)) + 8, W - 4));
        nameTag.setAttribute("y", Y(lastQ.y) - 8);
        nameTag.setAttribute("text-anchor", X(t(lastQ.p.date)) + 8 > W - 160 ? "end" : "start");
        nameTag.setAttribute("visibility", "visible");
      } else nameTag.setAttribute("visibility", "hidden");
      tip.appendChild(el("div", { class: "muted" }, fmtDate(new Date(d).toISOString().slice(0, 10))));
      lines.forEach(function (l) {
        l.pts.filter(function (q) { return t(q.p.date) === d; }).forEach(function (q) {
          var r = el("div", { class: "row" });
          if (near && l !== near) r.style.opacity = "0.6";
          r.appendChild(el("span", { class: "sw", style: "background:" + l.x.color }));
          r.appendChild(el("span", null, l.x.s.name + ": "));
          r.appendChild(el("b", null, T(q.p.text) + (l.x.s.unit ? " " + l.x.s.unit : "")));
          r.appendChild(el("span", { class: "muted" }, L(" норма ") + fmtRange(q.p.lo, q.p.hi) + (q.p.out ? " · " + outLabel(q.p.out) : "") + (q.p.printed ? " · * " + pr(q.p) : "")));
          tip.appendChild(r);
        });
      });
      tip.style.display = "block";
      var scale = box.clientWidth / W, left = x * scale + 14;
      if (left + tip.offsetWidth > box.clientWidth) left = x * scale - tip.offsetWidth - 14;
      tip.style.left = Math.max(0, left) + "px";
      tip.style.top = (m.t * scale) + "px";
    }
    function hide() { cross.setAttribute("visibility", "hidden"); nameTag.setAttribute("visibility", "hidden"); tip.style.display = "none"; highlight(null); }
    hit.addEventListener("pointermove", function (e) {
      var r = root.getBoundingClientRect(), px = (e.clientX - r.left) * (W / r.width), py = (e.clientY - r.top) * (H / r.height), best = 0;
      uniq.forEach(function (d, i) { if (Math.abs(X(d) - px) < Math.abs(X(uniq[best]) - px)) best = i; });
      show(best, lineAt(px, py));
    });
    hit.addEventListener("pointerleave", hide);
    root.addEventListener("focus", function () { show(uniq.length - 1, null); });
    root.addEventListener("blur", hide);
    root.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { show(Math.max(0, current - 1), null); e.preventDefault(); }
      if (e.key === "ArrowRight") { show(Math.min(uniq.length - 1, current + 1), null); e.preventDefault(); }
    });
    return { highlight: highlight };
  }

  // ---------- all results as a table: usual lab sections, dates ascending ----------
  /** The table of some analyses: a row each, the dates (ascending) as columns; the name and the norm stay in view. */
  function shortDateOf(iso) { var p = iso.split("-"); return p[2] + "." + p[1] + "." + p[0].slice(2); }
  function datesOf(rows) {
    var dates = [];
    rows.forEach(function (s) { s.points.forEach(function (p) { if (dates.indexOf(p.date) < 0) dates.push(p.date); }); });
    return dates.sort();
  }
  function buildLabTable(rows, dates) {
    var shell = el("div", { class: "ltshell" });
    var wrap = el("div", { class: "ltwrap" });
    shell.appendChild(wrap);
    shell.appendChild(el("span", { class: "ltarr l", "aria-hidden": "true" }, "‹"));
    shell.appendChild(el("span", { class: "ltarr r", "aria-hidden": "true" }, "›"));
    shell.scroller = wrap;
    var tb = el("table", { class: "lt" });
    var thead = el("thead"), hr = el("tr");
    hr.appendChild(el("th", { class: "nm", scope: "col" }, L("Показатель")));
    hr.appendChild(el("th", { class: "ref", scope: "col", style: "text-align:left" }, L("Норма")));
    dates.forEach(function (d) { hr.appendChild(el("th", { scope: "col", title: fmtDate(d) }, shortDateOf(d))); });
    thead.appendChild(hr);
    tb.appendChild(thead);
    var body = el("tbody");
    rows.forEach(function (s) {
      var r = el("tr", { "data-key": s.key });
      var nm = el("th", { class: "nm", scope: "row" });
      nm.appendChild(el("span", null, s.name));
      if (s.unit) nm.appendChild(el("span", { class: "u" }, s.unit));
      r.appendChild(nm);
      // Norm of the latest value that has one: a value copied from a report's text often has none.
      var withRef = s.points.filter(function (p) { return p.ref || p.lo !== null || p.hi !== null; });
      var last = withRef.length ? withRef[withRef.length - 1] : s.points[s.points.length - 1];
      r.appendChild(el("td", { class: "ref" }, last.ref || fmtRange(last.lo, last.hi)));
      dates.forEach(function (d) {
        var p = s.points.filter(function (x) { return x.date === d; })[0];
        if (!p) { r.appendChild(el("td", { class: "empty" }, "·")); return; }
        var td = el("td", { class: "v" + (p.out ? " out" : ""), title: fmtDate(d) + " · " + L("норма ") + (p.ref || fmtRange(p.lo, p.hi)) + " · " + srcOf(p) + (p.printed ? " · " + pr(p) : "") });
        td.appendChild(el("span", null, T(p.text)));
        if (p.printed) td.appendChild(el("sup", { class: "muted", "aria-label": pr(p) }, "*"));
        if (p.out) td.appendChild(el("span", { class: "f " + (p.out === "high" ? "hi" : "lo"), "aria-label": p.out === "high" ? L("выше нормы") : L("ниже нормы") }, p.out === "high" ? "▲" : "▼"));
        r.appendChild(td);
      });
      body.appendChild(r);
    });
    tb.appendChild(body);
    wrap.appendChild(tb);
    // Quiet scroll hint: a soft fade with a «›» on the side where more columns are, a shadow under the fixed columns once scrolled.
    function edges() {
      var max = wrap.scrollWidth - wrap.clientWidth;
      shell.classList.toggle("more-right", max > 2 && wrap.scrollLeft < max - 2);
      shell.classList.toggle("more-left", wrap.scrollLeft > 2);
    }
    wrap.addEventListener("scroll", edges, { passive: true });
    if (window.ResizeObserver) new ResizeObserver(edges).observe(wrap);
    requestAnimationFrame(edges);
    return shell;
  }

  function labTableSection(series) {
    var nav = document.getElementById("catnav");
    var root = document.getElementById("labtable");
    nav.replaceChildren();
    root.replaceChildren();
    var byKey = {};
    series.forEach(function (s) { byKey[s.key] = s; });
    var any = false;
    categoriesL().forEach(function (c) {
      var rows = c.keys.map(function (k) { return byKey[k]; }).filter(Boolean);
      if (!rows.length) return;
      any = true;
      var dates = [];
      rows.forEach(function (s) { s.points.forEach(function (p) { if (dates.indexOf(p.date) < 0) dates.push(p.date); }); });
      dates.sort();
      var lastOut = function (s) { return s.points[s.points.length - 1].out; };
      var highNow = rows.filter(function (s) { return lastOut(s) === "high"; }).length;
      var lowNow = rows.filter(function (s) { return lastOut(s) === "low"; }).length;
      var outNow = highNow + lowNow;

      var chip = el("a", { href: "#cat-" + c.id });
      chip.appendChild(el("span", null, c.title));
      chip.appendChild(el("span", { class: "n", title: L("всего анализов") }, String(rows.length)));
      if (highNow) chip.appendChild(el("span", { class: "hi", title: L("выше нормы") }, "▲ " + highNow));
      if (lowNow) chip.appendChild(el("span", { class: "lo", title: L("ниже нормы") }, "▼ " + lowNow));
      chip.addEventListener("click", function () { var d = document.getElementById("cat-" + c.id); if (d) d.open = true; });
      nav.appendChild(chip);

      var box = el("details", { class: "cat", id: "cat-" + c.id });
      box.open = outNow > 0;
      var sum = el("summary");
      sum.appendChild(el("span", null, c.title));
      sum.appendChild(el("span", { class: "meta" }, L("показателей: ") + rows.length + L(" · дат: ") + dates.length + (outNow ? L(" · вне нормы в последнем анализе: ") + outNow : "")));
      box.appendChild(sum);
      var shell = buildLabTable(rows, dates), wrap = shell.scroller;
      box.appendChild(shell);
      // «Свернуть» at the end of the table: closes the category and returns to its title
      var bottom = el("div", { class: "tblbottom" });
      var closeBtn = el("button", { type: "button", class: "gbtn" }, L("Свернуть ↑"));
      closeBtn.addEventListener("click", function () { box.open = false; box.scrollIntoView({ behavior: "smooth", block: "nearest" }); });
      bottom.appendChild(closeBtn);
      box.appendChild(bottom);
      root.appendChild(box);
      // the newest dates are on the right: show them first
      var toEnd = function () { wrap.scrollLeft = wrap.scrollWidth; };
      box.addEventListener("toggle", toEnd);
      requestAnimationFrame(toEnd);
    });
    if (!any) root.appendChild(el("div", { class: "empty" }, L("Нет анализов за выбранный период.")));
  }

  // ---------- conclusions timeline (newest first) ----------
  function timeline(items) {
    var root = document.getElementById("timeline");
    root.replaceChildren();
    if (!items.length) { root.appendChild(el("div", { class: "muted" }, L("Нет заключений за выбранный период."))); return; }
    var byDoc = {};
    var order = [];
    items.forEach(function (i) { if (!byDoc[i.doc]) { byDoc[i.doc] = []; order.push(i.doc); } byDoc[i.doc].push(i); });
    order.sort(function (a, b) { return byDoc[b][0].date.localeCompare(byDoc[a][0].date) || b - a; });
    order.forEach(function (docId) {
      var list = byDoc[docId], first = list[0];
      var d = el("details", { class: "doc", id: "doc-" + docId });
      d.appendChild(el("summary", { class: "when" }, fmtDate(first.date) + " · " + (DOC_TYPE[first.docType] ? L(DOC_TYPE[first.docType]) : first.docType) + (first.who ? ": " + T(first.who) : "")));
      SECTION_ORDER.forEach(function (sec) {
        var xs = list.filter(function (i) { return i.section === sec; });
        if (!xs.length) return;
        d.appendChild(el("div", { class: "sec" }, L(SECTION[sec])));
        var ul = el("ul");
        xs.forEach(function (i) {
          var li = el("li", null, "«" + T(i.quote) + "»");
          if (icdText(i.icd10, i.quote)) li.appendChild(el("span", { class: "muted" }, L(" · МКБ-10 ") + icdText(i.icd10, i.quote)));
          ul.appendChild(li);
        });
        d.appendChild(ul);
      });
      var src = el("div", { class: "note" });
      src.appendChild(originalLink(docId, true));
      d.appendChild(src);
      root.appendChild(d);
    });
  }

  // ---------- every top-level section folds and unfolds (handy on a tablet); the choice is remembered on this device ----------
  var secTimer;
  function setupSections() {
    var root = document.querySelector(".viz-root");
    var kids = Array.prototype.slice.call(root.children);
    var cur = null;
    kids.forEach(function (n) {
      if (n.tagName === "H2") {
        var key = "health-kite-sec:" + (n.id || n.textContent.trim());
        cur = el("details", { class: "sec", "data-key": key });
        // folded by default; unfolded only where it was unfolded on this device before
        var closed = true;
        try { closed = localStorage.getItem(key) !== "1"; } catch (e) {}
        cur.open = !closed;
        var sum = el("summary");
        root.insertBefore(cur, n);
        sum.appendChild(n);
        // an explicit button on the right: big enough for a finger, says what a tap does
        var tg = el("span", { class: "sectg", "aria-hidden": "true" });
        tg.appendChild(el("span", { class: "o", "data-t": "" }, "Свернуть"));
        tg.appendChild(el("span", { class: "c", "data-t": "" }, "Развернуть"));
        sum.appendChild(tg);
        cur.appendChild(sum);
        // at the end of a long section: fold it without scrolling back up
        var end = el("div", { class: "secend" });
        var eb = el("button", { type: "button", class: "secclose", "data-t": "" }, "Свернуть секцию ↑");
        eb.addEventListener("click", (function (d) { return function () {
          d.open = false;
          var top = d.getBoundingClientRect().top;
          if (top < 0) d.scrollIntoView({ block: "start" });
        }; })(cur));
        end.appendChild(eb);
        cur._end = end;
        cur.addEventListener("toggle", function () {
          var d = this;
          try { localStorage.setItem(d.getAttribute("data-key"), d.open ? "1" : "0"); } catch (e) {}
          // charts are drawn to the width they get: draw again what was folded while drawing
          if (d.open && d.querySelector("svg")) { clearTimeout(secTimer); secTimer = setTimeout(render, 60); }
        });
        return;
      }
      if (!cur || n.tagName === "DIALOG" || n.classList.contains("foot")) { cur = n.tagName === "DIALOG" || n.classList.contains("foot") ? null : cur; return; }
      cur.insertBefore(n, cur._end && cur._end.parentNode === cur ? cur._end : null);
      if (cur._end && cur._end.parentNode !== cur) cur.appendChild(cur._end);
    });
    var bar = document.querySelector(".filters");
    [["Свернуть всё", false], ["Развернуть всё", true]].forEach(function (x) {
      var b = el("button", { type: "button", class: "secall", "data-t": "" }, x[0]);
      b.addEventListener("click", function () {
        document.querySelectorAll("details.sec").forEach(function (d) { d.open = x[1]; });
      });
      bar.insertBefore(b, document.getElementById("theme"));
    });
  }
  setupSections();

  document.getElementById("period").addEventListener("change", render);
  document.getElementById("theme").addEventListener("click", function () {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("health-kite-theme", next); } catch (e) {}
  });
  var rt;
  window.addEventListener("resize", function () { clearTimeout(rt); rt = setTimeout(render, 150); });
  render();
})();
</script></body></html>`;
}
