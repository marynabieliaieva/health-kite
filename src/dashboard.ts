// The overall picture as one self-contained HTML page: every analyte over time with its
// reference range, what is out of range now, and the timeline of conclusions.
// No external scripts or fonts — medical data never leaves the computer.
import type { Store } from "./store.js";
import type { VerifiedReview } from "./review.js";
import type { ResearchResult } from "./research.js";
import { beforeAfter, buildCourses, type BeforeAfter, type MedCourse } from "./medications.js";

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
}

export interface DashSeries {
  key: string;
  analyte_id: string | null;
  name: string;
  unit: string | null;
  points: DashPoint[];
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
  patient: { id: number; name: string; birth_date: string | null };
  generated_at: string;
  documents: number;
  series: DashSeries[];
  items: DashItem[];
  /** Drugs from conclusions, one course per drug, with prescription dates and doses. */
  courses: MedCourse[];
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

export function buildDashboardData(store: Store, patientId: number): DashboardData {
  const p = store.getPatient(patientId);
  if (!p) throw new Error(`Пациента с id ${patientId} нет в базе`);
  const groups = new Map<string, DashSeries>();
  for (const v of store.allLabValues(patientId)) {
    // Different units are different series: values are never converted silently.
    const key = `${v.analyte_id ?? v.analyte.toLowerCase()}|${v.unit_norm ?? ""}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, analyte_id: v.analyte_id, name: v.analyte, unit: v.unit, points: [] }));
    g.name = v.analyte; // latest printed name
    g.unit = v.unit ?? g.unit;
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
  return {
    patient: { id: p.id, name: p.full_name, birth_date: p.birth_date },
    generated_at: new Date().toISOString(),
    documents: store.listDocuments(patientId).length,
    series,
    items,
    courses,
    links: beforeAfter(courses, series),
  };
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderDashboard(data: DashboardData): string {
  // "<" is escaped so "</script>" inside a quote cannot end the data block; U+2028/2029 break old JS parsers.
  const json = JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .split(String.fromCharCode(0x2028)).join(" ")
    .split(String.fromCharCode(0x2029)).join(" ");
  return `<!DOCTYPE html>
<html lang="ru" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<script>
  // Dark theme by default; the reader's own choice (the "Тема" button) is remembered.
  try { var t = localStorage.getItem("health-kite-theme"); if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t); } catch (e) {}
</script>
<title>health-kite — ${esc(data.patient.name)}</title>
<style>
.viz-root {
  color-scheme: light;
  --page: #f9f9f9; --surface-1: #ffffff; --text-primary: #191919; --text-secondary: #666666;
  --grid: #e7e7e7; --axis: #c2c2c2; --band: #efefef; --border: rgba(11,11,11,0.10);
  --series-1: #257de0; --critical: #dc3c3d; --warning: #fbb315; --serious: #f18a59; --good-text: #006c10; --med: #00b894;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --page: #0b0b0b; --surface-1: #191919; --text-primary: #efefef; --text-secondary: #9c9c9c;
    --grid: #303030; --axis: #474747; --band: #262626; --border: rgba(255,255,255,0.10);
    --series-1: #338ced; --good-text: #53c556; --med: #00a888;
  }
}
:root[data-theme="dark"] .viz-root {
  color-scheme: dark;
  --page: #0b0b0b; --surface-1: #191919; --text-primary: #efefef; --text-secondary: #9c9c9c;
  --grid: #303030; --axis: #474747; --band: #262626; --border: rgba(255,255,255,0.10);
  --series-1: #338ced; --good-text: #53c556; --med: #00a888;
}
* { box-sizing: border-box; }
body { margin: 0; }
.viz-root { font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text-primary); background: var(--page); min-height: 100vh; padding: 24px; }
h1 { font-size: 22px; margin: 0; } h2 { font-size: 17px; margin: 28px 0 10px; }
.sub { color: var(--text-secondary); margin: 2px 0 16px; }
.filters { display: flex; gap: 8px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
.filters select, .filters button { font: inherit; padding: 5px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-1); color: var(--text-primary); }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; }
.tile, .card, .alerts, .timeline { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.tile .label { color: var(--text-secondary); font-size: 13px; } .tile .value { font-size: 26px; font-weight: 600; margin-top: 2px; }
.alerts ul { margin: 0; padding: 0; list-style: none; } .alerts li { padding: 4px 0; display: flex; gap: 8px; align-items: baseline; }
.badge { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: var(--critical); color: #fff; white-space: nowrap; }
.muted { color: var(--text-secondary); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px; }
.card h3 { font-size: 15px; margin: 0; font-weight: 600; } .card .meta { color: var(--text-secondary); font-size: 12px; margin-bottom: 6px; }
.chart { position: relative; }
.chart svg { display: block; width: 100%; overflow: visible; }
.chart svg:focus-visible { outline: 2px solid var(--series-1); outline-offset: 2px; border-radius: 4px; }
.axis text, .tick { fill: var(--text-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
.endlabel { fill: var(--text-primary); font-size: 12px; font-weight: 600; }
.bandlabel { fill: var(--text-secondary); font-size: 10px; }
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
.ev { font-size: 12px; color: var(--text-secondary); margin: 4px 0 0; padding-left: 18px; }
.q { margin-top: 6px; } .q b { font-weight: 600; }
.medlabel { fill: var(--text-secondary); font-size: 11px; }
.meds .controls { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
.meds select { font: inherit; padding: 4px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-1); color: var(--text-primary); }
.meds .pairs { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 12px; }
.ba { font-size: 13px; margin-top: 6px; } .ba b { font-weight: 600; }
.caution { font-size: 12px; color: var(--text-secondary); margin-top: 4px; }
.course { padding: 8px 0; border-top: 1px solid var(--grid); } .course:first-child { border-top: 0; }
.swatch { display: inline-block; width: 14px; height: 6px; border-radius: 3px; background: var(--med); margin-right: 6px; vertical-align: middle; }
.study { padding: 10px 0; border-top: 1px solid var(--grid); } .study:first-of-type { border-top: 0; }
.study .topic { display: inline-block; font-size: 12px; padding: 1px 8px; border-radius: 999px; background: var(--band); }
.study .t { font-weight: 600; margin: 4px 0 2px; } .study .src { font-size: 12px; color: var(--text-secondary); }
.study p { margin: 4px 0; } .study a { color: var(--series-1); word-break: break-all; font-size: 13px; }
.stale { background: var(--band); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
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
  <button id="theme" type="button">Тема</button>
</div>
<div class="tiles" id="tiles"></div>
<h2>Сейчас вне нормы</h2>
<div class="alerts" id="alerts"></div>
<h2>Обзор: что видно по всем данным</h2>
<div class="review" id="review"></div>
<h2>Препараты и показатели</h2>
<div class="review meds" id="meds"></div>
<h2>Показатели во времени</h2>
<div class="grid" id="charts"></div>
<h2>Заключения и исследования</h2>
<div class="timeline" id="timeline"></div>
<h2>Свежие исследования по проблемам пациента</h2>
<div class="review" id="research"></div>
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
    var series = DATA.series.map(function (s) {
      return { key: s.key, analyte_id: s.analyte_id, name: s.name, unit: s.unit, points: s.points.filter(function (p) { return inRange(p.date); }) };
    }).filter(function (s) { return s.points.length > 0; });
    var items = DATA.items.filter(function (i) { return inRange(i.date); });

    document.getElementById("title").textContent = DATA.patient.name;
    document.getElementById("subtitle").textContent =
      (DATA.patient.birth_date ? "Дата рождения: " + DATA.patient.birth_date + " · " : "") +
      "сводка построена " + fmtDate(DATA.generated_at.slice(0, 10));

    var dates = series.flatMap(function (s) { return s.points.map(function (p) { return p.date; }); })
      .concat(items.map(function (i) { return i.date; })).sort();
    var latestOut = series.filter(function (s) { return s.points[s.points.length - 1].out; });

    // tiles
    var tiles = document.getElementById("tiles");
    tiles.replaceChildren();
    [["Документов в базе", String(DATA.documents)],
     ["Показателей", String(series.length)],
     ["Сейчас вне нормы", String(latestOut.length)],
     ["Период данных", dates.length ? fmtDate(dates[0]) + " — " + fmtDate(dates[dates.length - 1]) : "—"]]
      .forEach(function (x) {
        var d = el("div", { class: "tile" });
        d.appendChild(el("div", { class: "label" }, x[0]));
        d.appendChild(el("div", { class: "value", style: x[0] === "Период данных" ? "font-size:16px" : "" }, x[1]));
        tiles.appendChild(d);
      });

    // alerts
    var alerts = document.getElementById("alerts");
    alerts.replaceChildren();
    if (!latestOut.length) alerts.appendChild(el("div", { class: "muted" }, "По последним измерениям все показатели в пределах норм, напечатанных в бланках."));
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
    var xMin = dates.length ? t(dates[0]) : 0, xMax = dates.length ? t(dates[dates.length - 1]) : 0;
    if (xMax - xMin < 864e5 * 60) { xMin -= 864e5 * 30; xMax += 864e5 * 30; }
    series.slice().sort(function (a, b) {
      var ao = a.points[a.points.length - 1].out ? 1 : 0, bo = b.points[b.points.length - 1].out ? 1 : 0;
      return bo - ao || b.points.length - a.points.length || a.name.localeCompare(b.name);
    }).forEach(function (s) { charts.appendChild(card(s, xMin, xMax)); });
    if (!series.length) charts.appendChild(el("div", { class: "empty" }, "Нет анализов за выбранный период."));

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
    var num = s.points.filter(function (p) { return p.value !== null; });
    var box = el("div", { class: "chart" });
    c.appendChild(box);
    var lo = Math.min(xMin, Date.parse(course.events[0].date + "T00:00:00Z")), hi = xMax;
    requestAnimationFrame(function () { drawChart(box, s, num, lo, hi, [course]); });
    var l = linkFor(course.id, s.key);
    var ba = el("div", { class: "ba" });
    if (l && l.before) {
      ba.appendChild(el("b", null, "До назначения: "));
      ba.appendChild(document.createTextNode(l.before.text + " " + (s.unit || "") + outMark(l.before.out) + " (" + fmtDate(l.before.date) + ")"));
    } else {
      ba.appendChild(el("b", null, "До назначения: "));
      ba.appendChild(document.createTextNode("анализов нет"));
    }
    ba.appendChild(el("br"));
    ba.appendChild(el("b", null, "После: "));
    ba.appendChild(document.createTextNode(l && l.after.length
      ? l.after.map(function (p) { return p.text + outMark(p.out) + " (" + fmtDate(p.date) + ")"; }).join(" → ")
      : "анализов ещё нет"));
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
      "Полоса начинается с даты первого назначения по выписке и идёт до конца данных: когда приём реально начался и закончился, выписки не говорят. Совпадение по времени — не доказательство, что изменение вызвано препаратом. Обсуждайте с врачом."));

    // free choice of any drug × any analyte
    var controls = el("div", { class: "controls" });
    var selC = el("select", { "aria-label": "Препарат" });
    DATA.courses.forEach(function (c) { selC.appendChild(el("option", { value: c.id }, c.name)); });
    var selS = el("select", { "aria-label": "Показатель" });
    function fillSeries() {
      selS.replaceChildren();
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
      if (c && s) chosen.appendChild(pairCard(c, s, xMin, xMax));
    }
    selC.addEventListener("change", function () { fillSeries(); showChosen(); });
    selS.addEventListener("change", showChosen);
    fillSeries();
    showChosen();

    // every drug with its prescriptions as written
    var list = el("div", { style: "margin-top:14px" });
    DATA.courses.forEach(function (c) {
      var d = el("div", { class: "course" });
      var h = el("div");
      h.appendChild(el("span", { class: "swatch" }));
      h.appendChild(el("b", null, c.name));
      var targets = DATA.series.filter(function (s) { return s.analyte_id && c.targets.indexOf(s.analyte_id) >= 0; }).map(function (s) { return s.name; });
      h.appendChild(el("span", { class: "muted" }, targets.length ? " · связанные показатели: " + targets.join(", ") : " · связанных показателей в базе нет"));
      d.appendChild(h);
      var ul = el("ul", { class: "ev" });
      c.events.forEach(function (e) {
        ul.appendChild(el("li", null, fmtDate(e.date) + (e.who ? " · " + e.who : "") + " · «" + e.quote + "» · документ №" + e.doc));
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
    c.appendChild(el("h3", null, s.name + (s.unit ? ", " + s.unit : "")));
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
    }).join(" → ");
  }

  function drawChart(box, s, pts, xMin, xMax, lanes) {
    lanes = lanes || [];
    var LANE = 20;
    var W = Math.max(box.clientWidth, 280), H = 170 + lanes.length * LANE;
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
      root.appendChild(svg("rect", { x: m.l, y: y0, width: W - m.l - m.r, height: Math.max(0, y1 - y0), fill: "var(--band)" }));
      if (y1 - y0 >= 16) root.appendChild(svg("text", { x: m.l + 4, y: y0 + 11, class: "bandlabel" }, "норма"));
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
      var lane = svg("g", {});
      lane.appendChild(svg("rect", { x: xs[0], y: yLane + 9, width: Math.max(2, right - xs[0]), height: 6, rx: 3, fill: "var(--med)", opacity: 0.35 }));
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
      var l1 = el("div"); l1.appendChild(el("span", { class: "k" + (p.out ? " out" : "") })); l1.appendChild(el("span", { class: "v" }, p.text + " " + (s.unit || "")));
      tip.appendChild(l1);
      tip.appendChild(el("div", { class: "muted" }, fmtDate(p.date) + " · норма " + fmtRange(p.lo, p.hi)));
      if (p.out) tip.appendChild(el("div", null, outLabel(p.out)));
      tip.appendChild(el("div", { class: "muted" }, "документ №" + p.doc + (p.lab ? " · " + p.lab : "")));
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
