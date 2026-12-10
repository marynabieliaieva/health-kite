// "Bring your own reading": a reading of the document prepared elsewhere (another model, a person,
// a test fixture) is loaded from a JSON file instead of calling Claude. Everything after that —
// grounding every value in OCR/PDF text, sanity checks, the review report — runs exactly the same.
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { ConclusionSchema } from "./conclusion.js";
import { ExtractionSchema } from "./extract.js";
import type { PipelineOptions } from "./pipeline.js";
import { ocrLangsFor } from "./ocr.js";

const DocType = z.enum(["lab_results", "doctor_conclusion", "imaging_report"]);

/**
 * File format: { "doc_type": "...", "passes": [reading, ...] } — or a single reading object
 * (then doc_type must be given separately). Several passes are compared like independent readings.
 */
export async function loadExtraction(path: string, docType?: PipelineOptions["docType"]): Promise<Partial<PipelineOptions>> {
  const raw = JSON.parse(await readFile(path, "utf8"));
  const type = DocType.parse(raw.doc_type ?? docType);
  const passesRaw: unknown[] = Array.isArray(raw.passes) ? raw.passes : [raw];
  if (passesRaw.length === 0) throw new Error(`${path}: нет ни одного чтения`);
  let i = 0;
  // The reading tells us the document's alphabet before OCR starts.
  const ocrLangs = ocrLangsFor(JSON.stringify(passesRaw));
  if (type === "lab_results") {
    const passes = passesRaw.map((p) => ExtractionSchema.parse(p));
    return { docType: type, passes: passes.length, extractor: async () => passes[i++ % passes.length], rowReader: false, ocrLangs };
  }
  const passes = passesRaw.map((p) => ConclusionSchema.parse(p));
  return { docType: type, passes: passes.length, conclusionExtractor: async () => passes[i++ % passes.length], ocrLangs };
}
