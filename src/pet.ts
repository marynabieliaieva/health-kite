// The page of a pet (a cat): a table of the confirmed lab values (one column per date) and sections built from
// the owner's photos and videos — vomiting, attacks (coughing) and food. Media files are read from a folder; the
// section and the date come from the file name: "рвота_ночная_08_12_2026.jpg", "приступ кашля.mp4", "корм.jpg".
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type http from "node:http";
import { extname, join } from "node:path";
import { ageOn, yearsWord, yearsWordCs } from "./dashboard.js";
import { ZOOM_EARLY, ZOOM_SNIPPET } from "./site.js";
import type { ItemRow, Store } from "./store.js";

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
/** A static text with its Czech version: the page script swaps them by the chosen language. */
const t = (ru: string, cs: string) => `<span data-cs="${esc(cs)}">${esc(ru)}</span>`;

/** "Обзор: что видно по всем данным": written by Claude from the pet's data, kept next to its database. */
export interface PetOverview {
  /** ISO date the overview was written. */
  written: string;
  sections: { title: { ru: string; cs: string }; items: { ru: string; cs: string }[] }[];
}

export function loadOverview(path: string | undefined): PetOverview | null {
  if (!path || !existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as PetOverview;
}

export interface PetPageOptions {
  /** "Кот Busja, 12 лет" */
  who: string;
  whoCs: string;
  labs: PetLabs;
  /** Vet notes: quotes of the confirmed conclusions. */
  notes?: ItemRow[];
  /** Russian translations of quotes (quote → text). */
  ru?: Record<string, string>;
  overview?: PetOverview | null;
  media: PetMedia[];
  /** URL prefix of the patient's pages ("/p/0001"). */
  base: string;
  /** Top bar with links (all patients, documents to check). */
  nav: string;
  /** For the static site: files are put into the page as data: URLs (the page is encrypted as a whole). */
  embed?: string;
}

/** Czech words for the words owners use in file names ("рвота_ночная", "приступ кашля"); others stay as they are. */
const CAPTION_CS: Record<string, string> = {
  "рвота": "zvracení", "шерсть": "chlupy", "шерстью": "s chlupy", "ночная": "noční", "ночью": "v noci", "утром": "ráno", "вечером": "večer",
  "приступ": "záchvat", "кашля": "kašle", "кашель": "kašel", "чихание": "kýchání", "корм": "krmivo", "сухой": "suché", "влажный": "vlhké",
  "еда": "jídlo", "с": "s", "и": "a", "после": "po", "еды": "jídle", "кровь": "krev", "кровью": "s krví", "пена": "pěna", "желчь": "žluč", "трава": "tráva",
};
export const captionCs = (caption: string) => caption.split(" ").map((w) => CAPTION_CS[w.toLowerCase()] ?? w).join(" ");

const dateHtml = (iso: string | null) => (iso ? fmt(iso) : t("дата не указана", "datum neuvedeno"));

function mediaHtml(items: PetMedia[], base: string, byDate: boolean, embed?: string): string {
  if (!items.length) return `<div class="muted">${t("Пока нет файлов.", "Zatím žádné soubory.")}</div>`;
  const one = (m: PetMedia) => {
    const src = embed
      ? `data:${TYPES[extname(m.file).toLowerCase()] ?? "application/octet-stream"};base64,${readFileSync(join(embed, m.file)).toString("base64")}`
      : `${base}/media/${encodeURIComponent(m.file)}`;
    const img = `<img loading="lazy" src="${src}" alt="${esc(m.caption || m.file)}" data-cs-alt="${esc(captionCs(m.caption || m.file))}">`;
    // A data: URL cannot be opened in a new tab: on the site a click shows the photo full size in place.
    const body = m.kind === "video"
      ? `<video controls playsinline preload="metadata" src="${src}"></video>`
      : embed ? `<button type="button" class="zoom">${img}</button>` : `<a href="${src}" target="_blank" rel="noopener">${img}</a>`;
    return `<figure>${body}${m.caption ? `<figcaption>${t(m.caption, captionCs(m.caption))}</figcaption>` : ""}</figure>`;
  };
  if (!byDate) return `<div class="media">${items.map(one).join("")}</div>`;
  const days = new Map<string, PetMedia[]>();
  for (const m of items) days.set(m.date ?? "", [...(days.get(m.date ?? "") ?? []), m]);
  return [...days].map(([d, list]) => `<div class="day"><h3>${dateHtml(d || null)}</h3><div class="media">${list.map(one).join("")}</div></div>`).join("");
}

const GROUP_CS: Record<string, string> = { "Кровь": "Krev", "Биохимия": "Biochemie", "Гормоны": "Hormony", "Прочее": "Ostatní" };

function labsHtml(labs: PetLabs): string {
  if (!labs.rows.length) return `<div class="muted">${t("Подтверждённых анализов пока нет.", "Zatím žádné potvrzené výsledky.")}</div>`;
  const head = `<tr><th>${t("Показатель", "Parametr")}</th><th>${t("Ед.", "Jedn.")}</th>${labs.dates.map((d) => `<th class="num">${fmt(d)}</th>`).join("")}</tr>`;
  let group = "";
  const body = labs.rows.map((r) => {
    const g = r.group !== group ? `<tr class="group"><td colspan="${labs.dates.length + 2}">${t(r.group, GROUP_CS[r.group] ?? r.group)}</td></tr>` : "";
    group = r.group;
    // In Czech the row is named as the latest form prints it.
    const printed = labs.dates.map((d) => r.cells[d]?.name).filter(Boolean).pop() ?? r.label;
    const cells = labs.dates.map((d) => {
      const c = r.cells[d];
      if (!c) return '<td class="num empty">—</td>';
      const arrow = c.out === "high" ? " ▲" : c.out === "low" ? " ▼" : "";
      const title = `${c.name}${c.ref_text ? ` · ${c.ref_text}` : ""}${c.unit ? ` ${c.unit}` : ""}`;
      return `<td class="num${c.out ? ` out ${c.out}` : ""}" title="${esc(title)}">${esc(c.value_text)}${arrow}${r.unit === null && c.unit ? `<span class="u"> ${esc(c.unit)}</span>` : ""}${c.ref_text ? `<span class="ref">${esc(c.ref_text)}</span>` : ""}</td>`;
    }).join("");
    return `${g}<tr><td>${t(r.label, printed)}</td><td class="muted">${esc(r.unit ?? "")}</td>${cells}</tr>`;
  }).join("");
  return `<div class="tablewrap"><table class="labs"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

const NOTE_SECTIONS: [string, string, string][] = [
  ["complaint", "Жалобы", "Obtíže"], ["anamnesis", "Анамнез", "Anamnéza"], ["finding", "Осмотр", "Vyšetření"],
  ["conclusion", "Заключение", "Závěr"], ["diagnosis", "Диагноз", "Diagnóza"], ["medication", "Препараты", "Léky"],
  ["recommendation", "Рекомендации", "Doporučení"],
];

function notesHtml(items: ItemRow[], ru: Record<string, string>): string {
  if (!items.length) return `<div class="muted">${t("Подтверждённых заключений пока нет.", "Zatím žádné potvrzené zprávy.")}</div>`;
  const docs = new Map<number, ItemRow[]>();
  for (const it of items) docs.set(it.document_id, [...(docs.get(it.document_id) ?? []), it]);
  return [...docs.values()]
    .sort((a, b) => b[0].doc_date.localeCompare(a[0].doc_date))
    .map((list) => {
      const d = list[0];
      const who = [d.institution, d.doctor_name].filter(Boolean).join(" · ");
      const secs = NOTE_SECTIONS.filter(([s]) => list.some((x) => x.section === s)).map(([s, sru, scs]) => `<div class="sec"><div class="sname">${t(sru, scs)}</div><ul>${
        // Russian: the translation with the original under it; Czech: the original only.
        list.filter((x) => x.section === s).map((x) => `<li>${ru[x.quote] ? `<span class="ru-only">${esc(ru[x.quote])}</span>` : ""}<span class="${ru[x.quote] ? "orig" : ""}">${esc(x.quote)}</span></li>`).join("")
      }</ul></div>`).join("");
      return `<div class="note"><h3>${fmt(d.doc_date)}${who ? ` · <span class="muted">${esc(who)}</span>` : ""}</h3>${secs}</div>`;
    }).join("");
}

function overviewHtml(o: PetOverview | null | undefined): string {
  if (!o) return `<div class="muted">${t("Обзора пока нет.", "Přehled zatím není.")}</div>`;
  return `<div class="note warn">${t(
    "Экспериментальный раздел: текст написан программой (Claude) по данным со страницы и может ошибаться. Проверяйте по документам и обсуждайте с ветеринаром.",
    "Experimentální oddíl: text napsal program (Claude) z údajů na této stránce a může se mýlit. Ověřujte podle dokumentů a proberte s veterinářem.",
  )} ${t("Написан", "Napsáno")} ${fmt(o.written)}.</div>${o.sections.map((s) => `<div class="note"><h3>${t(s.title.ru, s.title.cs)}</h3><ul>${
    s.items.map((i) => `<li>${t(i.ru, i.cs)}</li>`).join("")
  }</ul></div>`).join("")}`;
}

/** A section that folds like the overview's: the title with a button, a "fold" button at its end; remembered per device. */
const section = (id: string, ru: string, cs: string, body: string, badge = "") => `<details class="sec" id="${id}" data-key="health-kite-pet-sec:${id}">
<summary><h2>${t(ru, cs)}${badge}</h2><span class="sectg" aria-hidden="true"><span class="o">${t("Свернуть", "Sbalit")}</span><span class="c">${t("Развернуть", "Rozbalit")}</span></span></summary>
${body}
<div class="secend"><button type="button" class="secclose">${t("Свернуть секцию ↑", "Sbalit oddíl ↑")}</button></div>
</details>`;

export function petPage(o: PetPageOptions): string {
  const by = (s: MediaSection) => o.media.filter((m) => m.section === s);
  const exp = ` <span class="badge">${t("экспериментально", "experimentální")}</span>`;
  return `<!DOCTYPE html><html lang="ru" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title data-ru="health-kite — ${esc(o.who)}" data-cs-title="health-kite — ${esc(o.whoCs)}">health-kite — ${esc(o.who)}</title>
<script>
  // The same choices as on the other pages: theme and language are remembered on this device.
  try { var th = localStorage.getItem("health-kite-theme"); if (th === "light" || th === "dark") document.documentElement.setAttribute("data-theme", th); } catch (e) {}
</script>
${o.embed ? "" : ZOOM_EARLY}<style>
:root { color-scheme: dark; --page:#0b0b0b; --surface:#191919; --band:#222; --text:#efefef; --muted:#9c9c9c; --border:rgba(255,255,255,.10); --accent:#338ced; --high:#ff5a4e; --low:#4ea1ff; --warn-bg:#3a2f10; }
:root[data-theme="light"] { color-scheme: light; --page:#f9f9f9; --surface:#ffffff; --band:#efefef; --text:#191919; --muted:#666; --border:rgba(11,11,11,.12); --accent:#257de0; --high:#dc3c3d; --low:#1f6fd1; --warn-bg:#fff4d6; }
* { box-sizing: border-box; }
body { margin:0; background:var(--page); color:var(--text); font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
main { max-width: 1200px; margin: 0 auto; padding: 24px 20px 60px; }
h1 { font-size: 26px; margin: 0 0 8px; } h2 { font-size: 20px; margin: 0; } h3 { font-size: 15px; margin: 18px 0 8px; color: var(--muted); font-weight: 600; }
.muted { color: var(--muted); }
nav a { color: var(--accent); text-decoration: none; }
.bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 4px 0 8px; }
.bar button, .secclose { font: inherit; font-size: 14px; min-height: 36px; padding: 0 14px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer; }
.langsw { display: inline-flex; } .langsw button { border-radius: 0; font-size: 13px; color: var(--muted); }
.langsw button:first-child { border-radius: 999px 0 0 999px; } .langsw button:last-child { border-radius: 0 999px 999px 0; border-left: 0; }
.langsw button.on { color: var(--text); background: var(--band); }
details.sec > summary { list-style: none; display: flex; align-items: center; gap: 10px; min-height: 48px; margin: 22px 0 10px; border-bottom: 1px solid var(--border); cursor: pointer; user-select: none; }
details.sec > summary::-webkit-details-marker { display: none; }
details.sec > summary h2 { flex: 1; padding: 8px 0; }
.sectg { flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: 120px; min-height: 40px; padding: 0 16px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); font-size: 14px; font-weight: 600; }
.sectg::after { content: "▾"; margin-left: 8px; font-size: 13px; } details.sec[open] > summary .sectg::after { content: "▴"; }
details.sec > summary:hover .sectg { border-color: var(--accent); }
.sectg .o { display: none; } details.sec[open] > summary .sectg .o { display: inline; } details.sec[open] > summary .sectg .c { display: none; }
.secend { display: flex; justify-content: center; margin: 14px 0 6px; }
.badge { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--warn-bg); color: var(--text); vertical-align: middle; }
.tablewrap { overflow-x: auto; border:1px solid var(--border); border-radius:10px; background:var(--surface); }
table.labs { border-collapse: collapse; width: 100%; font-size: 14px; }
.labs th, .labs td { padding: 6px 12px; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; vertical-align: top; }
.labs th { position: sticky; top: 0; background: var(--surface); color: var(--muted); font-weight: 600; }
.labs td:first-child { position: sticky; left: 0; background: var(--surface); }
.labs .num { text-align: right; font-variant-numeric: tabular-nums; }
.labs .out { font-weight: 600; }
.labs .out.high { color: var(--high); }
.labs .out.low { color: var(--low); }
.labs .empty { color: var(--muted); opacity: .6; }
.labs .u { color: var(--muted); font-weight: 400; font-size: 12px; }
.labs .ref { display: block; color: var(--muted); font-weight: 400; font-size: 11px; }
.labs tr.group td { background: var(--band); font-weight: 700; color: var(--text); position: static; }
.media { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
figure { margin: 0; background: var(--surface); border:1px solid var(--border); border-radius: 10px; overflow: hidden; }
figure img, figure video { display: block; width: 100%; height: 260px; object-fit: cover; background: #000; }
figure video { object-fit: contain; }
figcaption { padding: 6px 10px; font-size: 13px; color: var(--muted); }
.note { background: var(--surface); border:1px solid var(--border); border-radius: 10px; padding: 4px 16px 10px; margin-bottom: 12px; }
.note.warn { background: var(--warn-bg); padding: 10px 16px; font-size: 14px; }
.note h3 { color: var(--text); }
.note .sec { margin: 6px 0; }
.note .sname { color: var(--muted); font-size: 13px; font-weight: 600; }
.note ul { margin: 2px 0 0; padding-left: 20px; } .note li { margin: 3px 0; }
.note .orig { display: block; color: var(--muted); font-size: 12px; }
html[lang="cs"] .ru-only { display: none; } html[lang="cs"] .note .orig { display: inline; color: inherit; font-size: inherit; }
button.zoom { display: block; width: 100%; padding: 0; border: 0; background: none; cursor: zoom-in; }
#big { position: fixed; inset: 0; z-index: 9000; background: rgba(0,0,0,.92); display: flex; align-items: center; justify-content: center; cursor: zoom-out; }
#big[hidden] { display: none; }
#big img { max-width: 100%; max-height: 100%; object-fit: contain; }
</style></head><body>${o.nav}<main>
<h1>${t(o.who, o.whoCs)}</h1>
<div class="bar">
  <button type="button" id="foldall">${t("Свернуть всё", "Sbalit vše")}</button>
  <button type="button" id="openall">${t("Развернуть всё", "Rozbalit vše")}</button>
  <button type="button" id="theme">${t("Тема", "Motiv")}</button>
  <span class="langsw"><button type="button" data-l="ru">Русский</button><button type="button" data-l="cs">Čeština</button></span>
</div>
${section("labs", "Анализы", "Rozbor krve", labsHtml(o.labs))}
${o.notes?.length ? section("notes", "Заключения врачей", "Zprávy veterinářů", notesHtml(o.notes, o.ru ?? {})) : ""}
${section("vomit", "Рвота", "Zvracení", mediaHtml(by("vomit"), o.base, true, o.embed))}
${section("attack", "Приступы", "Záchvaty", mediaHtml(by("attack"), o.base, true, o.embed))}
${section("food", "Корм", "Krmivo", mediaHtml(by("food"), o.base, false, o.embed))}
${section("overview", "Обзор: что видно по всем данным", "Přehled: co je vidět ze všech dat", overviewHtml(o.overview), exp)}
</main><div id="big" hidden></div><script>
(function () {
  var html = document.documentElement;
  // Sections: folded by default, unfolded where they were unfolded on this device before.
  var secs = Array.prototype.slice.call(document.querySelectorAll("details.sec"));
  secs.forEach(function (d) {
    try { d.open = localStorage.getItem(d.dataset.key) === "1"; } catch (e) {}
    d.addEventListener("toggle", function () { try { localStorage.setItem(d.dataset.key, d.open ? "1" : "0"); } catch (e) {} });
    d.querySelector(".secclose").onclick = function () { d.open = false; if (d.getBoundingClientRect().top < 0) d.scrollIntoView({ block: "start" }); };
  });
  document.getElementById("foldall").onclick = function () { secs.forEach(function (d) { d.open = false; }); };
  document.getElementById("openall").onclick = function () { secs.forEach(function (d) { d.open = true; }); };
  document.getElementById("theme").onclick = function () {
    var next = html.getAttribute("data-theme") === "dark" ? "light" : "dark";
    html.setAttribute("data-theme", next);
    try { localStorage.setItem("health-kite-theme", next); } catch (e) {}
  };
  // Language: texts with data-cs switch, the Russian original is kept in data-ru.
  function lang(l) {
    html.lang = l;
    document.querySelectorAll("[data-cs]").forEach(function (e) {
      if (e.getAttribute("data-ru") === null) e.setAttribute("data-ru", e.textContent);
      e.textContent = l === "cs" ? e.getAttribute("data-cs") : e.getAttribute("data-ru");
    });
    // attributes: alt of photos, aria-label of the size buttons; and the tab title
    [["data-cs-alt", "alt"], ["data-cs-aria", "aria-label"]].forEach(function (a) {
      document.querySelectorAll("[" + a[0] + "]").forEach(function (e) {
        if (e.getAttribute("data-ru-" + a[1]) === null) e.setAttribute("data-ru-" + a[1], e.getAttribute(a[1]) || "");
        e.setAttribute(a[1], l === "cs" ? e.getAttribute(a[0]) : e.getAttribute("data-ru-" + a[1]));
      });
    });
    var tt = document.querySelector("title");
    document.title = l === "cs" ? tt.getAttribute("data-cs-title") : tt.getAttribute("data-ru");
    document.querySelectorAll(".langsw button").forEach(function (b) { b.classList.toggle("on", b.dataset.l === l); b.setAttribute("aria-pressed", String(b.dataset.l === l)); });
  }
  var cur = "ru"; try { if (localStorage.getItem("health-kite-lang") === "cs") cur = "cs"; } catch (e) {}
  lang(cur);
  document.querySelectorAll(".langsw button").forEach(function (b) {
    b.onclick = function () { try { localStorage.setItem("health-kite-lang", b.dataset.l); } catch (e) {} lang(b.dataset.l); };
  });
  // Photos embedded in the page open full size in place.
  var big = document.getElementById("big");
  document.querySelectorAll("button.zoom").forEach(function (b) {
    b.onclick = function () { big.innerHTML = ""; big.appendChild(b.querySelector("img").cloneNode()); big.hidden = false; };
  });
  big.onclick = function () { big.hidden = true; };
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") big.hidden = true; });
})();
</script>${o.embed ? "" : ZOOM_SNIPPET}</body></html>`;
}

/** The pet's page from its database (may be absent: no lab confirmed yet), its media folder and its overview file. */
export function petPageFor(store: Store | null, o: { media?: string; overview?: string; base: string; nav: string; embed?: boolean }): string {
  const pt = store?.listPatients()[0];
  const labs = store && pt ? petLabs(store, pt.id) : { dates: [], rows: [] };
  const age = pt ? ageOn(pt.birth_date, new Date().toISOString().slice(0, 10)) : null;
  const notes = store && pt ? store.items(pt.id) : [];
  const name = pt?.full_name ? ` ${pt.full_name}` : "";
  return petPage({
    who: `Кот${name}${age === null ? "" : `, ${yearsWord(age)}`}`,
    whoCs: `Kocour${name}${age === null ? "" : `, ${yearsWordCs(age)}`}`,
    labs, notes, ru: store?.translations("ru") ?? {}, overview: loadOverview(o.overview),
    media: petMedia(o.media), base: o.base, nav: o.nav,
    embed: o.embed ? o.media : undefined,
  });
}
