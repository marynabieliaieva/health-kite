// The overall picture as one self-contained HTML page: every analyte over time with its
// reference range, what is out of range now, and the timeline of conclusions.
// No external scripts or fonts — medical data never leaves the computer.
import type { Store } from "./store.js";
import type { VerifiedReview } from "./review.js";
import type { ResearchResult } from "./research.js";
import { beforeAfter, buildCourses, type BeforeAfter, type MedCourse } from "./medications.js";
import { categorize } from "./categories.js";
import { ANALYTES, normalizeUnit } from "./analytes.js";
import { computeIndices, doctorDiagnoses, historyGroups, summarizePanels, type HistoryGroup, type PanelSummary } from "./panels.js";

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
  /** Indices computed from values measured on the same date (lipid ratios, NLR). */
  computed: DashSeries[];
  /** Related analytes grouped, each with a plain summary of what is out of range. */
  panels: PanelSummary[];
  /** Usual lab-report sections for the table of all results. */
  categories: { id: string; title: string; keys: string[] }[];
  /** Diagnoses and conclusions from doctors, newest first. */
  diagnoses: { date: string; text: string; who: string | null; icd10: string | null }[];
  /** Anamnesis and diagnoses from the doctors' conclusions, grouped by doctor. */
  history: { anamnesis: HistoryGroup[]; diagnoses: HistoryGroup[] };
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
export function patientLabel(p: DashboardData["patient"]): string {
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
    return fits.length === 1 ? fits[0] : "";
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
      out: outOfRange(v.value, v.comparator, v.ref_low, v.ref_high),
      doc: v.document_id,
      lab: v.institution,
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
  const courses = buildCourses(items);
  const computed = computeIndices(series);
  return {
    patient: { id: p.id, age: ageOn(p.birth_date, new Date().toISOString().slice(0, 10)), ...store.getProfile(p.id) },
    generated_at: new Date().toISOString(),
    documents: store.listDocuments(patientId).length,
    unconfirmed_documents: store.listDocuments(patientId).filter((d) => !d.confirmed_at).length,
    series,
    items,
    courses,
    links: beforeAfter(courses, series),
    computed,
    panels: summarizePanels(series, computed),
    categories: categorize(series),
    diagnoses: doctorDiagnoses(items),
    history: (() => {
      const rows = store.items(patientId, ["anamnesis", "diagnosis"]);
      const ru = store.translations("ru");
      return { anamnesis: historyGroups(rows, "anamnesis", ru), diagnoses: historyGroups(rows, "diagnosis", ru, true) };
    })(),
  };
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderDashboard(data: DashboardData): string {
  // "<" is escaped so "</script>" inside a quote cannot end the data block; U+2028/2029 break old JS parsers.
  const json = JSON.stringify({ ...data, patient_label: patientLabel(data.patient) })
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
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --page: #0b0b0b; --surface-1: #191919; --text-primary: #efefef; --text-secondary: #9c9c9c;
    --grid: #303030; --axis: #474747; --band: #262626; --norm-fill: rgba(83,197,86,0.16); --norm-line: rgba(83,197,86,0.65); --border: rgba(255,255,255,0.10);
    --series-1: #338ced; --good-text: #53c556; --med: #00a888; --c1:#338ced;--c2:#e76624;--c3:#00a888;--c4:#d28e05;--c5:#e24d8b;--c6:#0aac23;--c7:#9887ef;--c8:#eb6263;
  }
}
:root[data-theme="dark"] .viz-root {
  color-scheme: dark;
  --page: #0b0b0b; --surface-1: #191919; --text-primary: #efefef; --text-secondary: #9c9c9c;
  --grid: #303030; --axis: #474747; --band: #262626; --norm-fill: rgba(83,197,86,0.16); --norm-line: rgba(83,197,86,0.65); --border: rgba(255,255,255,0.10);
  --series-1: #338ced; --good-text: #53c556; --med: #00a888; --c1:#338ced;--c2:#e76624;--c3:#00a888;--c4:#d28e05;--c5:#e24d8b;--c6:#0aac23;--c7:#9887ef;--c8:#eb6263;
}
* { box-sizing: border-box; }
body { margin: 0; }
.viz-root { font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text-primary); background: var(--page); min-height: 100vh; padding: 24px; }
h1 { font-size: 22px; margin: 0; } h2 { font-size: 17px; margin: 28px 0 10px; }
.sub { color: var(--text-secondary); margin: 2px 0 16px; }
.filters { display: flex; gap: 8px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
.filters select, .filters button { font: inherit; padding: 5px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-1); color: var(--text-primary); }
#range { margin: 0 4px; }
.history { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(420px, 100%), 1fr)); gap: 12px; }
.history .hcard h3 { display: block; margin-bottom: 2px; } .history .role { color: var(--text-secondary); font-size: 12px; margin-bottom: 6px; }
.history li .d { color: var(--text-secondary); font-size: 12px; margin-right: 4px; } .history .cs { color: var(--text-secondary); font-size: 12px; display: block; }
.langsw { display: inline-flex; gap: 0; margin-left: 8px; vertical-align: middle; }
.langsw button { font: inherit; font-size: 12px; padding: 2px 9px; border: 1px solid var(--border); background: var(--surface-1); color: var(--text-secondary); cursor: pointer; }
.langsw button:first-child { border-radius: 6px 0 0 6px; } .langsw button:last-child { border-radius: 0 6px 6px 0; border-left: 0; }
.langsw button.on { color: var(--text-primary); background: var(--band); }
.card, .alerts, .timeline { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.card, .alerts, .timeline { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.tile .label { color: var(--text-secondary); font-size: 13px; } .tile .value { font-size: 26px; font-weight: 600; margin-top: 2px; }
.alerts ul { margin: 0; padding: 0; list-style: none; } .alerts li { padding: 4px 0; display: flex; gap: 8px; align-items: baseline; }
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
.tip .k.out { background: var(--critical); }
details { margin-top: 6px; font-size: 12px; } summary { cursor: pointer; color: var(--text-secondary); }
table { border-collapse: collapse; width: 100%; margin-top: 4px; } th, td { text-align: left; padding: 3px 6px; border-bottom: 1px solid var(--grid); font-variant-numeric: tabular-nums; }
.note { color: var(--text-secondary); font-size: 12px; margin-top: 4px; }
.timeline .doc { padding: 10px 0; border-bottom: 1px solid var(--grid); } .timeline .doc:last-child { border-bottom: 0; }
.timeline .when { font-weight: 600; } .timeline .sec { color: var(--text-secondary); font-size: 12px; margin-top: 6px; }
.timeline ul { margin: 2px 0 0; padding-left: 18px; }
.empty { color: var(--text-secondary); padding: 20px 0; }
.foot { color: var(--text-secondary); font-size: 12px; margin-top: 28px; }
.review { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.review .summary { font-size: 15px; margin: 0 0 6px; }
.finding { border-top: 1px solid var(--grid); padding: 12px 0; } .finding:first-of-type { border-top: 0; }
.finding h4 { margin: 4px 0 2px; font-size: 15px; } .finding p { margin: 4px 0; }
.sev { display: inline-flex; gap: 4px; font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; }
.sev.discuss_soon { background: var(--serious); color: #fff; } .sev.attention { background: var(--warning); color: #0b0b0b; }
.sev.info { background: var(--band); color: var(--text-primary); }
.ver { font-size: 12px; margin-left: 6px; } .ver.verified { color: var(--good-text); } .ver.check { color: var(--text-primary); }
.ev li.cur { color: var(--text-primary); font-weight: 600; background: var(--band); border-left: 3px solid var(--series-1); border-radius: 4px; margin-left: -8px; padding: 1px 6px; list-style-position: inside; }
.ev { font-size: 12px; color: var(--text-secondary); margin: 4px 0 0; padding-left: 18px; }
.q { margin-top: 6px; } .q b { font-weight: 600; }
.medlabel { fill: var(--text-secondary); font-size: 11px; }
.meds .controls { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
.meds select { font: inherit; padding: 4px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-1); color: var(--text-primary); }
.meds .pairs { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(420px, 100%), 1fr)); gap: 12px; }
.ba { font-size: 13px; margin-top: 6px; } .ba b { font-weight: 600; }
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
.hcard ul { margin: 0; padding-left: 18px; } .hcard li { margin: 2px 0; font-size: 13px; }
.st { font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; white-space: nowrap; }
.st.attention { background: var(--warning); color: #0b0b0b; } .st.ok { background: var(--band); color: var(--good-text); } .st.nodata { background: var(--band); color: var(--text-secondary); }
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
.ltwrap { overflow-x: auto; -webkit-overflow-scrolling: touch; border-top: 1px solid var(--grid); }
/* Nothing wider than the screen (tablet with large text): blocks shrink, charts scale, other tables scroll inside themselves. */
.card, .hcard, .chart, .ba, h1, h2, h3, details { min-width: 0; max-width: 100%; }
.chart svg { max-width: 100%; height: auto; }
table:not(.lt) { display: block; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
table.lt { border-collapse: separate; border-spacing: 0; width: max-content; min-width: 100%; margin: 0; font-size: 14px; }
table.lt th, table.lt td { padding: 9px 12px; border-bottom: 1px solid var(--grid); white-space: nowrap; font-variant-numeric: tabular-nums; }
table.lt thead th { font-size: 12px; font-weight: 600; color: var(--text-secondary); text-align: right; background: var(--surface-1); }
table.lt td.v { text-align: right; }
/* The name and the norm stay in view while the dates scroll: both columns are fixed-width and sticky. */
table.lt { --nmw: 120px; --refw: 76px; }
table.lt td.v { padding-left: 7px; padding-right: 7px; }
table.lt .nm { position: sticky; left: 0; z-index: 1; background: var(--surface-1); text-align: left; white-space: normal; overflow-wrap: anywhere;
  box-sizing: border-box; width: var(--nmw); min-width: var(--nmw); max-width: var(--nmw); padding: 6px 4px 6px 6px; line-height: 1.25; }
table.lt .ref { position: sticky; left: var(--nmw); z-index: 1; background: var(--surface-1); white-space: normal;
  box-sizing: border-box; width: var(--refw); min-width: var(--refw); max-width: var(--refw); padding: 6px 4px; line-height: 1.25; box-shadow: 1px 0 0 var(--grid); }
table.lt thead .nm, table.lt thead .ref { z-index: 2; }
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
</style></head>
<body><div class="viz-root">
<h1 id="title"></h1>
<div class="sub" id="subtitle"></div>
<div class="filters">
  <label for="period" class="muted">Период</label>
  <select id="period">
    <option value="0">Всё время</option>
    <option value="12">Последний год</option>
    <option value="36">Последние 3 года</option>
    <option value="60">Последние 5 лет</option>
  </select>
  <span id="range" class="muted"></span>
  <button id="theme" type="button">Тема</button>
</div>
<div class="stale" id="unconfirmed" hidden></div>
<h2 id="anamnesis-title">Анамнез</h2>
<div class="note" style="margin:-4px 0 10px" id="anamnesis-note"></div>
<div class="history" id="anamnesis"></div>
<h2 id="diagnoses-title">Диагнозы</h2>
<div class="note" style="margin:-4px 0 10px" id="diagnoses-note"></div>
<div class="history" id="diagnoses"></div>
<h2>Состояние здоровья: что не так</h2>
<div class="note" style="margin:-4px 0 10px">Сводка цифр из подтверждённых анализов по группам связанных показателей и диагнозы из выписок. Это не диагноз: что это значит, объяснит врач (или обзор Claude ниже).</div>
<div class="health" id="health"></div>
<h2>Вне нормы в последних анализах</h2>
<div class="alerts" id="alerts"></div>
<h2 id="lab-table">Все анализы по категориям</h2>
<div class="note" style="margin:-4px 0 10px">Каждая строка — показатель, столбцы — даты по возрастанию (свежие справа; таблицу можно листать вбок). ▲▼ — вне нормы бланка; нажмите на категорию, чтобы раскрыть или свернуть.</div>
<div class="cats" id="catnav"></div>
<div id="labtable"></div>
<h2>Обзор: что видно по всем данным</h2>
<div class="review" id="review"></div>
<h2>Препараты и показатели</h2>
<div class="review meds" id="meds"></div>
<h2>Группы связанных показателей</h2>
<div id="panels"></div>
<h2>Остальные показатели</h2>
<div class="note" style="margin:-4px 0 10px">График — только у показателей, измеренных хотя бы дважды. Измеренные один раз — в таблице ниже; со вторым измерением показатель появится здесь.</div>
<div class="grid" id="charts"></div>
<h2 id="single-title">Измерены один раз</h2>
<div class="review" id="single"></div>
<h2>Заключения и исследования</h2>
<div class="timeline" id="timeline"></div>
<h2>Свежие исследования по проблемам пациента</h2>
<div class="review" id="research"></div>
<dialog class="group" id="groupDlg" aria-labelledby="groupTitle">
  <div class="top"><h3 id="groupTitle"></h3><button class="x" type="button" id="groupClose" aria-label="Закрыть">✕</button></div>
  <div class="note" id="groupAbout"></div>
  <div class="gbody"><div class="legend" id="groupLegend"></div><div class="chart" id="groupChart"></div></div>
  <div class="note" id="groupNote"></div>
</dialog>
<div class="foot">Построено по подтверждённым данным health-kite. Нормы — те, что напечатаны в бланках лабораторий. Это обзор для разговора с врачом, а не диагноз.</div>
</div>
<script id="data" type="application/json">${json}</script>
<script>
(function () {
  "use strict";
  var DATA = JSON.parse(document.getElementById("data").textContent);
  var NS = "http://www.w3.org/2000/svg";
  var SECTION = { diagnosis: "Диагнозы", conclusion: "Заключение", medication: "Препараты", recommendation: "Рекомендации",
    finding: "Данные осмотра / исследования", complaint: "Жалобы", anamnesis: "Анамнез" };
  var SECTION_ORDER = ["conclusion", "diagnosis", "medication", "recommendation", "finding", "complaint", "anamnesis"];
  var DOC_TYPE = { doctor_conclusion: "Заключение врача", imaging_report: "Исследование" };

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
  function outLabel(o) { return o === "high" ? "▲ выше нормы" : o === "low" ? "▼ ниже нормы" : ""; }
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
    var from = cutoff();
    var inRange = function (d) { return !from || d >= from; };
    IN_RANGE = inRange;
    var series = DATA.series.map(function (s) {
      return { key: s.key, analyte_id: s.analyte_id, name: s.name, unit: s.unit, points: s.points.filter(function (p) { return inRange(p.date); }) };
    }).filter(function (s) { return s.points.length > 0; });
    var computed = DATA.computed.map(function (s) {
      return { key: s.key, analyte_id: s.analyte_id, name: s.name, unit: s.unit, computed: true, points: s.points.filter(function (p) { return inRange(p.date); }) };
    }).filter(function (s) { return s.points.length > 0; });
    var inPanel = {};
    DATA.panels.forEach(function (p) { p.keys.forEach(function (k) { inPanel[k] = p.id; }); });
    var items = DATA.items.filter(function (i) { return inRange(i.date); });

    document.getElementById("title").textContent = DATA.patient_label;
    document.getElementById("subtitle").textContent =
      "Данные обезличены: без имени и даты рождения · сводка построена " + fmtDate(DATA.generated_at.slice(0, 10));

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
      unc.textContent = "Предпросмотр: " + DATA.unconfirmed_documents + " из " + DATA.documents + " документов добавлены только по автоматическим проверкам, без вашей проверки в отчёте. В них вошли лишь значения, прошедшие все проверки; остальные ждут ручной сверки.";
    }

    // the dates of the data, next to the period filter
    document.getElementById("range").textContent = dates.length ? fmtDate(dates[0]) + " — " + fmtDate(dates[dates.length - 1]) : "";

    // alerts
    var alerts = document.getElementById("alerts");
    alerts.replaceChildren();
    alerts.appendChild(el("div", { class: "note", style: "margin:0 0 6px" }, "Только анализы за последний год (с " + fmtDate(yearAgoIso) + "): последнее измерение показателя вне нормы бланка."));
    if (!latestOut.length) alerts.appendChild(el("div", { class: "muted" }, "За последний год все последние измерения в пределах норм, напечатанных в бланках."));
    else {
      var ul = el("ul");
      latestOut.forEach(function (s) {
        var p = s.points[s.points.length - 1];
        var li = el("li");
        li.appendChild(el("span", { class: "badge" }, p.out === "high" ? "▲ выше" : "▼ ниже"));
        li.appendChild(el("b", null, s.name));
        li.appendChild(el("span", null, p.text + " " + (s.unit || "")));
        li.appendChild(el("span", { class: "muted" }, "норма " + fmtRange(p.lo, p.hi) + " · " + fmtDate(p.date)));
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
    healthSection();
    panelsSection(series.concat(computed), xMin, xMax, numericCount);
    var rest = series.filter(function (s) { return !inPanel[s.key]; });
    var multi = rest.filter(function (s) { return numericCount(s) >= 2; }).sort(byOutThenName);
    var single = rest.filter(function (s) { return numericCount(s) < 2; }).sort(byOutThenName);
    multi.forEach(function (s) { charts.appendChild(card(s, xMin, xMax)); });
    if (!multi.length) charts.appendChild(el("div", { class: "empty" }, series.length ? "Пока нет показателей, измеренных дважды." : "Нет анализов за выбранный период."));
    singleTable(single);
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
    if (!r) { root.appendChild(el("div", { class: "muted" }, "Подборка ещё не составлена. Запустите: npm run db -- research")); return; }
    if (r.stale) root.appendChild(el("div", { class: "stale" }, "После подборки в базу добавились данные — список проблем мог измениться. Обновить: npm run db -- research"));
    if (!r.studies.length) root.appendChild(el("div", { class: "muted" }, "Подходящих свежих исследований не нашлось."));
    r.studies.forEach(function (s) {
      var d = el("div", { class: "study" });
      d.appendChild(el("span", { class: "topic" }, s.problem));
      d.appendChild(el("div", { class: "t" }, s.title));
      d.appendChild(el("div", { class: "src" }, s.journal + " · " + s.year + " · " + s.type));
      d.appendChild(el("p", null, s.summary));
      s.checks.forEach(function (c) { d.appendChild(el("div", { class: "note" }, "⚠ " + c.message)); });
      // only PubMed links are shown, built from the article id
      if (/^[0-9]+$/.test(s.pmid) && s.url === "https://pubmed.ncbi.nlm.nih.gov/" + s.pmid + "/") d.appendChild(el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.url));
      root.appendChild(d);
    });
    r.notes.forEach(function (n) { root.appendChild(el("div", { class: "note" }, n)); });
    root.appendChild(el("div", { class: "note", style: "margin-top:8px" },
      "Подобрано " + fmtDate(r.created_at.slice(0, 10)) + " в PubMed (Национальная медицинская библиотека США): систематические обзоры, метаанализы, рандомизированные исследования и клинические рекомендации за последние 3 года. Пересказ — " + r.model + " по аннотации. В PubMed отправлялись только медицинские термины: " +
      r.problems.map(function (p) { return p.query; }).join("; ") + ". Исследования описывают группы людей, а не вас лично — обсуждайте с врачом."));
  }

  function seriesByKey(k) { for (var i = 0; i < DATA.series.length; i++) if (DATA.series[i].key === k) return DATA.series[i]; return null; }
  function linkFor(courseId, seriesKey) {
    for (var i = 0; i < DATA.links.length; i++) if (DATA.links[i].course === courseId && DATA.links[i].series === seriesKey) return DATA.links[i];
    return null;
  }
  function outMark(o) { return o === "high" ? " ▲" : o === "low" ? " ▼" : ""; }

  function pairCard(course, s, xMin, xMax) {
    var c = el("div", { class: "card" });
    c.appendChild(el("h3", null, course.name + " → " + s.name + (s.unit ? ", " + s.unit : "")));
    c.appendChild(el("div", { class: "muted", style: "font-size:13px" }, "Приём " + coursePeriod(course) + (course.replaced_by ? " · дальше " + course.replaced_by.name : "")));
    var num = s.points.filter(function (p) { return p.value !== null; });
    var box = el("div", { class: "chart" });
    c.appendChild(box);
    var lo = Math.min(xMin, Date.parse(course.events[0].date + "T00:00:00Z")), hi = xMax;
    // The drug and the others of its group on the same chart: where one ends, the next begins.
    var lanes = course.group
      ? DATA.courses.filter(function (o) { return o.group === course.group && (o === course || (s.analyte_id && o.targets.indexOf(s.analyte_id) >= 0)); })
      : [course];
    requestAnimationFrame(function () { drawChart(box, s, num, lo, hi, lanes); });
    var l = linkFor(course.id, s.key);
    var ba = el("div", { class: "ba" });
    if (l && l.before) {
      ba.appendChild(el("b", null, "До назначения: "));
      ba.appendChild(document.createTextNode(l.before.text + " " + (s.unit || "") + outMark(l.before.out) + " (" + fmtDate(l.before.date) + ")"));
    } else {
      ba.appendChild(el("b", null, "До назначения: "));
      ba.appendChild(document.createTextNode("анализов нет"));
    }
    var seq = function (list) { return list.map(function (p) { return p.text + outMark(p.out) + " (" + fmtDate(p.date) + ")"; }).join(" → "); };
    ba.appendChild(el("br"));
    ba.appendChild(el("b", null, "Во время приёма: "));
    ba.appendChild(document.createTextNode(l && l.during.length ? seq(l.during) : "анализов нет"));
    if (course.end) {
      ba.appendChild(el("br"));
      ba.appendChild(el("b", null, "После замены" + (course.replaced_by ? " на " + course.replaced_by.name : "") + ": "));
      ba.appendChild(document.createTextNode(l && l.after_end.length ? seq(l.after_end) : "анализов ещё нет"));
    }
    c.appendChild(ba);
    if (l && !l.expected) c.appendChild(el("div", { class: "caution" }, "Этот показатель обычно не связывают с этим препаратом — пара выбрана вручную."));
    return c;
  }

  function medsSection(xMin, xMax) {
    var root = document.getElementById("meds");
    root.replaceChildren();
    if (!DATA.courses.length) {
      root.appendChild(el("div", { class: "muted" }, "В подтверждённых выписках нет назначенных препаратов."));
      return;
    }
    root.appendChild(el("div", { class: "caution", style: "margin:0 0 10px" },
      "Полоса — время приёма по выпискам: от первого назначения до замены другим препаратом той же группы (серая черта) или до конца данных. Когда приём реально начался и закончился, выписки точно не говорят. Совпадение по времени — не доказательство, что изменение вызвано препаратом. Обсуждайте с врачом."));

    // newest first: the drug with the most recent prescription is on top (then the later start) (DATA.courses itself stays oldest-first for the end/replacement logic)
    var lastOf = function (c) { return c.events[c.events.length - 1].date; };
    var newestFirst = DATA.courses.slice().reverse().sort(function (a, b) { return lastOf(b).localeCompare(lastOf(a)) || b.events[0].date.localeCompare(a.events[0].date); });
    // every drug with each analyte it is meant to affect, newest first
    var auto = el("div", { class: "pairs" });
    var nAuto = 0;
    newestFirst.forEach(function (c) {
      DATA.series.filter(function (s) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0 && s.points.some(function (p) { return p.value !== null; }); })
        .forEach(function (s) { auto.appendChild(pairCard(c, s, xMin, xMax)); nAuto++; });
    });
    if (nAuto) {
      root.appendChild(el("h3", { style: "margin:4px 0 8px" }, "Препарат и его анализы"));
      root.appendChild(auto);
    }

    // free choice of any drug × any analyte
    root.appendChild(el("h3", { style: "margin:18px 0 8px" }, "Другая пара"));
    var controls = el("div", { class: "controls" });
    var selC = el("select", { "aria-label": "Препарат" });
    DATA.courses.forEach(function (c) { selC.appendChild(el("option", { value: c.id }, c.name)); });
    var selS = el("select", { "aria-label": "Показатель" });
    function fillSeries() {
      selS.replaceChildren();
      selS.appendChild(el("option", { value: "" }, "— выберите показатель —"));
      var c = DATA.courses.filter(function (x) { return x.id === selC.value; })[0];
      var expected = DATA.series.filter(function (s) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0; });
      var others = DATA.series.filter(function (s) { return expected.indexOf(s) < 0; });
      if (expected.length) {
        var g1 = el("optgroup", { label: "обычно связан с препаратом" });
        expected.forEach(function (s) { g1.appendChild(el("option", { value: s.key }, s.name + (s.unit ? ", " + s.unit : ""))); });
        selS.appendChild(g1);
      }
      var g2 = el("optgroup", { label: "другие показатели" });
      others.forEach(function (s) { g2.appendChild(el("option", { value: s.key }, s.name + (s.unit ? ", " + s.unit : ""))); });
      selS.appendChild(g2);
    }
    controls.appendChild(el("span", { class: "muted" }, "Сравнить"));
    controls.appendChild(selC);
    controls.appendChild(el("span", { class: "muted" }, "с показателем"));
    controls.appendChild(selS);
    root.appendChild(controls);
    var chosen = el("div", { class: "pairs" });
    root.appendChild(chosen);
    function showChosen() {
      chosen.replaceChildren();
      var c = DATA.courses.filter(function (x) { return x.id === selC.value; })[0];
      var s = seriesByKey(selS.value);
      if (c && s && selS.value) chosen.appendChild(pairCard(c, s, xMin, xMax));
    }
    selC.addEventListener("change", function () { fillSeries(); showChosen(); });
    selS.addEventListener("change", showChosen);
    // Open on a drug that has a related analyte in the data (e.g. levothyroxine → TSH), if there is one.
    var related = DATA.courses.filter(function (c) {
      return DATA.series.some(function (s) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0; });
    })[0];
    if (related) selC.value = related.id;
    fillSeries();
    showChosen();

    // every drug with its prescriptions as written
    var list = el("div", { style: "margin-top:14px" });
    newestFirst.forEach(function (c) {
      var d = el("div", { class: "course" });
      var h = el("div");
      h.appendChild(el("span", { class: "swatch" }));
      h.appendChild(el("b", null, c.name));
      h.appendChild(el("span", null, " · " + coursePeriod(c) + (c.replaced_by ? " → " + c.replaced_by.name : "")));
      var targets = DATA.series.filter(function (s) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0; }).map(function (s) { return s.name; });
      h.appendChild(el("span", { class: "muted" }, targets.length ? " · связанные показатели: " + targets.join(", ") : " · связанных показателей в базе нет"));
      d.appendChild(h);
      var ul = el("ul", { class: "ev" });
      // the top (newest) line is highlighted for a drug prescribed in the current year
      var thisYear = DATA.generated_at.slice(0, 4);
      c.events.slice().reverse().forEach(function (e, idx) {
        var li = el("li", idx === 0 && e.date.slice(0, 4) === thisYear ? { class: "cur" } : null, fmtDate(e.date) + (e.who ? " · " + e.who : "") + " · «" + e.quote + "» · документ №" + e.doc);
        ul.appendChild(li);
      });
      d.appendChild(ul);
      list.appendChild(d);
    });
    root.appendChild(list);
  }

  // ---------- Claude's review (covers all data, not affected by the period filter) ----------
  var SEV = { discuss_soon: "● обсудить с врачом в ближайшее время", attention: "▲ обратить внимание", info: "○ к сведению" };
  function reviewSection() {
    var root = document.getElementById("review");
    root.replaceChildren();
    var r = DATA.review;
    if (!r) {
      root.appendChild(el("div", { class: "muted" }, "Обзор ещё не составлен. Запустите: npm run db -- review"));
      return;
    }
    if (r.stale) root.appendChild(el("div", { class: "stale" }, "После этого обзора в базу добавились или изменились данные — обзор мог устареть. Обновить: npm run db -- review"));
    root.appendChild(el("p", { class: "summary" }, r.summary));
    r.summary_checks.forEach(function (c) { root.appendChild(el("div", { class: "note" }, "⚠ " + c.message)); });
    var shown = r.findings.filter(function (f) { return f.status !== "rejected"; });
    shown.forEach(function (f) { root.appendChild(finding(f)); });
    if (r.data_gaps.length) {
      root.appendChild(el("div", { class: "sec", style: "margin-top:10px" }, "Чего не хватает для выводов"));
      var ul = el("ul");
      r.data_gaps.forEach(function (g) { ul.appendChild(el("li", null, g)); });
      root.appendChild(ul);
    }
    var rejected = r.findings.filter(function (f) { return f.status === "rejected"; });
    if (rejected.length) {
      var d = el("details");
      d.appendChild(el("summary", null, "Отброшенные выводы без подтверждения в данных (" + rejected.length + ")"));
      rejected.forEach(function (f) { d.appendChild(finding(f)); });
      root.appendChild(d);
    }
    root.appendChild(el("div", { class: "note" }, "Составлено " + fmtDate(r.created_at.slice(0, 10)) + " (" + r.model + ") по подтверждённым данным. Модель видела год рождения, но не имя. Это наблюдения и вопросы для врача, а не диагноз и не назначение лечения."));
  }
  function finding(f) {
    var d = el("div", { class: "finding" });
    var top = el("div");
    top.appendChild(el("span", { class: "sev " + f.severity }, SEV[f.severity] || f.severity));
    top.appendChild(el("span", { class: "ver " + f.status }, f.status === "verified" ? "✓ ссылки и числа проверены" : f.status === "check" ? "⚠ проверьте: есть замечания" : "✕ не подтверждено"));
    d.appendChild(top);
    d.appendChild(el("h4", null, f.title));
    d.appendChild(el("p", null, f.explanation));
    f.checks.filter(function (c) { return c.level !== "ok"; }).forEach(function (c) { d.appendChild(el("div", { class: "note" }, "⚠ " + c.message)); });
    if (f.evidence.length) {
      var ul = el("ul", { class: "ev" });
      f.evidence.forEach(function (e) { ul.appendChild(el("li", null, fmtDate(e.date) + " · " + e.label + " · документ №" + e.doc)); });
      d.appendChild(ul);
    }
    if (f.question_for_doctor) {
      var q = el("div", { class: "q" });
      q.appendChild(el("b", null, "Вопрос врачу: "));
      q.appendChild(document.createTextNode(f.question_for_doctor));
      d.appendChild(q);
    }
    return d;
  }

  // ---------- one analyte = one small chart (single series: no legend; the title names it) ----------
  function card(s, xMin, xMax) {
    var c = el("div", { class: "card" });
    var h3 = el("h3", null, s.name + (s.unit ? ", " + s.unit : ""));
    if (s.computed) h3.appendChild(el("span", { class: "calc" }, "посчитано программой"));
    c.appendChild(h3);
    var last = s.points[s.points.length - 1];
    c.appendChild(el("div", { class: "meta" }, "измерений: " + s.points.length + " · последнее " + fmtDate(last.date)));
    var num = s.points.filter(function (p) { return p.value !== null; });
    if (num.length) {
      var box = el("div", { class: "chart" });
      c.appendChild(box);
      var lanes = DATA.courses.filter(function (c) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0; });
      requestAnimationFrame(function () { drawChart(box, s, num, xMin, xMax, lanes); });
    } else {
      c.appendChild(el("div", { class: "note" }, "Нечисловые результаты — только в таблице."));
    }
    var refs = {};
    s.points.forEach(function (p) { refs[fmtRange(p.lo, p.hi)] = 1; });
    if (Object.keys(refs).length > 1) c.appendChild(el("div", { class: "note" }, "Нормы в разных бланках различаются; закрашена норма последнего анализа."));
    c.appendChild(table(s));
    return c;
  }

  // ---------- "what is wrong": one card per group, then doctors' diagnoses ----------
  /**
   * From a health group to its analyses in the table «Все анализы по категориям»: opens the categories
   * that hold the group's rows, marks those rows for a moment and scrolls to the first one.
   */
  function goToTable(p) {
    var rows = [];
    document.querySelectorAll("#labtable tr[data-key]").forEach(function (r) { if (p.keys.indexOf(r.getAttribute("data-key")) >= 0) rows.push(r); });
    if (!rows.length) { var t = document.getElementById("labtable"); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    rows.forEach(function (r) {
      var d = r.closest("details"); if (d) d.open = true;
      r.classList.add("hl");
    });
    setTimeout(function () { rows.forEach(function (r) { r.classList.remove("hl"); }); }, 3500);
    rows[0].scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ---------- anamnesis and diagnoses from doctors' conclusions, by doctor; Russian / original (Czech) ----------
  var HLANG = "ru";
  var IN_RANGE = function () { return true; };
  var HTXT = {
    ru: { anamnesis: "Анамнез", diagnoses: "Диагнозы", noDoctor: "Врач не указан в документе",
      noteA: "Из заключений врачей, по врачам; повторы показаны один раз с датой последнего документа. Это пересказ записей, не оценка.",
      noteD: "Только то, что записал врач в заключении. Повторы убраны: каждый диагноз показан один раз, по первой записи — с врачом и датой, когда он был записан впервые. Коды МКБ-10 — как напечатаны.",
      none: "В подтверждённых заключениях нет записей." },
    cs: { anamnesis: "Anamnéza", diagnoses: "Diagnózy", noDoctor: "Lékař v dokumentu neuveden",
      noteA: "Z lékařských zpráv, podle lékařů; opakované záznamy jsou uvedeny jednou s datem posledního dokumentu. Text je opis originálu.",
      noteD: "Pouze to, co lékař zapsal ve zprávě. Opakování jsou odstraněna: každá diagnóza je uvedena jednou, podle prvního zápisu — s lékařem a datem, kdy byla poprvé zapsána. Kódy MKN-10 jsou uvedeny tak, jak jsou v dokumentu.",
      none: "V potvrzených zprávách nejsou žádné záznamy." }
  };
  function langSwitch(title, hasCs) {
    title.querySelectorAll(".langsw").forEach(function (x) { x.remove(); });
    if (!hasCs) return;
    var sw = el("span", { class: "langsw" });
    [["ru", "Русский"], ["cs", "Čeština"]].forEach(function (l) {
      var b = el("button", { type: "button", class: HLANG === l[0] ? "on" : "" }, l[1]);
      b.addEventListener("click", function () { HLANG = l[0]; historySection(); });
      sw.appendChild(b);
    });
    title.appendChild(sw);
  }
  function historyBlock(id, groups, label, note) {
    var root = document.getElementById(id);
    root.replaceChildren();
    var T = HTXT[HLANG];
    groups = groups.map(function (g) {
      return { doctor: g.doctor, role: g.role, last: g.last, entries: g.entries.filter(function (e) { return IN_RANGE(e.date); }) };
    }).filter(function (g) { return g.entries.length; });
    var hasCs = groups.some(function (g) { return g.entries.some(function (e) { return e.ru; }); });
    var title = document.getElementById(id + "-title");
    title.firstChild.textContent = T[label];
    langSwitch(title, hasCs);
    document.getElementById(id + "-note").textContent = T[note];
    if (!groups.length) { root.appendChild(el("div", { class: "muted" }, T.none)); return; }
    groups.forEach(function (g) {
      var c = el("div", { class: "hcard" });
      c.appendChild(el("h3", null, g.doctor || T.noDoctor));
      if (g.role) c.appendChild(el("div", { class: "role" }, g.role));
      var ul = el("ul");
      g.entries.forEach(function (e) {
        var li = el("li");
        li.appendChild(el("span", { class: "d" }, fmtDate(e.date)));
        li.appendChild(document.createTextNode(HLANG === "ru" && e.ru ? e.ru : e.text));
        if (e.icd10) li.appendChild(document.createTextNode(" [" + e.icd10 + "]"));
        ul.appendChild(li);
      });
      c.appendChild(ul);
      root.appendChild(c);
    });
  }
  function historySection() {
    historyBlock("anamnesis", DATA.history.anamnesis, "anamnesis", "noteA");
    historyBlock("diagnoses", DATA.history.diagnoses, "diagnoses", "noteD");
  }

  function healthSection() {
    var root = document.getElementById("health");
    root.replaceChildren();
    var ST = { attention: "есть отклонения", ok: "в норме", nodata: "нет данных" };
    DATA.panels.filter(function (p) { return p.status !== "nodata"; })
      .sort(function (a, b) { return (a.status === "attention" ? 0 : 1) - (b.status === "attention" ? 0 : 1); })
      .forEach(function (p) {
        var c = el("div", { class: "hcard open", tabindex: "0", role: "button", "aria-label": p.title + ": показать анализы группы в таблице" });
        var h = el("h3");
        h.appendChild(el("span", null, p.title));
        h.appendChild(el("span", { class: "st " + p.status }, ST[p.status]));
        c.appendChild(h);
        var ul = el("ul");
        p.findings.forEach(function (f) {
          var li = el("li", null, f.text);
          if (f.level === "out") li.style.fontWeight = "600";
          ul.appendChild(li);
        });
        c.appendChild(ul);
        var more = el("div", { class: "more" });
        more.appendChild(el("span", null, "Анализы группы в таблице ↓"));
        c.appendChild(more);
        c.addEventListener("click", function () { goToTable(p); });
        c.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goToTable(p); } });
        root.appendChild(c);
      });
  }

  // ---------- groups of related analytes: charts side by side, single values in a table ----------
  function panelsSection(all, xMin, xMax, numericCount) {
    var root = document.getElementById("panels");
    root.replaceChildren();
    DATA.panels.forEach(function (p) {
      var members = p.keys.map(function (k) { return all.filter(function (s) { return s.key === k; })[0]; }).filter(Boolean);
      if (!members.length) return;
      var box = el("div", { class: "panel", id: "panel-" + p.id });
      var ph = el("h3", null, p.title);
      var gb = el("button", { class: "gbtn", type: "button" }, "Общий график");
      gb.addEventListener("click", function () { openGroup(p); });
      ph.appendChild(gb);
      box.appendChild(ph);
      box.appendChild(el("div", { class: "about" }, p.about));
      var withTrend = members.filter(function (s) { return numericCount(s) >= 2; });
      var once = members.filter(function (s) { return numericCount(s) < 2; });
      if (withTrend.length) {
        var g = el("div", { class: "grid" });
        withTrend.forEach(function (s) { g.appendChild(card(s, xMin, xMax)); });
        box.appendChild(g);
      }
      if (once.length) box.appendChild(valuesTable(once));
      root.appendChild(box);
    });
  }

  // Analytes measured once (or only non-numeric results): one compact table, out-of-range first.
  function singleTable(list) {
    var root = document.getElementById("single");
    var title = document.getElementById("single-title");
    root.replaceChildren();
    title.hidden = root.hidden = list.length === 0;
    if (!list.length) return;
    root.appendChild(valuesTable(list));
  }

  function valuesTable(list) {
    var tb = el("table");
    var hr = el("tr");
    ["Показатель", "Значение", "Норма", "", "Дата", "Документ"].forEach(function (h) { hr.appendChild(el("th", null, h)); });
    tb.appendChild(hr);
    list.forEach(function (s) {
      var p = s.points[s.points.length - 1];
      var r = el("tr");
      r.appendChild(el("td", null, s.name));
      r.appendChild(el("td", null, p.text + (s.unit ? " " + s.unit : "")));
      r.appendChild(el("td", null, p.ref || fmtRange(p.lo, p.hi)));
      var flag = el("td");
      if (p.out) flag.appendChild(el("span", { class: "badge" }, p.out === "high" ? "▲ выше" : "▼ ниже"));
      r.appendChild(flag);
      r.appendChild(el("td", null, fmtDate(p.date)));
      r.appendChild(el("td", null, "№" + p.doc + (p.lab ? " · " + p.lab : "")));
      tb.appendChild(r);
    });
    return tb;
  }

  function table(s) {
    var d = el("details");
    d.appendChild(el("summary", null, "Таблица значений"));
    var tb = el("table");
    var hr = el("tr");
    ["Дата", "Значение", "Норма", "", "Документ"].forEach(function (h) { hr.appendChild(el("th", null, h)); });
    tb.appendChild(hr);
    s.points.slice().reverse().forEach(function (p) {
      var r = el("tr");
      [fmtDate(p.date), p.text + " " + (s.unit || ""), p.ref || fmtRange(p.lo, p.hi), outLabel(p.out), "№" + p.doc + (p.lab ? " · " + p.lab : "")]
        .forEach(function (v) { r.appendChild(el("td", null, v)); });
      tb.appendChild(r);
    });
    d.appendChild(tb);
    return d;
  }

  // "Левотироксин: 25 мкг с 20.12.2025 → 50 мкг с 20.06.2026" — every prescription with its own date
  function shortDose(d) { var m = d && /\\d+(?:[.,]\\d+)?\\s*[^\\s\\d]+/.exec(d); return m ? m[0] : (d || ""); }
  function laneText(c) {
    return c.name + ": " + c.events.map(function (e) {
      var d = shortDose(e.dose);
      return (d ? d + " " : "") + "с " + fmtDate(e.date);
    }).join(" → ") + (c.end ? " · по " + fmtDate(c.end) + (c.replaced_by ? " (заменён на " + c.replaced_by.name + ")" : "") : "");
  }
  /** "с 17.02.2023 по 03.02.2025" or "с 17.02.2023 — по сей день по выпискам". */
  function coursePeriod(c) {
    return "с " + fmtDate(c.events[0].date) + (c.end ? " по " + fmtDate(c.end) : " — продолжается по последней выписке");
  }

  function drawChart(box, s, pts, xMin, xMax, lanes) {
    lanes = lanes || [];
    var LANE = 20;
    var W = Math.max(box.clientWidth, 220), H = 170 + lanes.length * LANE;
    var m = { l: 44, r: 64, t: 16 + lanes.length * LANE, b: 26 };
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

    var root = svg("svg", { viewBox: "0 0 " + W + " " + H, height: H, tabindex: "0", role: "img",
      "aria-label": s.name + ": " + pts.length + " измерений, последнее " + last.text + " " + (s.unit || "") + " (" + fmtDate(last.date) + ")" });

    // reference band (latest printed range), recessive
    if (lo !== null || hi !== null) {
      var y0 = Y(hi !== null ? Math.min(hi, yMax) : yMax), y1 = Y(lo !== null ? Math.max(lo, yMin) : yMin);
      root.appendChild(svg("rect", { x: m.l, y: y0, width: W - m.l - m.r, height: Math.max(0, y1 - y0), fill: "var(--norm-fill)" }));
      // dashed lines on the printed limits (only real limits, not the edge of the chart)
      [[hi, y0, hi !== null && hi <= yMax], [lo, y1, lo !== null && lo >= yMin]].forEach(function (b) {
        if (b[2]) root.appendChild(svg("line", { x1: m.l, x2: W - m.r, y1: b[1], y2: b[1], stroke: "var(--norm-line)", "stroke-width": 1.5, "stroke-dasharray": "5 3" }));
      });
      if (y1 - y0 >= 16) root.appendChild(svg("text", { x: m.l + 4, y: y0 + 12, class: "bandlabel" }, "норма"));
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
      g.appendChild(svg("text", { x: px, y: H - m.b + 15, "text-anchor": "middle" }, x[1]));
    });
    root.appendChild(g);

    // medication lanes above the plot: a bar from the first prescription onward, a tick at every
    // prescription (dose changes), a hairline through the plot at each, and a visible text label
    lanes.forEach(function (c, li) {
      var yLane = 6 + li * LANE;
      var left = m.l, right = W - m.r;
      var xs = c.events.map(function (e) { return Math.min(Math.max(X(e.date), left), right); });
      var xEnd = c.end ? Math.min(Math.max(X(c.end), left), right) : right;
      var lane = svg("g", {});
      lane.appendChild(svg("rect", { x: xs[0], y: yLane + 9, width: Math.max(2, xEnd - xs[0]), height: 6, rx: 3, fill: "var(--med)", opacity: 0.35 }));
      if (c.end) {
        var cap = svg("rect", { x: xEnd - 1.5, y: yLane + 4, width: 3, height: 16, rx: 1, fill: "var(--text-secondary)" });
        cap.appendChild(svg("title", {}, fmtDate(c.end) + ": " + c.name + " — конец приёма" + (c.replaced_by ? ", дальше " + c.replaced_by.name : "")));
        lane.appendChild(cap);
        lane.appendChild(svg("line", { x1: xEnd, x2: xEnd, y1: m.t, y2: H - m.b, stroke: "var(--text-secondary)", "stroke-width": 1, "stroke-dasharray": "3 3", opacity: 0.6 }));
      }
      c.events.forEach(function (e, i) {
        var tk = svg("rect", { x: xs[i] - 1.5, y: yLane + 6, width: 3, height: 12, rx: 1.5, fill: "var(--med)" });
        tk.appendChild(svg("title", {}, fmtDate(e.date) + ": " + c.name + (e.dose ? " " + e.dose : "") + " — «" + e.quote + "», документ №" + e.doc));
        lane.appendChild(tk);
        lane.appendChild(svg("line", { x1: xs[i], x2: xs[i], y1: m.t, y2: H - m.b, stroke: "var(--med)", "stroke-width": 1, opacity: 0.5 }));
      });
      var label = svg("text", { x: xs[0], y: yLane + 4, class: "medlabel" }, laneText(c, false));
      lane.appendChild(label);
      root.appendChild(lane);
      // keep the label inside the chart: shift left if it overflows on the right
      requestAnimationFrame(function () {
        var w = label.getComputedTextLength ? label.getComputedTextLength() : 0;
        if (xs[0] + w > W - 4) label.setAttribute("x", Math.max(4, W - 4 - w));
      });
    });

    // the line (2px) and the points (r 4.5 + 2px surface ring); out-of-range points in the status color
    if (pts.length > 1) {
      root.appendChild(svg("path", { d: pts.map(function (p, i) { return (i ? "L" : "M") + X(p.date) + "," + Y(p.value); }).join(""),
        fill: "none", stroke: "var(--series-1)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    }
    pts.forEach(function (p) {
      root.appendChild(svg("circle", { cx: X(p.date), cy: Y(p.value), r: 4.5, fill: p.out ? "var(--critical)" : "var(--series-1)",
        stroke: "var(--surface-1)", "stroke-width": 2 }));
      if (p.out) root.appendChild(svg("text", { x: X(p.date), y: Y(p.value) + (p.out === "high" ? -9 : 17), "text-anchor": "middle", class: "tick" }, p.out === "high" ? "▲" : "▼"));
    });
    // end label: the latest value only
    root.appendChild(svg("text", { x: X(last.date) + 9, y: Y(last.value) + 4, class: "endlabel" }, last.text));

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
      var l1 = el("div"); l1.appendChild(el("span", { class: "k" + (p.out ? " out" : "") })); l1.appendChild(el("span", { class: "v" }, p.text + " " + (s.unit || "")));
      tip.appendChild(l1);
      tip.appendChild(el("div", { class: "muted" }, fmtDate(p.date) + " · норма " + fmtRange(p.lo, p.hi)));
      if (p.out) tip.appendChild(el("div", null, outLabel(p.out)));
      tip.appendChild(el("div", { class: "muted" }, "документ №" + p.doc + (p.lab ? " · " + p.lab : "")));
      if (p.printed) tip.appendChild(el("div", { class: "muted" }, "* " + p.printed));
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
    document.getElementById("groupTitle").textContent = panel.title + " — общий график";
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
      var all = el("button", { type: "button", class: "gbtn" }, "Показать все");
      all.addEventListener("click", function () { state.forEach(function (x) { turn(x, true); }); fillLegend(); draw(); });
      var none = el("button", { type: "button", class: "gbtn" }, "Скрыть все");
      none.addEventListener("click", function () { state.forEach(function (x) { turn(x, false); }); fillLegend(); draw(); });
      var out = el("button", { type: "button", class: "gbtn" }, "Только вне нормы");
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
        item.title = x.on ? "Скрыть с графика" : "Показать на графике";
        item.addEventListener("click", function () { turn(x, !x.on); fillLegend(); draw(); });
        item.addEventListener("mouseenter", function () { if (api && x.on) api.highlight(x.s.key); });
        item.addEventListener("mouseleave", function () { if (api) api.highlight(null); });
        legend.appendChild(item);
      });
    }
    var notes = ["Шкала общая для всех: серая полоса — норма бланка (низ — нижняя граница, верх — верхняя). У каждого значения своя норма из его бланка, поэтому разные единицы можно сравнивать. Наведите на линию — всплывёт, что это за анализ, и настоящие числа за эту дату. Клик по показателю в списке слева — показать или скрыть; ▲▼ — бывал вне нормы."];
    if (noNorm.length) notes.push("Без нормы в бланке, поэтому не на общем графике: " + noNorm.map(function (s) { return s.name; }).join(", ") + " — смотрите их отдельные графики в группе.");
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
    if (!list.length) { box.appendChild(el("div", { class: "empty" }, "Выберите показатели в списке слева или нажмите «Показать все».")); return null; }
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

    var root = svg("svg", { viewBox: "0 0 " + W + " " + H, height: H, tabindex: "0", role: "img", "aria-label": "Общий график: " + list.map(function (x) { return x.s.name; }).join(", ") });
    root.appendChild(svg("rect", { x: m.l, y: Y(1), width: W - m.l - m.r, height: Y(0) - Y(1), fill: "var(--norm-fill)" }));
    var g = svg("g", { class: "axis" });
    [[1, "верхняя граница"], [0, "нижняя граница"]].forEach(function (r) {
      g.appendChild(svg("line", { x1: m.l, x2: W - m.r, y1: Y(r[0]), y2: Y(r[0]), stroke: "var(--norm-line)", "stroke-width": 1.5, "stroke-dasharray": "5 3" }));
      g.appendChild(svg("text", { x: m.l - 8, y: Y(r[0]) + 4, "text-anchor": "end" }, r[1]));
    });
    g.appendChild(svg("text", { x: m.l - 8, y: Y(0.5) + 4, "text-anchor": "end" }, "норма"));
    if (Y(yMax) < Y(1) - 24) g.appendChild(svg("text", { x: m.l - 8, y: (Y(yMax) + Y(1)) / 2 + 4, "text-anchor": "end" }, "выше нормы ▲"));
    if (Y(yMin) > Y(0) + 24) g.appendChild(svg("text", { x: m.l - 8, y: (Y(yMin) + Y(0)) / 2 + 4, "text-anchor": "end" }, "ниже нормы ▼"));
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
        cap.appendChild(svg("title", {}, fmtDate(c.end) + ": " + c.name + " — конец приёма" + (c.replaced_by ? ", дальше " + c.replaced_by.name : "")));
        root.appendChild(cap);
        root.appendChild(svg("line", { x1: xEnd, x2: xEnd, y1: m.t, y2: H - m.b, stroke: "var(--text-secondary)", "stroke-width": 1, "stroke-dasharray": "3 3", opacity: 0.6 }));
      }
      c.events.forEach(function (e, i) {
        var tk = svg("rect", { x: xs[i] - 1.5, y: yLane + 6, width: 3, height: 12, rx: 1.5, fill: "var(--med)" });
        tk.appendChild(svg("title", {}, fmtDate(e.date) + ": " + c.name + (e.dose ? " " + e.dose : "") + " — «" + e.quote + "»"));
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
        if (q.y > yMax || q.y < yMin) grp.appendChild(svg("text", { x: cx, y: cy + (q.y > yMax ? -8 : 16), "text-anchor": "middle", class: "tick" }, (q.y > yMax ? "↑ " : "↓ ") + q.p.text));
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
          r.appendChild(el("b", null, q.p.text + (l.x.s.unit ? " " + l.x.s.unit : "")));
          r.appendChild(el("span", { class: "muted" }, " норма " + fmtRange(q.p.lo, q.p.hi) + (q.p.out ? " · " + outLabel(q.p.out) : "") + (q.p.printed ? " · * " + q.p.printed : "")));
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
  function labTableSection(series) {
    var nav = document.getElementById("catnav");
    var root = document.getElementById("labtable");
    nav.replaceChildren();
    root.replaceChildren();
    var byKey = {};
    series.forEach(function (s) { byKey[s.key] = s; });
    var shortDate = function (iso) { var p = iso.split("-"); return p[2] + "." + p[1] + "." + p[0].slice(2); };
    var any = false;
    DATA.categories.forEach(function (c) {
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
      chip.appendChild(el("span", { class: "n", title: "всего анализов" }, String(rows.length)));
      if (highNow) chip.appendChild(el("span", { class: "hi", title: "выше нормы" }, "▲ " + highNow));
      if (lowNow) chip.appendChild(el("span", { class: "lo", title: "ниже нормы" }, "▼ " + lowNow));
      chip.addEventListener("click", function () { var d = document.getElementById("cat-" + c.id); if (d) d.open = true; });
      nav.appendChild(chip);

      var box = el("details", { class: "cat", id: "cat-" + c.id });
      box.open = outNow > 0;
      var sum = el("summary");
      sum.appendChild(el("span", null, c.title));
      sum.appendChild(el("span", { class: "meta" }, "показателей: " + rows.length + " · дат: " + dates.length + (outNow ? " · вне нормы в последнем анализе: " + outNow : "")));
      box.appendChild(sum);
      var wrap = el("div", { class: "ltwrap" });
      var tb = el("table", { class: "lt" });
      var thead = el("thead"), hr = el("tr");
      hr.appendChild(el("th", { class: "nm", scope: "col" }, "Показатель"));
      hr.appendChild(el("th", { class: "ref", scope: "col", style: "text-align:left" }, "Норма"));
      dates.forEach(function (d) { hr.appendChild(el("th", { scope: "col", title: fmtDate(d) }, shortDate(d))); });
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
          var td = el("td", { class: "v" + (p.out ? " out" : ""), title: fmtDate(d) + " · норма " + (p.ref || fmtRange(p.lo, p.hi)) + " · документ №" + p.doc + (p.printed ? " · " + p.printed : "") });
          td.appendChild(el("span", null, p.text));
          if (p.printed) td.appendChild(el("sup", { class: "muted", "aria-label": p.printed }, "*"));
          if (p.out) td.appendChild(el("span", { class: "f " + (p.out === "high" ? "hi" : "lo"), "aria-label": p.out === "high" ? "выше нормы" : "ниже нормы" }, p.out === "high" ? "▲" : "▼"));
          r.appendChild(td);
        });
        body.appendChild(r);
      });
      tb.appendChild(body);
      wrap.appendChild(tb);
      box.appendChild(wrap);
      root.appendChild(box);
      // the newest dates are on the right: show them first
      var toEnd = function () { wrap.scrollLeft = wrap.scrollWidth; };
      box.addEventListener("toggle", toEnd);
      requestAnimationFrame(toEnd);
    });
    if (!any) root.appendChild(el("div", { class: "empty" }, "Нет анализов за выбранный период."));
  }

  // ---------- conclusions timeline (newest first) ----------
  function timeline(items) {
    var root = document.getElementById("timeline");
    root.replaceChildren();
    if (!items.length) { root.appendChild(el("div", { class: "muted" }, "Нет заключений за выбранный период.")); return; }
    var byDoc = {};
    var order = [];
    items.forEach(function (i) { if (!byDoc[i.doc]) { byDoc[i.doc] = []; order.push(i.doc); } byDoc[i.doc].push(i); });
    order.sort(function (a, b) { return byDoc[b][0].date.localeCompare(byDoc[a][0].date) || b - a; });
    order.forEach(function (docId) {
      var list = byDoc[docId], first = list[0];
      var d = el("div", { class: "doc" });
      d.appendChild(el("div", { class: "when" }, fmtDate(first.date) + " · " + (DOC_TYPE[first.docType] || first.docType) + (first.who ? ": " + first.who : "")));
      SECTION_ORDER.forEach(function (sec) {
        var xs = list.filter(function (i) { return i.section === sec; });
        if (!xs.length) return;
        d.appendChild(el("div", { class: "sec" }, SECTION[sec]));
        var ul = el("ul");
        xs.forEach(function (i) {
          var li = el("li", null, "«" + i.quote + "»");
          if (i.icd10) li.appendChild(el("span", { class: "muted" }, " · МКБ-10 " + i.icd10));
          ul.appendChild(li);
        });
        d.appendChild(ul);
      });
      d.appendChild(el("div", { class: "note" }, "документ №" + docId));
      root.appendChild(d);
    });
  }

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
