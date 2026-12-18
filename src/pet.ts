// The page of a pet (a cat): a table of the confirmed lab values (one column per date) and sections built from
// the owner's photos and videos — vomiting, attacks (coughing) and food. Media files are read from a folder; the
// section and the date come from the file name: "рвота_ночная_08_12_2026.jpg", "приступ кашля.mp4", "корм.jpg".
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import type http from "node:http";
import { extname, join } from "node:path";
import type { Store } from "./store.js";

// ---------- lab table ----------

type Group = "Кровь" | "Биохимия" | "Гормоны" | "Прочее";

/** Analytes of the cat's labs by the names printed on its forms (Laboklin, Skyla, the vet clinic's printout).
 * The units of one analyte are told apart by the unit: "Neutrofily" is a count in G/l and a share in %. */
const PET_ANALYTES: { label: string; group: Group; names: string[]; unit?: "%" | "abs" }[] = [
  { label: "Лейкоциты (WBC)", group: "Кровь", names: ["wbc", "leukocyty"] },
  { label: "Нейтрофилы, абс.", group: "Кровь", names: ["neu#", "neutrofily"], unit: "abs" },
  { label: "Нейтрофилы, %", group: "Кровь", names: ["neu%", "neutrofily"], unit: "%" },
  { label: "Гранулоциты, абс.", group: "Кровь", names: ["gran*"] },
  { label: "Гранулоциты, %", group: "Кровь", names: ["gran%"] },
  { label: "Палочкоядерные, абс.", group: "Кровь", names: ["nst#", "tycky"], unit: "abs" },
  { label: "Палочкоядерные, % от лейкоцитов", group: "Кровь", names: ["nst/wbc%", "tycky"], unit: "%" },
  { label: "Палочкоядерные, % от нейтрофилов", group: "Кровь", names: ["nst/neu%"] },
  { label: "Сегментоядерные, абс.", group: "Кровь", names: ["nsg#"] },
  { label: "Сегментоядерные, %", group: "Кровь", names: ["nsg%"] },
  { label: "Гиперсегментированные, абс.", group: "Кровь", names: ["nsh#"] },
  { label: "Гиперсегментированные, % от лейкоцитов", group: "Кровь", names: ["nsh/wbc%"] },
  { label: "Гиперсегментированные, % от нейтрофилов", group: "Кровь", names: ["nsh/neu%"] },
  { label: "Лимфоциты, абс.", group: "Кровь", names: ["lym#", "lym*", "lymfocyty"], unit: "abs" },
  { label: "Лимфоциты, %", group: "Кровь", names: ["lym%", "lm%", "lymfocyty"], unit: "%" },
  { label: "Моноциты, абс.", group: "Кровь", names: ["mon#", "monocyty"], unit: "abs" },
  { label: "Моноциты, %", group: "Кровь", names: ["mon%", "monocyty"], unit: "%" },
  { label: "Средние клетки (MID), абс.", group: "Кровь", names: ["mid*"] },
  { label: "Средние клетки (MID), %", group: "Кровь", names: ["mid%"] },
  { label: "Эозинофилы, абс.", group: "Кровь", names: ["eos#", "eozinofily"], unit: "abs" },
  { label: "Эозинофилы, %", group: "Кровь", names: ["eos%", "eozinofily"], unit: "%" },
  { label: "Базофилы, абс.", group: "Кровь", names: ["bas#", "bazofily"], unit: "abs" },
  { label: "Базофилы, %", group: "Кровь", names: ["bas%", "bazofily"], unit: "%" },
  { label: "Эритроциты (RBC)", group: "Кровь", names: ["rbc", "erytrocyty"] },
  { label: "Гемоглобин (HGB)", group: "Кровь", names: ["hgb", "hemoglobin"] },
  { label: "Гематокрит (HCT)", group: "Кровь", names: ["hct", "hematokrit"] },
  { label: "MCV", group: "Кровь", names: ["mcv"] },
  { label: "MCH", group: "Кровь", names: ["mch"] },
  { label: "MCHC", group: "Кровь", names: ["mchc"] },
  { label: "RDW-CV", group: "Кровь", names: ["rdw-cv", "rdw_cv"] },
  { label: "RDW-SD", group: "Кровь", names: ["rdw-sd", "rdw_sd"] },
  { label: "HDW-CV", group: "Кровь", names: ["hdw-cv"] },
  { label: "Ретикулоциты, абс.", group: "Кровь", names: ["ret#", "retikulocyty"] },
  { label: "Ретикулоциты, %", group: "Кровь", names: ["ret%"] },
  { label: "Гемоглобин ретикулоцитов (CHr)", group: "Кровь", names: ["chr"] },
  { label: "ETG, абс.", group: "Кровь", names: ["etg#"] },
  { label: "ETG, %", group: "Кровь", names: ["etg%"] },
  { label: "Сфероциты, абс.", group: "Кровь", names: ["sph#"] },
  { label: "Сфероциты, %", group: "Кровь", names: ["sph%"] },
  { label: "Тромбоциты (PLT)", group: "Кровь", names: ["plt", "trombocyty"] },
  { label: "MPV", group: "Кровь", names: ["mpv"] },
  { label: "PDW", group: "Кровь", names: ["pdw"] },
  { label: "Тромбокрит (PCT)", group: "Кровь", names: ["pct"] },
  { label: "Агрегаты тромбоцитов (APLT#)", group: "Кровь", names: ["aplt#"] },
  { label: "P-LCC", group: "Кровь", names: ["p-lcc", "p_lcc"] },
  { label: "P-LCR", group: "Кровь", names: ["p-lcr", "p_lcr"] },
  { label: "Альбумин", group: "Биохимия", names: ["alb", "albumin"] },
  { label: "Общий белок", group: "Биохимия", names: ["tp", "celkova bilkovina"] },
  { label: "Глобулины", group: "Биохимия", names: ["glob", "globuliny"] },
  { label: "Альбумин / глобулины", group: "Биохимия", names: ["a/g", "a/g pomer"] },
  { label: "Глюкоза", group: "Биохимия", names: ["glu", "glukoza"] },
  { label: "Фруктозамин", group: "Биохимия", names: ["fruktozamin"] },
  { label: "Холестерин", group: "Биохимия", names: ["chol"] },
  { label: "ALP (щелочная фосфатаза)", group: "Биохимия", names: ["alp"] },
  { label: "ALT", group: "Биохимия", names: ["alt"] },
  { label: "AST", group: "Биохимия", names: ["ast"] },
  { label: "GGT", group: "Биохимия", names: ["ggt"] },
  { label: "GLDH", group: "Биохимия", names: ["gldh"] },
  { label: "CK (креатинкиназа)", group: "Биохимия", names: ["ck"] },
  { label: "Билирубин общий", group: "Биохимия", names: ["tbil", "bilirubin celkovy"] },
  { label: "Амилаза", group: "Биохимия", names: ["amy"] },
  { label: "Липаза", group: "Биохимия", names: ["lipa", "lipaza"] },
  { label: "Азот мочевины (BUN)", group: "Биохимия", names: ["bun"] },
  { label: "Мочевина", group: "Биохимия", names: ["urea", "mocovina"] },
  { label: "Креатинин", group: "Биохимия", names: ["crea", "kreatinin"] },
  { label: "BUN / креатинин", group: "Биохимия", names: ["b/c"] },
  { label: "SDMA", group: "Биохимия", names: ["sdma"] },
  { label: "Кальций", group: "Биохимия", names: ["ca", "vapnik"] },
  { label: "Кальций скорректированный", group: "Биохимия", names: ["c-ca"] },
  { label: "Фосфор", group: "Биохимия", names: ["phos", "fosfor"] },
  { label: "Натрий", group: "Биохимия", names: ["na", "sodik"] },
  { label: "Калий", group: "Биохимия", names: ["k", "draslik"] },
  { label: "Железо", group: "Биохимия", names: ["fe", "zelezo"] },
  { label: "T4 общий (тироксин)", group: "Гормоны", names: ["tt4", "t4 (bazalni hladina)", "t4"] },
  { label: "Индекс липемии", group: "Прочее", names: ["lipaemia index"] },
  { label: "Индекс гемолиза", group: "Прочее", names: ["haemolysis index"] },
];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/^#/, "").replace(/\s+/g, " ").trim();

