#!/usr/bin/env node
// The health-kite app: a small local web page (127.0.0.1 only, nothing leaves the computer) where
//  - the start page is the overview (Сводка); "/documents" lists every recognized document still waiting for a person's check,
//  - a click opens its review report; "Сохранить в базу" writes the confirmed data straight into the
//    database and the document leaves the list,
//  - fully green documents can be confirmed all at once,
//  - "Сводка" shows the dashboard built from the confirmed data.
// Usage: npm run app [-- --results out/medical --db data/health-kite.db --port 4173]
import { exec } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { ageOn, buildDashboardData, renderDashboard, yearsWord } from "./dashboard.js";
import { buildReviewInput, type VerifiedReview } from "./review.js";
import type { ResearchResult } from "./research.js";
import { ImportError, openStore, parseDocDate, type Store } from "./store.js";
import { randomBytes } from "node:crypto";
import { checkPassword, isPasswordHash } from "./password.js";
import { petLabs, petMedia, petPage, sendMedia } from "./pet.js";

export interface AppOptions {
  /** Folder with one sub-folder per recognized document (<doc>.json + <doc>.html), as written by `npm run read`. */
  resultsDir: string;
  /** The main database: only data a person confirmed goes here. */
  dbPath: string;
  /** Which documents are already confirmed. */
  statePath: string;
  /** In the app for several patients: this patient's pages live under "/p/<number>". */
  base?: string;
  /** The pages are behind a password: show a "Выйти" link. */
  locked?: boolean;
  /** A pet: its own page (lab table and the owner's photos and videos) instead of the overview. */
  kind?: "cat";
  /** Folder with the pet's photos and videos ("рвота_08_12_2026.jpg", "приступ кашля.mp4", "корм.jpg"). */
  media?: string;
}

interface DocEntry {
  id: string;
  title: string;
  date: string | null;
  kind: "lab" | "conclusion";
  total: number;
  toCheck: number;
  html: string;
  result: any;
  /** When the reading result was last written (re-read documents come back for review). */
  mtime: string;
}

export interface ReworkItem {
  index: number;
  label: string;
  value: string;
}

export interface ReworkRequest {
  at: string;
  status: "queued" | "done";
  comment: string;
  items: ReworkItem[];
  doneAt?: string;
  note?: string;
}

export interface State {
  done: Record<string, { at: string; documentId?: number; note?: string }>;
  /** Rows a person sent back for another reading, per document. */
  rework?: Record<string, ReworkRequest>;
  /** Rows already ticked when the document was sent back, restored when it returns. */
  ticks?: Record<string, number[]>;
  /** Earlier confirmations of documents re-read since; the old copy is replaced on the next confirm. */
  replaces?: Record<string, { at: string; documentId?: number; note?: string }>;
  /** Rows of a re-read document that match what the person already confirmed (same name and value). */
  before?: Record<string, number[]>;
}

const normText = (s: unknown) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const normValue = (s: unknown) => String(s ?? "").replace(/\s+/g, "").replace(",", ".").toLowerCase();

/**
 * For each re-read document: which of its rows were already confirmed earlier with the same value.
 * Those rows come pre-ticked and are not counted as "to check" again; changed rows still need a look.
 */
export function markConfirmedBefore(docs: DocEntry[], state: State, store: Store): boolean {
  let changed = false;
  for (const d of docs) {
    const old = state.replaces?.[d.id];
    if (!old?.documentId || state.before?.[d.id]) continue;
    const prev = store.confirmedContent(old.documentId);
    const pool = d.kind === "lab"
      ? prev.rows.map((r) => `${normText(r.analyte)}|${normValue(r.value_text)}`)
      : prev.quotes.map(normText);
    const xs: any[] = d.result.rows ?? d.result.items ?? [];
    const idx: number[] = [];
    xs.forEach((x, i) => {
      const k = d.kind === "lab" ? `${normText(x.analyte)}|${normValue(x.value_text)}` : normText(x.quote);
      const at = pool.indexOf(k);
      if (at >= 0) { pool.splice(at, 1); idx.push(i); }
    });
    state.before = { ...(state.before ?? {}), [d.id]: idx };
    changed = true;
  }
  return changed;
}

/**
 * A re-read document whose every row was already confirmed with the same value needs nothing from
 * the person: it goes straight back to "checked", and the copy already in the database stays.
 */
export function restoreUnchanged(docs: DocEntry[], state: State): boolean {
  let changed = false;
  for (const d of docs) {
    const old = state.replaces?.[d.id];
    const before = state.before?.[d.id];
    const total = (d.result.rows ?? d.result.items ?? []).length;
    if (!old?.documentId || !before || state.rework?.[d.id]?.status === "queued" || total === 0 || before.length !== total) continue;
    state.done[d.id] = { at: new Date().toISOString(), documentId: old.documentId, note: "после доработки без изменений" };
    delete state.replaces![d.id];
    delete state.before![d.id];
    changed = true;
  }
  return changed;
}

