// The whole recognition flow for one document (a PDF, or one or more photos = pages):
// load → quality gate → classify → type-specific extraction → verification.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { extname } from "node:path";
import { readPdfText, renderPdfPages } from "./pdf.js";
import { checkQuality, prepareForModel } from "./quality.js";
import { ocrPages } from "./ocr.js";
import { createClaudeExtractor, createClaudeRowReader, type Extractor, type PageInput, type RowReader } from "./extract.js";
import { createClaudeClassifier, type Classifier } from "./classify.js";
import { createClaudeConclusionExtractor, verifyConclusion, type ConclusionExtractor } from "./conclusion.js";
import { rereadDoubtful } from "./reread.js";
import { verify } from "./verify.js";
import type {
  Classification,
  ConclusionResult,
  DocType,
  Evidence,
  EvidenceSource,
  Extraction,
  PipelineResult,
  QualityReport,
} from "./types.js";

export class QualityError extends Error {
  constructor(public readonly reports: { file: string; report: QualityReport }[]) {
    super(reports.flatMap((r) => r.report.problems.map((p) => `${r.file}: ${p}`)).join("\n"));
  }
}

export class UnsupportedDocumentError extends Error {
  constructor(public readonly classification: Classification) {
    super(`Документ не похож на анализ или медицинское заключение: ${classification.reason}. Укажите тип вручную через --type.`);
  }
}

export interface PipelineOptions {
  /** Independent model readings to compare. 2 by default. */
  passes?: number;
  /** Process photos that failed the quality gate anyway (rows will still be verified). */
  force?: boolean;
  /** Skip classification and treat the document as this type. */
  docType?: Exclude<DocType, "other">;
  classifier?: Classifier;
  extractor?: Extractor;
  conclusionExtractor?: ConclusionExtractor;
  /** Zoomed re-reading of doubtful lab rows (photos only). Pass `false` to switch off. */
  rowReader?: RowReader | false;
  ocr?: (pages: Buffer[]) => Promise<Evidence>;
  /** Tesseract languages, e.g. "ces+eng". Default: Czech, Ukrainian, Russian, English. */
  ocrLangs?: string;
}

export type DocumentResult = PipelineResult | ConclusionResult;

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".heic", ".heif"]);

interface Loaded {
  file: string;
  source: EvidenceSource;
  input: PageInput;
  quality: QualityReport | null;
  pages: Buffer[];
  /** Started right away; OCR is slow, so it runs while the model reads. */
  evidence: Promise<Evidence>;
}

async function load(files: string[], opts: PipelineOptions): Promise<Loaded> {
  if (files.length === 1 && extname(files[0]).toLowerCase() === ".pdf") {
    const data = new Uint8Array(await readFile(files[0]));
    const text = await readPdfText(data.slice());
    if (text) {
      return { file: files[0], source: "pdf-text", input: { kind: "pdf", data }, quality: null, pages: [], evidence: Promise.resolve(text.evidence) };
    }
    // A scan: render the pages and read them like photos. No photo quality gate — a scanner
    // gives an even, flat page, and a mostly empty page would look "blurry" to the sharpness check.
    const rendered = await renderPdfPages(data.slice());
    const pages = await Promise.all(rendered.map((b) => prepareForModel(b)));
    const evidence = opts.ocr ? opts.ocr(pages) : cachedOcr([Buffer.from(data)], opts.ocrLangs, () => ocrPages(pages, opts.ocrLangs));
    evidence.catch(() => {});
    return { file: files[0], source: "ocr", input: { kind: "images", pages }, quality: null, pages, evidence };
  }

  for (const f of files) {
    if (!IMAGE_EXT.has(extname(f).toLowerCase())) throw new Error(`Неподдерживаемый формат: ${f}`);
  }
  const originals = await Promise.all(files.map((f) => readFile(f)));
  const reports = await Promise.all(originals.map((b) => checkQuality(b)));
  const bad = reports.map((report, i) => ({ file: files[i], report })).filter((r) => !r.report.ok);
  if (bad.length > 0 && !opts.force) throw new QualityError(bad);

  const pages = await Promise.all(originals.map((b) => prepareForModel(b)));
  const evidence = opts.ocr ? opts.ocr(pages) : cachedOcr(originals, opts.ocrLangs, () => ocrPages(pages, opts.ocrLangs));
  evidence.catch(() => {}); // awaited later; avoid an unhandled rejection in the meantime
  const worst = reports.reduce((a, b) => (b.sharpness < a.sharpness ? b : a));
  return { file: files.join(", "), source: "ocr", input: { kind: "images", pages }, quality: worst, pages, evidence };
}