/** Row of the cat's lab table for a printed name and unit; null for a name the table does not know. */
export function petAnalyte(name: string, unit: string | null): { label: string; group: Group } | null {
  const n = fold(name);
  const pct = (unit ?? "").trim() === "%";
  for (const a of PET_ANALYTES) {
    if (!a.names.includes(n)) continue;
    if (a.unit === "%" && !pct) continue;
    if (a.unit === "abs" && pct) continue;
    return { label: a.label, group: a.group };
  }
  return null;
}

export interface PetLabCell { value_text: string; unit: string | null; ref_text: string | null; out: "low" | "high" | null; name: string }
export interface PetLabRow { label: string; group: Group; unit: string | null; cells: Record<string, PetLabCell> }
export interface PetLabs { dates: string[]; rows: PetLabRow[] }

export function petLabs(store: Store, patientId: number): PetLabs {
  const values = store.allLabValues(patientId);
  const dates = [...new Set(values.map((v) => v.doc_date))].sort();
  const rows = new Map<string, PetLabRow>();
  const order = (label: string) => {
    const i = PET_ANALYTES.findIndex((a) => a.label === label);
    return i < 0 ? PET_ANALYTES.length : i;
  };
  for (const v of values) {
    const known = petAnalyte(v.analyte, v.unit);
    const label = known?.label ?? v.analyte;
    const row = rows.get(label) ?? { label, group: known?.group ?? "Прочее", unit: null, cells: {} };
    rows.set(label, row);
    const out = v.flag_by_hand ?? (v.value === null ? null
      : v.ref_low !== null && v.value < v.ref_low ? "low"
      : v.ref_high !== null && v.value > v.ref_high ? "high" : null);
    // The same analyte twice on one date (two forms): the first stays.
    if (!row.cells[v.doc_date]) row.cells[v.doc_date] = { value_text: v.value_text, unit: v.unit, ref_text: v.ref_text, out, name: v.analyte };
  }
  const groups: Group[] = ["Кровь", "Биохимия", "Гормоны", "Прочее"];
  const list = [...rows.values()];
  for (const r of list) {
    const units = new Set(Object.values(r.cells).map((c) => (c.unit ?? "").toLowerCase()));
    r.unit = units.size === 1 ? Object.values(r.cells)[0].unit : null;
  }
  list.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || order(a.label) - order(b.label) || a.label.localeCompare(b.label));
  return { dates, rows: list };
}