/** "To check" without rows confirmed earlier. */
function applyBefore(docs: DocEntry[], state: State): void {
  for (const d of docs) {
    const before = state.before?.[d.id];
    if (!before || state.done[d.id]) continue;
    const xs: any[] = d.result.rows ?? d.result.items ?? [];
    d.toCheck = xs.filter((x, i) => x.status !== "confirmed" && !before.includes(i)).length;
  }
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function fmtDate(iso: string | null): string {
  if (!iso) return "без даты";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

export function listDocuments(resultsDir: string): DocEntry[] {
  if (!existsSync(resultsDir)) return [];
  const out: DocEntry[] = [];
  for (const id of readdirSync(resultsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
    const files = readdirSync(join(resultsDir, id));
    const json = files.find((f) => f.endsWith(".json"));
    const html = files.find((f) => f.endsWith(".html"));
    if (!json || !html) continue;
    const r = JSON.parse(readFileSync(join(resultsDir, id, json), "utf8"));
    const xs: any[] = r.rows ?? r.items ?? [];
    const lab = r.kind === "lab";
    const docType = r.classification?.doc_type;
    const title = lab
      ? `Анализы · ${r.lab_name ?? "лаборатория не указана"}`
      : docType === "imaging_report"
        ? `Исследование · ${r.study_type ?? r.institution ?? ""}`
        : `Заключение · ${[r.doctor_specialty, r.doctor_name].filter(Boolean).join(", ") || r.institution || ""}`;
    out.push({
      id,
      title,
      date: parseDocDate(lab ? r.sample_date : r.document_date),
      kind: lab ? "lab" : "conclusion",
      total: xs.length,
      toCheck: xs.filter((x) => x.status !== "confirmed").length,
      html: join(resultsDir, id, html),
      result: r,
      mtime: statSync(join(resultsDir, id, json)).mtime.toISOString(),
    });
  }
  return out.sort((a, b) => (b.toCheck > 0 ? 1 : 0) - (a.toCheck > 0 ? 1 : 0) || (a.date ?? "").localeCompare(b.date ?? ""));
}

/**
 * A document confirmed earlier and re-read afterwards goes back to "Проверить" (marked "после доработки");
 * confirming it again replaces the old copy in the database.
 */
export function reopenReread(docs: DocEntry[], state: State): boolean {
  let changed = false;
  for (const d of docs) {
    const done = state.done[d.id];
    if (!done || d.mtime <= done.at) continue;
    state.replaces = { ...(state.replaces ?? {}), [d.id]: done };
    delete state.done[d.id];
    const prev = state.rework?.[d.id];
    state.rework = { ...(state.rework ?? {}), [d.id]: { at: prev?.at ?? done.at, comment: prev?.comment ?? "", items: prev?.items ?? [], status: "done", doneAt: d.mtime } };
    changed = true;
  }
  return changed;
}

function loadState(path: string): State {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as State;
  } catch {
    return { done: {} };
  }
}

function saveState(path: string, s: State): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(s, null, 2));
}

/** The whole document as confirmed data: used for documents in which every value passed every check. */
function payloadFromResult(r: any): unknown {
  const base = { file: r.file, patient_name: r.patient_name, birth_date: r.birth_date, confirmed_at: new Date().toISOString() };
  if (r.kind === "lab") return { ...base, lab_name: r.lab_name, sample_date: r.sample_date, rows: r.rows };
  return {
    ...base, doc_type: r.classification?.doc_type, document_date: r.document_date, institution: r.institution,
    doctor_specialty: r.doctor_specialty, doctor_name: r.doctor_name, study_type: r.study_type, items: r.items,
  };
}

/** docLinks: database document id → the page with that document's original (its review report). */
export function dashboardHtml(store: Store, patientId: number, docLinks?: Record<number, string>): string {
  store.reindex(); // apply catalog improvements to already confirmed values
  const { hash, data } = buildReviewInput(store, patientId);
  const r = store.latestReview<VerifiedReview>(patientId);
  data.review = r ? { ...r, stale: r.data_hash !== hash } : null;
  const rs = store.latestResearch<ResearchResult>(patientId);
  data.research = rs ? { ...rs, stale: rs.data_hash !== hash } : null;
  if (docLinks) data.doc_links = docLinks;
  return renderDashboard(data);
}

const PAGE_STYLE = `
:root { color-scheme: dark; --page:#0b0b0b; --surface:#191919; --text:#efefef; --muted:#9c9c9c; --border:rgba(255,255,255,.10); --accent:#338ced; --good:#53c556; --warn:#fbb315; }
* { box-sizing: border-box; }
body { margin:0; background:var(--page); color:var(--text); font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
main { max-width: 980px; margin: 0 auto; padding: 28px 20px 60px; }
h1 { font-size: 24px; margin: 0 0 4px; } h2 { font-size: 18px; margin: 28px 0 10px; }
.muted { color: var(--muted); }
.actions { display:flex; gap:10px; flex-wrap:wrap; margin: 18px 0 6px; }
.btn { display:inline-block; padding:10px 16px; border-radius:8px; border:1px solid var(--border); background:var(--surface); color:var(--text); text-decoration:none; font:inherit; cursor:pointer; }
.btn.primary { background: var(--accent); border-color: var(--accent); color:#fff; font-weight:600; }
.btn:disabled { opacity:.5; cursor:default; }
.list { display:flex; flex-direction:column; gap:8px; }
a.doc { display:grid; grid-template-columns: 110px 1fr auto; gap:12px; align-items:center; padding:12px 14px; border:1px solid var(--border); border-radius:10px; background:var(--surface); color:var(--text); text-decoration:none; }
a.doc:hover, a.doc:focus-visible { border-color: var(--accent); outline: none; }
.doc .date { color: var(--muted); font-variant-numeric: tabular-nums; }
.badge { font-size: 13px; font-weight:600; padding: 2px 10px; border-radius:999px; white-space:nowrap; }
.badge.check { background: var(--warn); color:#0b0b0b; } .badge.green { background: #1f3b22; color: var(--good); } .badge.done { background:#262626; color:var(--muted); }
.notice { padding:10px 14px; border-radius:8px; background:#1f3b22; color:var(--good); margin:12px 0; }
.error { padding:10px 14px; border-radius:8px; background:#3b1f1f; color:#ff8a8a; margin:12px 0; }
details summary { cursor:pointer; color: var(--muted); margin: 18px 0 8px; }
`;

