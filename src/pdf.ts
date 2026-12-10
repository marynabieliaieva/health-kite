// Reading a PDF that has a real text layer: no recognition, so no recognition errors.
import { extractTextItems, getDocumentProxy, renderPageAsImage } from "unpdf";
import type { Evidence, TextToken } from "./types.js";

/** Minimum characters per page to treat the PDF as "has a text layer". */
const MIN_CHARS_PER_PAGE = 40;

export interface PdfText {
  evidence: Evidence;
  /** Plain text per page, lines in reading order. */
  pages: string[];
}

export async function readPdfText(data: Uint8Array): Promise<PdfText | null> {
  const pdf = await getDocumentProxy(data);
  const { items } = await extractTextItems(pdf);
  const tokens: TextToken[] = [];
  const pages: string[] = [];
  let totalChars = 0;

  items.forEach((pageItems, pageIdx) => {
    // Group items into visual lines by y (PDF y grows upwards).
    // Whitespace items are kept: in some PDFs they are the only word gaps.
    const sorted = pageItems.filter((it) => it.str.length > 0).sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: (typeof sorted)[] = [];
    for (const it of sorted) {
      const last = lines[lines.length - 1];
      const tol = Math.max(2, (it.fontSize || 10) * 0.4);
      if (last && Math.abs(last[0].y - it.y) <= tol) last.push(it);
      else lines.push([it]);
    }
    const pageLines: string[] = [];
    lines.forEach((line, lineIdx) => {
      line.sort((a, b) => a.x - b.x);
      // Some PDFs cut words into pieces at accented letters ("p" "ř" "im" "ěř" "ená"): pieces that touch
      // are glued back into one word; a visible gap or a whitespace item starts a new word.
      let text = "";
      let prevEnd: number | null = null;
      for (const it of line) {
        if (!it.str.trim()) {
          text += " ";
          prevEnd = null;
          continue;
        }
        if (prevEnd !== null && it.x - prevEnd > (it.fontSize || 10) * 0.2) text += " ";
        text += it.str;
        prevEnd = it.x + it.width;
      }
      pageLines.push(text.trim());
      for (const word of text.split(/\s+/).filter(Boolean)) {
        tokens.push({ text: word, page: pageIdx + 1, confidence: 100, line: lineIdx });
        totalChars += word.length;
      }
    });
    pages.push(pageLines.join("\n"));
  });

  if (totalChars < MIN_CHARS_PER_PAGE * Math.max(1, items.length)) return null; // scanned PDF
  return { evidence: { source: "pdf-text", tokens }, pages };
}

/**
 * Pages of a scanned PDF (no text layer) as PNG images for OCR and the vision model.
 * Scale 3 ≈ 220 dpi for A4 — enough for small print on lab forms.
 */
export async function renderPdfPages(data: Uint8Array, scale = 3): Promise<Buffer[]> {
  const pdf = await getDocumentProxy(data);
  const pages: Buffer[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const png = await renderPageAsImage(pdf, i, { canvasImport: () => import("@napi-rs/canvas"), scale });
    pages.push(Buffer.from(png));
  }
  return pages;
}