// ---------- media ----------

export type MediaSection = "vomit" | "attack" | "food";
export interface PetMedia { file: string; section: MediaSection; kind: "photo" | "video"; date: string | null; caption: string }

const PHOTO = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic"]);
const VIDEO = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const SECTIONS: [MediaSection, RegExp][] = [
  ["vomit", /^рвот/i],
  ["attack", /^присту/i],
  ["food", /^корм/i],
];

/** Date in a file name: 08_12_2026, 22_09_26, 16.12.2026, 2026-12-16. */
export function dateInName(name: string): { date: string; rest: string } | null {
  let m = /(\d{4})[-_.](\d{1,2})[-_.](\d{1,2})/.exec(name);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else {
    m = /(\d{1,2})[-_.](\d{1,2})[-_.](\d{4}|\d{2})(?!\d)/.exec(name);
    if (!m) return null;
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += 2000;
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { date, rest: name.slice(0, m.index) + name.slice(m.index + m[0].length) };
}

export function petMedia(dir: string | undefined): PetMedia[] {
  if (!dir || !existsSync(dir)) return [];
  const out: PetMedia[] = [];
  for (const file of readdirSync(dir)) {
    const ext = extname(file).toLowerCase();
    const kind = PHOTO.has(ext) ? "photo" : VIDEO.has(ext) ? "video" : null;
    if (!kind) continue;
    const base = file.slice(0, file.length - ext.length);
    const sec = SECTIONS.find(([, re]) => re.test(base.trim()));
    if (!sec) continue;
    const found = dateInName(base);
    // "рвота_шерсть16_12_2026" → "рвота шерсть"
    const caption = (found ? found.rest : base).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    out.push({ file, section: sec[0], kind, date: found?.date ?? null, caption });
  }
  // Newest first; files without a date at the end; a photo before a video of the same day.
  return out.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.kind.localeCompare(b.kind) || a.file.localeCompare(b.file));
}

const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".heic": "image/heic",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
};

/** Sends one media file of the folder; videos need byte ranges to seek. Only files petMedia lists are served. */
export function sendMedia(dir: string | undefined, name: string, req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const item = petMedia(dir).find((m) => m.file === name);
  if (!dir || !item) return false;
  const path = join(dir, item.file);
  const size = statSync(path).size;
  const type = TYPES[extname(item.file).toLowerCase()] ?? "application/octet-stream";
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end) {
      res.writeHead(416, { "content-range": `bytes */${size}` });
      res.end();
      return true;
    }
    res.writeHead(206, { "content-type": type, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "cache-control": "private, max-age=3600" });
    createReadStream(path, { start, end }).pipe(res);
    return true;
  }
  res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", "cache-control": "private, max-age=3600" });
  createReadStream(path).pipe(res);
  return true;
}

// ---------- page ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (iso: string | null) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "дата не указана");

export interface PetPageOptions {
  /** "Кот, 12 лет" */
  who: string;
  labs: PetLabs;
  media: PetMedia[];
  /** URL prefix of the patient's pages ("/p/0001"). */
  base: string;
  /** Top bar with links (all patients, documents to check). */
  nav: string;
}