function homePage(docs: DocEntry[], state: State, flash: string | null, B = ""): string {
  const inRework = (d: DocEntry) => state.rework?.[d.id]?.status === "queued";
  const reworked = (d: DocEntry) => state.rework?.[d.id]?.status === "done";
  const pending = docs.filter((d) => !state.done[d.id] && !inRework(d));
  const rework = docs.filter((d) => !state.done[d.id] && inRework(d));
  const done = docs.filter((d) => state.done[d.id]);
  const green = pending.filter((d) => d.toCheck === 0);
  const yellow = pending.filter((d) => d.toCheck > 0);
  const rowsToCheck = yellow.reduce((s, d) => s + d.toCheck, 0);
  const item = (d: DocEntry, href: string) => `<a class="doc" href="${href}">
    <span class="date">${esc(fmtDate(d.date))}</span>
    <span>${esc(d.title)}${reworked(d) && !state.done[d.id] ? ' <span class="badge green">после доработки</span>' : ""}<br><span class="muted" style="font-size:12px">${esc(d.id)}</span></span>
    ${state.done[d.id] ? '<span class="badge done">✓ проверен</span>'
      : inRework(d) ? `<span class="badge done">на доработке: ${state.rework![d.id].items.length}</span>`
      : d.toCheck > 0 ? `<span class="badge check">сверить ${d.toCheck} из ${d.total}</span>`
      : `<span class="badge green">всё зелёное · ${d.total}</span>`}
  </a>`;
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>health-kite</title><style>${PAGE_STYLE}</style></head><body><main>
${B ? `<a href="/" style="color:var(--accent);text-decoration:none">← Все пациенты</a>` : ""}
<h1>${B ? `№ ${esc(B.slice("/p/".length))} — документы` : "health-kite"}</h1>
<div class="muted">Распознанные медицинские документы. Данные попадают в базу только после вашей проверки.</div>
${flash ? `<div class="notice">${esc(flash)}</div>` : ""}
<div class="actions">
  <a class="btn" href="${B}/">Сводка</a>
  <a class="btn primary" href="#check">Проверить · ${pending.length}</a>
</div>
<h2 id="check">Проверить: ${yellow.length} документов, ${rowsToCheck} строк для сверки</h2>
<div class="muted" style="margin-bottom:10px">Откройте документ, сверьте жёлтые строки с фрагментом оригинала, поправьте, если нужно, и нажмите «Сохранить в базу». Документ уйдёт из списка.</div>
<div class="list">${yellow.map((d) => item(d, `${B}/review/${encodeURIComponent(d.id)}`)).join("") || '<div class="muted">Всё проверено.</div>'}</div>
<h2>Полностью зелёные: ${green.length}</h2>
<div class="muted" style="margin-bottom:10px">В этих документах каждое значение и каждая цитата найдены в оригинале. Можно открыть и посмотреть или подтвердить все разом.</div>
${green.length ? `<div class="actions"><button class="btn primary" id="green">Подтвердить все зелёные (${green.length})</button></div>` : ""}
<div class="list">${green.map((d) => item(d, `${B}/review/${encodeURIComponent(d.id)}`)).join("")}</div>
${rework.length ? `<h2>На доработке: ${rework.length}</h2>
<div class="muted" style="margin-bottom:10px">Эти документы вы отправили на повторное чтение. Чтобы их доработать, напишите в чате с Claude: «доработай очередь». После доработки документ вернётся в «Проверить» с вашими галочками.</div>
<div class="list">${rework.map((d) => item(d, `${B}/review/${encodeURIComponent(d.id)}`) + (state.rework![d.id].comment ? `<div class="muted" style="margin:-4px 0 4px 122px;font-size:13px">Комментарий: ${esc(state.rework![d.id].comment)}</div>` : "")).join("")}</div>` : ""}
${done.length ? `<details><summary>Проверенные: ${done.length}</summary><div class="list">${done.map((d) => item(d, `${B}/review/${encodeURIComponent(d.id)}`)).join("")}</div></details>` : ""}
<script>
const g = document.getElementById("green");
if (g) g.onclick = async () => {
  if (!confirm("Подтвердить все полностью зелёные документы и сохранить их в базу?")) return;
  g.disabled = true;
  const r = await fetch(${JSON.stringify(B)} + "/api/confirm-green", { method: "POST" });
  const j = await r.json();
  location.href = ${JSON.stringify(B)} + "/documents?msg=" + encodeURIComponent(j.message || j.error || "");
};
</script>
</main></body></html>`;
}

function reviewPage(doc: DocEntry, state: State, B = ""): string {
  const alreadyDone = !!state.done[doc.id];
  const html = readFileSync(doc.html, "utf8");
  const id = JSON.stringify(doc.id);
  const ticks = JSON.stringify(state.ticks?.[doc.id] ?? []);
  const before = JSON.stringify(state.done[doc.id] ? [] : state.before?.[doc.id] ?? []);
  const hook = `<script>
// Rows ticked before the document was sent for another reading are ticked again;
// rows already confirmed earlier with the same value come ticked and marked green.
document.addEventListener("DOMContentLoaded", function () {
  ${ticks}.forEach(function (i) {
    var cb = document.querySelector('input[type=checkbox][data-i="' + i + '"]');
    if (cb) cb.checked = true;
  });
  ${before}.forEach(function (i) {
    var cb = document.querySelector('input[type=checkbox][data-i="' + i + '"]');
    if (!cb) return;
    cb.checked = true;
    var holder = cb.closest("tr") || cb.closest(".item") || cb.parentNode;
    holder.style.background = "rgba(83,197,86,.10)";
    var tag = document.createElement("span");
    tag.textContent = " ✓ подтверждено раньше";
    tag.style.cssText = "color:#53c556;font-size:12px;white-space:nowrap";
    cb.parentNode.appendChild(tag);
  });
  var save = document.getElementById("save");
  if (!save) return;
  var btn = document.createElement("button");
  btn.textContent = "Отправить неотмеченные на доработку";
  btn.style.marginLeft = "8px";
  btn.onclick = async function () {
    var boxes = Array.prototype.slice.call(document.querySelectorAll("input[type=checkbox][data-i]"));
    var unticked = boxes.filter(function (b) { return !b.checked; });
    if (!unticked.length) { alert("Все строки отмечены — дорабатывать нечего. Нажмите «Сохранить в базу»."); return; }
    var comment = prompt("Что не так? (необязательно; например: «гемоглобин 127, а не 121»)", "");
    if (comment === null) return;
    var items = unticked.map(function (b) {
      var i = +b.dataset.i;
      var holder = b.closest("tr") || b.closest(".item");
      var edit = document.querySelector('.edit[data-i="' + i + '"]');
      var value = edit ? (edit.value !== undefined ? edit.value : edit.innerText) : "";
      return { index: i, label: (holder ? holder.innerText : "").replace(/\\s+/g, " ").trim().slice(0, 200), value: String(value).trim() };
    });
    var ticked = boxes.filter(function (b) { return b.checked; }).map(function (b) { return +b.dataset.i; });
    var r = await fetch(${JSON.stringify(B)} + "/api/rework/" + encodeURIComponent(${id}), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: items, ticked: ticked, comment: comment }) });
    var j = await r.json().catch(function () { return { error: "нет ответа" }; });
    if (!r.ok) { alert("Не отправлено: " + j.error); return; }
    location.href = ${JSON.stringify(B)} + "/documents?msg=" + encodeURIComponent(j.message);
  };
  save.parentNode.insertBefore(btn, save.nextSibling);
});
</script>
<script>
window.HEALTH_KITE_SAVE = async function (payload) {
  const unticked = document.querySelectorAll('input[type=checkbox]:not(:checked)').length;
  if (unticked && !confirm("Не отмечено строк: " + unticked + ". Они не попадут в базу, а документ уйдёт из списка. Сохранить всё равно?")) return;
  const r = await fetch(${JSON.stringify(B)} + "/api/confirm/" + encodeURIComponent(${id}), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({ error: "нет ответа" }));
  if (!r.ok) { alert("Не сохранено: " + j.error); return; }
  location.href = ${JSON.stringify(B)} + "/documents?msg=" + encodeURIComponent(j.message);
};
</script>`;
  const bar = `<div style="position:sticky;top:0;z-index:5;background:#0b0b0b;color:#efefef;padding:10px 16px;font:14px system-ui,sans-serif;display:flex;gap:16px;align-items:center">