/**
 * OCR is the slow step and is deterministic for the same file and languages, so its result can be
 * cached on disk (set HEALTH_KITE_OCR_CACHE to a folder). Useful when one file holds several documents.
 */
function cachedOcr(files: Buffer[], langs: string | undefined, run: () => Promise<Evidence>): Promise<Evidence> {
  const dir = process.env.HEALTH_KITE_OCR_CACHE;
  if (!dir) return run();
  const h = createHash("sha256");
  for (const b of files) h.update(b);
  h.update(`|${langs ?? "default"}|v3-red+grey`); // bump when OCR preprocessing changes
  const path = join(dir, `${h.digest("hex")}.json`);
  return readFile(path, "utf8")
    .then((t) => JSON.parse(t) as Evidence)
    .catch(async () => {
      const ev = await run();
      await mkdir(dir, { recursive: true });
      await writeFile(path, JSON.stringify(ev));
      return ev;
    });
}

export async function processDocument(files: string[], opts: PipelineOptions = {}): Promise<DocumentResult> {
  const passes = Math.max(1, opts.passes ?? 2);
  const doc = await load(files, opts);

  const classification: Classification = opts.docType
    ? { doc_type: opts.docType, confident: true, reason: "тип указан вручную" }
    : await (opts.classifier ?? createClaudeClassifier())(doc.input);
  if (classification.doc_type === "other") throw new UnsupportedDocumentError(classification);

  if (classification.doc_type === "lab_results") return processLab(doc, classification, passes, opts);
  return processConclusion(doc, classification, passes, opts);
}

async function processLab(doc: Loaded, classification: Classification, passes: number, opts: PipelineOptions): Promise<PipelineResult> {
  const extractor = opts.extractor ?? createClaudeExtractor();
  const extractions: Extraction[] = await Promise.all(Array.from({ length: passes }, () => extractor(doc.input)));
  const evidence = await doc.evidence;
  const { rows, documentChecks } = verify(extractions, evidence);
  if (rows.length === 0) {
    documentChecks.push({ id: "no-rows", level: "warn", message: "В документе не найдено ни одной строки с результатом — возможно, это не анализ" });
  }
  const first = extractions[0];
  const result: PipelineResult = {
    kind: "lab",
    classification,
    file: doc.file,
    source: doc.source,
    quality: doc.quality,
    patient_name: first.patient_name,
    birth_date: first.birth_date,
    lab_name: first.lab_name,
    sample_date: first.sample_date,
    rows,
    documentChecks,
    notes: [...new Set(extractions.flatMap((e) => e.notes))],
    pageImages: doc.pages,
  };
  if (doc.source === "ocr") {
    const reader = opts.rowReader === undefined ? createClaudeRowReader() : opts.rowReader;
    if (reader) await rereadDoubtful(result.rows, doc.pages, evidence, reader);
  }
  return result;
}

async function processConclusion(
  doc: Loaded,
  classification: Classification,
  passes: number,
  opts: PipelineOptions,
): Promise<ConclusionResult> {
  const extractor = opts.conclusionExtractor ?? createClaudeConclusionExtractor();
  const extractions = await Promise.all(Array.from({ length: passes }, () => extractor(doc.input, classification.doc_type)));
  const evidence = await doc.evidence;
  const { items, documentChecks } = verifyConclusion(extractions, evidence);
  if (!classification.confident) {
    documentChecks.push({ id: "type-uncertain", level: "warn", message: `Тип документа определён неуверенно: ${classification.reason}` });
  }
  const first = extractions[0];
  return {
    kind: "conclusion",
    classification,
    file: doc.file,
    source: doc.source,
    quality: doc.quality,
    patient_name: first.patient_name,
    birth_date: first.birth_date,
    document_date: first.document_date,
    institution: first.institution,
    doctor_specialty: first.doctor_specialty,
    doctor_name: first.doctor_name,
    study_type: first.study_type,
    items,
    documentChecks,
    notes: [...new Set(extractions.flatMap((e) => e.notes))],
    pageImages: doc.pages,
  };
}
