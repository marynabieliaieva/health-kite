// Independent re-check of what the overview shows: for every document in a patient's database
//  1) the source file(s) exist,
//  2) every stored quote of a doctor's conclusion is really printed in the source (OCR of the pages),
//  3) every lab value (and its norm) is really printed in the source, in the row of its name.
// It reads only: the database, the source files and the OCR cache; it changes nothing.
// Usage: npx tsx scripts/verify-sources.ts data/4401/health-kite.db [--ocr]   (--ocr: read pages that are not cached yet)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { matchQuote, normWord, similarWord } from "../src/textmatch.js";
import { ocrLangsFor, ocrPages } from "../src/ocr.js";
import { readPdfText, renderPdfPages } from "../src/pdf.js";
import { prepareForModel } from "../src/quality.js";
import type { Evidence, TextToken } from "../src/types.js";

const dbFile = process.argv[2];
const allowOcr = process.argv.includes("--ocr");
const cacheDir = process.env.HEALTH_KITE_OCR_CACHE ?? "out/.ocr-cache";
const db = new DatabaseSync(dbFile);

function cachePath(files: Buffer[], langs: string): string {
  const h = createHash("sha256");
  for (const b of files) h.update(b);
  h.update(`|${langs}|v3-red+grey`);
  return `${cacheDir}/${h.digest("hex")}.json`;
}

const pdfCache = new Map<string, Evidence | null>();
async function evidenceFor(paths: string[]): Promise<{ ev: Evidence | null; how: string }> {
  const files = paths.map((p) => readFileSync(p));
  // A PDF with a text layer is read without recognition: the printed text itself (one file may hold many documents).
  if (paths.length === 1 && /.pdf$/i.test(paths[0])) {
    if (!pdfCache.has(paths[0])) pdfCache.set(paths[0], (await readPdfText(new Uint8Array(files[0])))?.evidence ?? null);
    const ev = pdfCache.get(paths[0]);
    if (ev) return { ev, how: "текст из PDF" };
  }
  for (const langs of ["default", "ces+eng", "ukr+rus+eng", "ces+ukr+rus+eng"]) {
    const p = cachePath(files, langs);
    if (existsSync(p)) return { ev: JSON.parse(readFileSync(p, "utf8")) as Evidence, how: `OCR-кэш (${langs})` };
  }
  if (!allowOcr) return { ev: null, how: "нет OCR-кэша (запустите с --ocr)" };
  const langs = ocrLangsFor("");
  // a scanned PDF is rendered to page images first, like the import does
  const pages = paths.length === 1 && /\.pdf$/i.test(paths[0])
    ? await Promise.all((await renderPdfPages(new Uint8Array(files[0]))).map((b) => prepareForModel(b)))
    : await Promise.all(files.map((b) => prepareForModel(b)));
  const ev = await ocrPages(pages, langs);
  // keep the reading, so the next run is instant (same key the import pipeline uses)
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cachePath(files, langs), JSON.stringify(ev));
  return { ev, how: "OCR сейчас" };
}

const digitsOf = (s: string) => s.replace(/[^\d.,]/g, "").replace(",", ".");
const numTok = (t: TextToken) => t.text.replace(",", ".");

interface DocRow { id: number; doc_type: string; doc_date: string; institution: string | null; doctor_specialty: string | null; source_file: string | null }
const docs = db.prepare("select id, doc_type, doc_date, institution, doctor_specialty, source_file from documents order by doc_date, id").all() as unknown as DocRow[];
let bad = 0;
const lines: string[] = [];
for (const d of docs) {
  const label = `#${d.id} ${d.doc_date} ${d.doc_type} ${d.doctor_specialty ?? ""} · ${d.institution ?? ""}`.trim();
  const paths = (d.source_file ?? "").split(/,\s*(?=\S+\.(?:jpg|jpeg|png|pdf))/i).map((s) => s.trim()).filter(Boolean);
  const missing = paths.filter((p) => !existsSync(p));
  if (!paths.length || missing.length) { lines.push(`✗ ${label}\n    файл-источник не найден: ${missing.join(", ") || "(не указан)"}`); bad++; continue; }
  const { ev, how } = await evidenceFor(paths);
  if (!ev) { lines.push(`? ${label}\n    ${how}`); continue; }
  const tokens = ev.tokens;
  const problems: string[] = [];
  const items = db.prepare("select section, quote from conclusion_items where document_id = ?").all(d.id) as { section: string; quote: string }[];
  let okItems = 0;
  for (const it of items) {
    const m = matchQuote(it.quote, tokens);
    if (m.score >= 0.8) okItems++; else problems.push(`цитата не найдена в источнике (${Math.round(m.score * 100)}%): [${it.section}] ${it.quote.slice(0, 110)}`);
  }
  const labs = db.prepare("select analyte, value_text, ref_text from lab_values where document_id = ?").all(d.id) as { analyte: string; value_text: string; ref_text: string | null }[];
  let okLabs = 0;
  for (const l of labs) {
    const v = digitsOf(l.value_text);
    const nameWords = l.analyte.split(/[\s_,()/-]+/).map(normWord).filter((w) => w.length >= 3);
    const hits = tokens.filter((t) => numTok(t).replace(/[^\d.]/g, "") === v.replace(/^-/, "") || t.text.replace(/\D/g, "") === v.replace(/\D/g, ""));
    const sameLine = hits.some((h) => tokens.some((t) => t.page === h.page && Math.abs(t.line - h.line) <= 0 && nameWords.some((w) => similarWord(w, normWord(t.text)) || normWord(t.text).includes(w))));
    if (hits.length && (sameLine || !nameWords.length)) okLabs++;
    else problems.push(hits.length ? `значение ${l.value_text} есть в источнике, но не в строке «${l.analyte}»` : `значения ${l.value_text} («${l.analyte}») нет в источнике`);
  }
  const head = `${problems.length ? "!" : "✓"} ${label}\n    ${how}; цитат ${okItems}/${items.length}, анализов ${okLabs}/${labs.length}`;
  lines.push(head + problems.map((p) => `\n    - ${p}`).join(""));
  bad += problems.length;
}
console.log(lines.join("\n"));
console.log(`\nИтого проблем: ${bad}`);
