// Deterministic reading with Tesseract: it reads characters, it never "fills in" plausible values.
// Its output is the evidence the model's numbers are checked against.
import { createWorker } from "tesseract.js";
import { prepareForOcr } from "./quality.js";
import type { Evidence, TextToken } from "./types.js";

const LANGS = "ukr+rus+eng";

export async function ocrPages(pages: Buffer[]): Promise<Evidence> {
  const worker = await createWorker(LANGS);
  try {
    // Keep spaces between columns: forms are tables.
    await worker.setParameters({ preserve_interword_spaces: "1" });
    const tokens: TextToken[] = [];
    for (let p = 0; p < pages.length; p++) {
      const { image, scale } = await prepareForOcr(pages[p]);
      const { data } = await worker.recognize(image, {}, { blocks: true });
      let line = 0;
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
