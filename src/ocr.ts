// Deterministic reading with Tesseract: it reads characters, it never "fills in" plausible values.
// Its output is the evidence the model's numbers are checked against.
import { createWorker } from "tesseract.js";
import { prepareForOcr } from "./quality.js";
import type { Evidence, TextToken } from "./types.js";

// Czech, Ukrainian, Russian, English. Override with HEALTH_KITE_OCR_LANGS (Tesseract codes joined by "+").
const LANGS = process.env.HEALTH_KITE_OCR_LANGS ?? "ces+ukr+rus+eng";

/** Tesseract languages by the alphabet of the document's text: mixing scripts makes Tesseract misread both. */
export function ocrLangsFor(text: string): string {
  const latin = (text.match(/[a-z]/gi) ?? []).length;
  const cyr = (text.match(/[\u0400-\u04FF]/g) ?? []).length;
  if (latin + cyr < 20) return LANGS;
  return cyr > latin ? "ukr+rus+eng" : "ces+eng";
}

export async function ocrPages(pages: Buffer[], langs: string = LANGS): Promise<Evidence> {
  const worker = await createWorker(langs);
  try {
    // Keep spaces between columns: forms are tables.
    await worker.setParameters({ preserve_interword_spaces: "1" });
    const tokens: TextToken[] = [];
    // Each page is read twice (red channel and plain grey) and both readings are kept: a value is
    // grounded if either reading saw it. Line numbers of the second reading are offset to stay distinct.
    for (let p = 0; p < pages.length; p++) for (const [vi, variant] of (["red", "grey"] as const).entries()) {
      const { image, scale } = await prepareForOcr(pages[p], variant);
      const { data } = await worker.recognize(image, {}, { blocks: true });
      let line = vi * 100000;
      for (const block of data.blocks ?? []) {
        for (const para of block.paragraphs) {
          for (const l of para.lines) {
            for (const w of l.words) {
              if (!w.text.trim()) continue;
              tokens.push({
                text: w.text,
                page: p + 1,
                confidence: w.confidence,
                line,
                bbox: {
                  x0: w.bbox.x0 * scale,
                  y0: w.bbox.y0 * scale,
                  x1: w.bbox.x1 * scale,
                  y1: w.bbox.y1 * scale,
                },
              });
            }
            line++;
          }
        }
      }
    }
    return { source: "ocr", tokens };
  } finally {
    await worker.terminate();
  }
}