${B ? `<a href="/" style="color:#338ced;text-decoration:none">← Все пациенты</a>` : ""}
<a href="${B}/documents" style="color:#338ced;text-decoration:none">← к списку документов${B ? ` № ${esc(B.slice("/p/".length))}` : ""}</a>
<span style="color:#9c9c9c">${esc(doc.title)} · ${esc(fmtDate(doc.date))}${alreadyDone ? " · уже сохранён в базе" : ""}</span></div>`;
  return html
    .replace("</head>", `${hook}</head>`)
    .replace("<body>", `<body>${bar}`)
    .replace(/Сохранить подтверждённые \(JSON\)/, "Сохранить в базу");
}

async function readBody(req: http.IncomingMessage, limit = 10 * 1024 * 1024): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("слишком большой запрос");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createApp(opts: AppOptions): http.Server {
  return http.createServer(appHandler(opts));
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;

/** One patient's pages: documents to check, review reports and the overview. */
export function appHandler(opts: AppOptions): Handler {
  mkdirSync(dirname(opts.dbPath), { recursive: true });
  const B = opts.base ?? "";
  if (B && !/^\/p\/\d{1,10}$/.test(B)) throw new Error(`base: ожидается /p/<номер>, получено «${B}»`);
  const send = (res: http.ServerResponse, code: number, body: string, type = "text/html; charset=utf-8") => {
    res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
    res.end(body);
  };
  const json = (res: http.ServerResponse, code: number, body: unknown) => send(res, code, JSON.stringify(body), "application/json; charset=utf-8");

  /** Saves one document; a document that is already in the database counts as saved. */
  function confirm(store: Store, state: State, doc: DocEntry, payload: unknown): string {
    const old = state.replaces?.[doc.id];
    if (old?.documentId) store.deleteDocument(old.documentId);
    let r;
    try {
      r = store.importConfirmed(payload);
    } catch (e) {
      const dup = e instanceof ImportError ? /уже есть в базе \(id (\d+)/.exec(e.message) : null;
      if (!dup) throw e;
      if (!old) {
        state.done[doc.id] = { at: new Date().toISOString(), documentId: Number(dup[1]), note: "уже был в базе" };
        return `${doc.title}: этот документ уже был в базе.`;
      }
      store.deleteDocument(Number(dup[1])); // the old copy of a re-read document
      r = store.importConfirmed(payload);
    }
    state.done[doc.id] = { at: new Date().toISOString(), documentId: r.documentId };
    if (state.replaces) delete state.replaces[doc.id];
    if (state.before) delete state.before[doc.id];
    return `${old ? "Заменено в базе" : "Сохранено в базу"}: ${doc.title}, ${fmtDate(r.docDate)} — ${r.count} записей.`;
  }

  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = B && url.pathname.startsWith(B) ? url.pathname.slice(B.length) || "/" : url.pathname;
    const docs = listDocuments(opts.resultsDir);
    const byId = new Map(docs.map((d) => [d.id, d]));
    const state = loadState(opts.statePath);
    let dirty = reopenReread(docs, state);
    if (docs.some((d) => state.replaces?.[d.id]?.documentId && !state.before?.[d.id])) {
      const store = openStore(opts.dbPath);
      try { dirty = markConfirmedBefore(docs, state, store) || dirty; } finally { store.close(); }
    }
    dirty = restoreUnchanged(docs, state) || dirty;
    if (dirty) saveState(opts.statePath, state);
    applyBefore(docs, state);
    try {
      if (req.method === "GET" && path === "/documents") return send(res, 200, homePage(docs, state, url.searchParams.get("msg"), B));

      if (req.method === "GET" && path.startsWith("/review/")) {
        const doc = byId.get(decodeURIComponent(path.slice("/review/".length)));
        if (!doc) return send(res, 404, "Документ не найден");
        return send(res, 200, reviewPage(doc, state, B));
      }

      if (req.method === "POST" && path.startsWith("/api/confirm/")) {
        const doc = byId.get(decodeURIComponent(path.slice("/api/confirm/".length)));
        if (!doc) return json(res, 404, { error: "документ не найден" });
        const payload = JSON.parse(await readBody(req));
        const store = openStore(opts.dbPath);
        try {
          const message = confirm(store, state, doc, payload);
          saveState(opts.statePath, state);
          return json(res, 200, { ok: true, message });
        } finally {
          store.close();
        }
      }

      if (req.method === "POST" && path.startsWith("/api/rework/")) {
        const doc = byId.get(decodeURIComponent(path.slice("/api/rework/".length)));
        if (!doc) return json(res, 404, { error: "документ не найден" });
        const body = JSON.parse(await readBody(req)) as { items?: ReworkItem[]; ticked?: number[]; comment?: string };
        const items = (body.items ?? []).filter((x) => Number.isInteger(x.index)).map((x) => ({
          index: x.index, label: String(x.label ?? "").slice(0, 300), value: String(x.value ?? "").slice(0, 100),
        }));
        if (!items.length) return json(res, 400, { error: "нет строк для доработки" });
        state.rework = state.rework ?? {};
        state.ticks = state.ticks ?? {};
        state.rework[doc.id] = { at: new Date().toISOString(), status: "queued", comment: String(body.comment ?? "").slice(0, 1000), items };
        state.ticks[doc.id] = (body.ticked ?? []).filter((i) => Number.isInteger(i));
        saveState(opts.statePath, state);
        return json(res, 200, { ok: true, message: `Отправлено на доработку: ${doc.title} — ${items.length} строк. Напишите в чате с Claude: «доработай очередь».` });
      }

      if (req.method === "POST" && path === "/api/confirm-green") {
        const store = openStore(opts.dbPath);
        const errors: string[] = [];
        let saved = 0;
        try {
          for (const doc of docs.filter((d) => !state.done[d.id] && d.toCheck === 0 && state.rework?.[d.id]?.status !== "queued")) {
            try {
              confirm(store, state, doc, payloadFromResult(doc.result));
              saved++;
            } catch (e) {
              errors.push(`${doc.id}: ${e instanceof Error ? e.message : e}`);
            }
          }
          saveState(opts.statePath, state);
        } finally {
          store.close();
        }
        const message = `Подтверждено и сохранено документов: ${saved}.` + (errors.length ? ` Не удалось: ${errors.join("; ")}` : "");
        return json(res, 200, { ok: errors.length === 0, message });
      }

      if (req.method === "GET" && path.startsWith("/media/") && opts.kind) {
        if (sendMedia(opts.media, decodeURIComponent(path.slice("/media/".length)), req, res)) return;
        return send(res, 404, "Файл не найден");
      }

      // A pet's page: lab table and the owner's photos and videos.
      if (req.method === "GET" && (path === "/" || path === "/dashboard") && opts.kind) {
        const waiting = docs.filter((d) => !state.done[d.id] && state.rework?.[d.id]?.status !== "queued").length;
        const store = openStore(opts.dbPath);
        try {
          const pt = store.listPatients()[0];
          const labs = pt ? petLabs(store, pt.id) : { dates: [], rows: [] };
          const age = pt ? ageOn(pt.birth_date, new Date().toISOString().slice(0, 10)) : null;
          const nav = `<nav style="padding:10px 24px;font:14px system-ui,sans-serif">${B ? '<a href="/">← Все пациенты</a> · ' : ""}<a href="${B}/documents">Проверка документов${
            waiting ? ` <span style="background:#fbb315;color:#0b0b0b;border-radius:999px;padding:0 8px;font-weight:600">ждут: ${waiting}</span>` : " · всё проверено"
          } →</a>${opts.locked ? ` · <a href="${B}/logout">Выйти</a>` : ""}</nav>`;
          return send(res, 200, petPage({ who: `Кот${age === null ? "" : `, ${yearsWord(age)}`}`, labs, media: petMedia(opts.media), base: B, nav }));
        } finally {
          store.close();
        }
      }

      // The overview is the start page; the documents to check are one click away.
      if (req.method === "GET" && (path === "/" || path === "/dashboard")) {
        const waiting = docs.filter((d) => !state.done[d.id] && state.rework?.[d.id]?.status !== "queued").length;
        const store = openStore(opts.dbPath);
        try {
          const patients = store.listPatients();
          if (patients.length === 0) {
            return send(res, 200, `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><style>${PAGE_STYLE}</style></head><body><main><h1>Сводка</h1><p class="muted">В базе пока нет подтверждённых документов. Проверьте документы из списка — и они появятся здесь.</p><a class="btn" href="${B}/documents">Проверить документы →</a></main></body></html>`);
          }
          const pid = Number(url.searchParams.get("patient") ?? patients[0].id);
          const links: Record<number, string> = {};
          for (const [outId, d] of Object.entries(state.done)) if (d.documentId) links[d.documentId] = `${B}/review/${encodeURIComponent(outId)}`;
          const html = dashboardHtml(store, pid, links).replace(
            "<body>",
            // data-t: the dashboard script switches these texts with the page language (Russian / Czech)
            `<body><div style="background:#0b0b0b;padding:10px 24px;font:14px system-ui,sans-serif">${B ? '<a href="/" style="color:#338ced;text-decoration:none" data-t>← Все пациенты</a> · ' : ""}<a href="${B}/documents" style="color:#338ced;text-decoration:none"><span data-t>Проверка документов</span>${
              waiting ? ` <span style="background:#fbb315;color:#0b0b0b;border-radius:999px;padding:0 8px;font-weight:600"><span data-t>ждут:</span> ${waiting}</span>` : ' <span data-t>· всё проверено</span>'
            } →</a>${opts.locked ? ` · <a href="${B}/logout" style="color:#338ced;text-decoration:none" data-t>Выйти</a>` : ""}${
              patients.length > 1 ? patients.map((p) => ` · <a href="${B}/dashboard?patient=${p.id}" style="color:#338ced">пациент ${p.id}</a>`).join("") : ""
            }</div>`,
          );
          return send(res, 200, html);
        } finally {
          store.close();
        }
      }

      return send(res, 404, "Не найдено");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (path.startsWith("/api/")) return json(res, 400, { error: msg });
      return send(res, 500, `<pre>${esc(msg)}</pre>`);
    }
  };
}

// ---------- several patients ----------
// data/patients.json lists every patient by number (the last 4 digits of the insurance number), each with
// its own folder of recognized documents and its own database:
//   [{ "number": "2222", "results": "out/2222", "db": "data/2222/health-kite.db" }, ...]
// The home page lists them by number only: no name ever appears on it.

export interface PatientEntry {
  number: string;
  results: string;
  db: string;
  /** Default: review-state.json next to the database. */
  state?: string;
  /** Hash of the password for this patient's pages (set with `npm run password -- <номер>`). */
  password?: string;
  /** "cat": a pet with its own page; see AppOptions.kind. */
  kind?: "cat";
  /** The pet's photos and videos folder. */
  media?: string;
}

export function loadPatients(file: string): PatientEntry[] {
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
  if (!Array.isArray(raw)) throw new Error(`${file}: ожидается список пациентов`);
  const seen = new Set<string>();
  return raw.map((p: any, i: number) => {
    const number = String(p?.number ?? "");
    if (!/^\d{1,10}$/.test(number)) throw new Error(`${file}: у пациента №${i + 1} номер должен состоять из цифр, получено «${number}»`);
    if (seen.has(number)) throw new Error(`${file}: номер ${number} указан дважды`);
    seen.add(number);
    if (typeof p.results !== "string" || typeof p.db !== "string") throw new Error(`${file}: у пациента ${number} нужны "results" и "db"`);
    if (p.password !== undefined && !isPasswordHash(p.password)) throw new Error(`${file}: у пациента ${number} пароль повреждён — задайте заново: npm run password -- ${number}`);
    if (p.kind !== undefined && p.kind !== "cat") throw new Error(`${file}: у пациента ${number} "kind" может быть только "cat"`);
    return {
      number, results: p.results, db: p.db, state: typeof p.state === "string" ? p.state : undefined, password: p.password,
      kind: p.kind, media: typeof p.media === "string" ? p.media : undefined,
    };
  });
}

const statePathOf = (p: PatientEntry) => p.state ?? join(dirname(p.db), "review-state.json");

export interface PatientCard {
  number: string;
  who: string;
  documents: number;
  waiting: number;
  rework: number;
  from: string | null;
  to: string | null;
  lastVisit: string | null;
  locked?: boolean;
}

/** What the home page shows for one patient: counts and dates, never the name. */
export function patientCard(p: PatientEntry): PatientCard {
  // Behind a password: the home page shows only the number.
  if (p.password) return { number: p.number, who: "", documents: 0, waiting: 0, rework: 0, from: null, to: null, lastVisit: null, locked: true };
  const docs = listDocuments(p.results);
  const state = loadState(statePathOf(p));
  const waiting = docs.filter((d) => !state.done[d.id] && state.rework?.[d.id]?.status !== "queued").length;
  const rework = docs.filter((d) => !state.done[d.id] && state.rework?.[d.id]?.status === "queued").length;
  let who = p.kind === "cat" ? "Кот" : "Пациент(ка)", documents = 0, from: string | null = null, to: string | null = null, lastVisit: string | null = null;
  if (existsSync(p.db)) {
    const store = openStore(p.db);
    try {
      const pt = store.listPatients()[0];
      if (pt) {
        const prof = store.getProfile(pt.id);
        const age = ageOn(pt.birth_date, new Date().toISOString().slice(0, 10));
        who = (p.kind === "cat" ? "Кот" : prof.sex === "female" ? "Пациентка" : prof.sex === "male" ? "Пациент" : "Пациент(ка)") + (age === null ? "" : `, ${yearsWord(age)}`);
        const list = store.listDocuments(pt.id);
        documents = list.length;
        const dates = list.map((d) => d.doc_date).filter(Boolean).sort();
        from = dates[0] ?? null;
        to = dates[dates.length - 1] ?? null;
        const visits = list.filter((d) => d.doc_type !== "lab_results").map((d) => d.doc_date).sort();
        lastVisit = visits[visits.length - 1] ?? null;
      }
    } finally {
      store.close();
    }
  }
  return { number: p.number, who, documents, waiting, rework, from, to, lastVisit };
}

export function patientsPage(cards: PatientCard[]): string {
  const sorted = [...cards].sort((a, b) => a.number.localeCompare(b.number, "ru", { numeric: true }));
  const card = (c: PatientCard) => c.locked ? `<a class="doc pat locked" href="/p/${c.number}/" data-number="${esc(c.number)}">
    <span class="num">№ ${esc(c.number)}</span>
    <span class="muted">Защищено паролем</span>
    <span class="badge done">🔒 вход</span>
  </a>` : `<a class="doc pat" href="/p/${c.number}/">
    <span class="num">№ ${esc(c.number)}</span>
    <span>${esc(c.who)}<br><span class="muted" style="font-size:13px">${
      c.documents ? `в базе документов: ${c.documents} · ${esc(fmtDate(c.from))} — ${esc(fmtDate(c.to))}${c.lastVisit ? ` · последний приём ${esc(fmtDate(c.lastVisit))}` : ""}` : "в базе пока ничего нет"
    }</span></span>
    ${c.waiting ? `<span class="badge check">ждут проверки: ${c.waiting}</span>`
      : c.rework ? `<span class="badge done">на доработке: ${c.rework}</span>`
      : `<span class="badge green">всё проверено</span>`}
  </a>`;
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>health-kite — пациенты</title><style>${PAGE_STYLE}
a.doc.pat { grid-template-columns: 120px 1fr auto; }
.pat .num { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
dialog { background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:12px; padding:22px 24px; width:min(360px, 90vw); }
dialog::backdrop { background: rgba(0,0,0,.6); }
dialog form { display:flex; flex-direction:column; gap:12px; margin-top:12px; }
dialog input[type=password] { padding:10px 12px; border-radius:8px; border:1px solid var(--border); background:var(--page); color:var(--text); font:inherit; }
dialog .row { display:flex; gap:10px; justify-content:flex-end; }
</style></head><body><main>
<h1>Пациенты</h1>
<div class="muted">По номеру — 4 последние цифры страховки. Имена здесь не показываются.</div>
<h2>Всего: ${sorted.length}</h2>
<div class="list">${sorted.map(card).join("") || '<div class="muted">Список пуст: добавьте пациента в data/patients.json.</div>'}</div>
</main>
<dialog id="pw" aria-labelledby="pw-title">
  <h2 id="pw-title" style="margin:0">№ <span id="pw-num"></span> 🔒</h2>
  <div class="muted">Введите пароль, чтобы открыть страницы пациента.</div>
  <form id="pw-form">
    <div style="display:flex;gap:8px"><input type="password" id="pw-input" placeholder="Пароль" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required style="flex:1;min-width:0">
    <button class="btn" type="button" id="pw-eye" aria-label="Показать пароль" aria-pressed="false">👁</button></div>
    <div class="error" id="pw-error" hidden></div>
    <div class="row">
      <button class="btn" type="button" id="pw-cancel">Отмена</button>
      <button class="btn primary" type="submit" id="pw-ok">Войти</button>
    </div>
  </form>
</dialog>
<script>
(function () {
  var dlg = document.getElementById("pw"), form = document.getElementById("pw-form"), input = document.getElementById("pw-input");
  var err = document.getElementById("pw-error"), ok = document.getElementById("pw-ok"), number = null;
  document.querySelectorAll("a.pat.locked").forEach(function (a) {
    a.addEventListener("click", function (e) {
      e.preventDefault();
      number = a.dataset.number;
      document.getElementById("pw-num").textContent = number;
      input.value = ""; input.type = "password"; err.hidden = true;
      dlg.showModal();
      input.focus();
    });
  });
  document.getElementById("pw-cancel").onclick = function () { dlg.close(); };
  var eye = document.getElementById("pw-eye");
  eye.onclick = function () {
    var shown = input.type === "password";
    input.type = shown ? "text" : "password";
    eye.setAttribute("aria-pressed", String(shown));
    eye.setAttribute("aria-label", shown ? "Скрыть пароль" : "Показать пароль");
    input.focus();
  };
  form.onsubmit = async function (e) {
    e.preventDefault();
    ok.disabled = true; err.hidden = true;
    try {
      var r = await fetch("/p/" + number + "/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ password: input.value }),
      });
      var j = await r.json().catch(function () { return {}; });
      if (r.ok && j.ok) { location.href = "/p/" + number + "/"; return; }
      err.textContent = j.error || "Не удалось войти"; err.hidden = false;
      input.select();
    } finally {
      ok.disabled = false;
    }
  };
})();
</script>
</body></html>`;
}