function mediaHtml(items: PetMedia[], base: string, byDate: boolean): string {
  if (!items.length) return '<div class="muted">Пока нет файлов.</div>';
  const one = (m: PetMedia) => {
    const src = `${base}/media/${encodeURIComponent(m.file)}`;
    const body = m.kind === "video"
      ? `<video controls preload="metadata" src="${src}"></video>`
      : `<a href="${src}" target="_blank" rel="noopener"><img loading="lazy" src="${src}" alt="${esc(m.caption || m.file)}"></a>`;
    return `<figure>${body}${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ""}</figure>`;
  };
  if (!byDate) return `<div class="media">${items.map(one).join("")}</div>`;
  const days = new Map<string, PetMedia[]>();
  for (const m of items) days.set(m.date ?? "", [...(days.get(m.date ?? "") ?? []), m]);
  return [...days].map(([d, list]) => `<div class="day"><h3>${esc(fmt(d || null))}</h3><div class="media">${list.map(one).join("")}</div></div>`).join("");
}

function labsHtml(labs: PetLabs): string {
  if (!labs.rows.length) return '<div class="muted">Подтверждённых анализов пока нет. Проверьте документы — и значения появятся здесь.</div>';
  const head = `<tr><th>Показатель</th><th>Ед.</th>${labs.dates.map((d) => `<th class="num">${fmt(d)}</th>`).join("")}</tr>`;
  let group = "";
  const body = labs.rows.map((r) => {
    const g = r.group !== group ? `<tr class="group"><td colspan="${labs.dates.length + 2}">${esc(r.group)}</td></tr>` : "";
    group = r.group;
    const cells = labs.dates.map((d) => {
      const c = r.cells[d];
      if (!c) return '<td class="num empty">—</td>';
      const arrow = c.out === "high" ? " ▲" : c.out === "low" ? " ▼" : "";
      const title = `${c.name}${c.ref_text ? ` · норма ${c.ref_text}` : ""}${c.unit ? ` ${c.unit}` : ""}`;
      return `<td class="num${c.out ? " out" : ""}" title="${esc(title)}">${esc(c.value_text)}${arrow}${r.unit === null && c.unit ? `<span class="u"> ${esc(c.unit)}</span>` : ""}${c.ref_text ? `<span class="ref">${esc(c.ref_text)}</span>` : ""}</td>`;
    }).join("");
    return `${g}<tr><td>${esc(r.label)}</td><td class="muted">${esc(r.unit ?? "")}</td>${cells}</tr>`;
  }).join("");
  return `<div class="tablewrap"><table class="labs"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

export function petPage(o: PetPageOptions): string {
  const by = (s: MediaSection) => o.media.filter((m) => m.section === s);
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>health-kite — ${esc(o.who)}</title><style>
:root { color-scheme: dark; --page:#0b0b0b; --surface:#191919; --text:#efefef; --muted:#9c9c9c; --border:rgba(255,255,255,.10); --accent:#338ced; --bad:#ff7a6b; }
* { box-sizing: border-box; }
body { margin:0; background:var(--page); color:var(--text); font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
main { max-width: 1200px; margin: 0 auto; padding: 24px 20px 60px; }
h1 { font-size: 26px; margin: 0 0 4px; } h2 { font-size: 20px; margin: 34px 0 12px; } h3 { font-size: 15px; margin: 18px 0 8px; color: var(--muted); font-weight: 600; }
.muted { color: var(--muted); }
nav a { color: var(--accent); text-decoration: none; }
.tablewrap { overflow-x: auto; border:1px solid var(--border); border-radius:10px; background:var(--surface); }
table.labs { border-collapse: collapse; width: 100%; font-size: 14px; }
.labs th, .labs td { padding: 6px 12px; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; vertical-align: top; }
.labs th { position: sticky; top: 0; background: var(--surface); color: var(--muted); font-weight: 600; }
.labs td:first-child { position: sticky; left: 0; background: var(--surface); }
.labs .num { text-align: right; font-variant-numeric: tabular-nums; }
.labs .out { color: var(--bad); font-weight: 600; }
.labs .empty { color: #555; }
.labs .u { color: var(--muted); font-weight: 400; font-size: 12px; }
.labs .ref { display: block; color: var(--muted); font-weight: 400; font-size: 11px; }
.labs tr.group td { background: #222; font-weight: 700; color: var(--text); position: static; }
.media { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
figure { margin: 0; background: var(--surface); border:1px solid var(--border); border-radius: 10px; overflow: hidden; }
figure img, figure video { display: block; width: 100%; height: 260px; object-fit: cover; background: #000; }
figure video { object-fit: contain; }
figcaption { padding: 6px 10px; font-size: 13px; color: var(--muted); }
</style></head><body>${o.nav}<main>
<h1>${esc(o.who)}</h1>
<h2>Анализы</h2>
${labsHtml(o.labs)}
<h2>Рвота</h2>
${mediaHtml(by("vomit"), o.base, true)}
<h2>Приступы</h2>
${mediaHtml(by("attack"), o.base, true)}
<h2>Корм</h2>
${mediaHtml(by("food"), o.base, false)}
</main></body></html>`;
}