/** Login form of a patient whose pages are behind a password. */
export function loginPage(number: string, error: string | null): string {
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>health-kite — вход</title><style>${PAGE_STYLE}
form { display:flex; flex-direction:column; gap:12px; max-width:340px; margin-top:18px; }
input[type=password] { padding:10px 12px; border-radius:8px; border:1px solid var(--border); background:var(--surface); color:var(--text); font:inherit; }
</style></head><body><main>
<a href="/" style="color:var(--accent);text-decoration:none">← Все пациенты</a>
<h1>№ ${esc(number)} 🔒</h1>
<div class="muted">Страницы этого пациента защищены паролем.</div>
${error ? `<div class="error">${esc(error)}</div>` : ""}
<form method="post" action="/p/${esc(number)}/login">
  <input type="password" name="password" placeholder="Пароль" autocomplete="current-password" autofocus required>
  <button class="btn primary" type="submit">Войти</button>
</form>
</main></body></html>`;
}

/** The app for several patients: "/" lists them by number, "/p/<number>/…" is that patient's app. */
export function createMultiApp(patients: PatientEntry[]): http.Server {
  const byNumber = new Map(patients.map((p) => [p.number, p]));
  const handlers = new Map(
    patients.map((p) => [
      p.number,
      appHandler({ resultsDir: p.results, dbPath: p.db, statePath: statePathOf(p), base: `/p/${p.number}`, locked: !!p.password, kind: p.kind, media: p.media }),
    ]),
  );
  // Logged-in browsers: random token → patient number. Kept in memory only: a restart asks for the password again.
  const sessions = new Map<string, { number: string; until: number }>();
  const SESSION_MS = 8 * 60 * 60 * 1000;
  const MAX_TRIES = 5;
  const LOCK_MS = 15 * 60 * 1000;
  /** Wrong tries per patient; `until` > now while the login is closed. */
  const failures = new Map<string, { count: number; until: number }>();
  const cookieName = (n: string) => `hk_${n}`;
  const loggedIn = (req: http.IncomingMessage, n: string) => {
    const m = new RegExp(`(?:^|;\\s*)${cookieName(n)}=([0-9a-f]{64})`).exec(req.headers.cookie ?? "");
    const s = m ? sessions.get(m[1]) : undefined;
    return !!s && s.number === n && s.until > Date.now();
  };
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const page = (code: number, body: string) => {
      res.writeHead(code, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(body);
    };
    const redirect = (location: string, cookie?: string) => {
      res.writeHead(303, { location, "cache-control": "no-store", ...(cookie ? { "set-cookie": cookie } : {}) });
      res.end();
    };
    try {
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/patients")) return page(200, patientsPage(patients.map(patientCard)));
      const m = /^\/p\/(\d{1,10})(\/.*)?$/.exec(url.pathname);
      const h = m ? handlers.get(m[1]) : undefined;
      if (!h) return page(404, "Пациент не найден");
      const n = m![1];
      if (!m![2]) {
        res.writeHead(302, { location: `/p/${n}/` });
        return void res.end();
      }
      const p = byNumber.get(n)!;
      if (p.password) {
        const sub = m![2];
        if (sub === "/logout") {
          for (const [t, s] of sessions) if (s.number === n) sessions.delete(t);
          return redirect("/", `${cookieName(n)}=; Path=/p/${n}/; HttpOnly; SameSite=Strict; Max-Age=0`);
        }
        if (sub === "/login" && req.method === "POST") {
          // The password window on the home page asks for JSON; the plain form gets pages.
          const wantsJson = (req.headers.accept ?? "").includes("application/json");
          const password = new URLSearchParams(await readBody(req, 10_000)).get("password") ?? "";
          const fail = (code: number, error: string) => {
            if (!wantsJson) return page(code, loginPage(n, error));
            res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
            res.end(JSON.stringify({ ok: false, error }));
          };
          // A 4-digit PIN has only 10 000 values: after MAX_TRIES wrong tries the login is closed for a while.
          const f = failures.get(n);
          if (f && f.until > Date.now()) {
            return fail(429, `Слишком много неверных попыток. Попробуйте через ${Math.ceil((f.until - Date.now()) / 60_000)} мин.`);
          }
          if (!checkPassword(password, p.password)) {
            await new Promise((r) => setTimeout(r, 800)); // slows down guessing
            const count = (f && f.until <= Date.now() && f.until !== 0 ? 0 : f?.count ?? 0) + 1;
            failures.set(n, { count, until: count >= MAX_TRIES ? Date.now() + LOCK_MS : 0 });
            if (count >= MAX_TRIES) return fail(429, `Неверный пароль. Вход закрыт на ${LOCK_MS / 60_000} мин.`);
            return fail(401, `Неверный пароль. Осталось попыток: ${MAX_TRIES - count}`);
          }
          failures.delete(n);
          const token = randomBytes(32).toString("hex");
          sessions.set(token, { number: n, until: Date.now() + SESSION_MS });
          const cookie = `${cookieName(n)}=${token}; Path=/p/${n}/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}`;
          if (wantsJson) {
            res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": cookie });
            return void res.end(JSON.stringify({ ok: true }));
          }
          return redirect(`/p/${n}/`, cookie);
        }
        if (!loggedIn(req, n)) {
          if (sub.startsWith("/api/")) {
            res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
            return void res.end(JSON.stringify({ error: "нужен вход по паролю" }));
          }
          return page(401, loginPage(n, null));
        }
      }
      return await h(req, res);
    } catch (e) {
      return page(500, `<pre>${esc(e instanceof Error ? e.message : String(e))}</pre>`);
    }
  });
}

// ---------- run ----------
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const arg = (name: string, def: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : def;
  };
  const port = Number(arg("port", "4173"));
  // Several patients: data/patients.json (or --patients file), unless one patient's --results/--db are given.
  const patientsFile = arg("patients", "data/patients.json");
  const multi = args.includes("--patients") || (!args.includes("--results") && !args.includes("--db") && existsSync(patientsFile));
  let server: http.Server;
  let what: string;
  if (multi) {
    const patients = loadPatients(patientsFile);
    server = createMultiApp(patients);
    what = `пациенты: ${patients.map((p) => p.number).join(", ")} (${patientsFile})`;
  } else {
    const dbPath = arg("db", "data/health-kite.db");
    const opts: AppOptions = {
      resultsDir: arg("results", "out/medical"),
      dbPath,
      statePath: arg("state", join(dirname(dbPath), "review-state.json")),
    };
    server = createApp(opts);
    what = `документы: ${opts.resultsDir}, база: ${opts.dbPath}`;
  }
  server.listen(port, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${port}/`; // the server listens on IPv4 loopback only
    console.log(`health-kite: ${url}  (${what})`);
    console.log("Остановить: Ctrl+C");
    if (!args.includes("--no-open") && process.platform === "win32") exec(`start "" "${url}"`);
  });
}
