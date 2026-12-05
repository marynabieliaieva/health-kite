// Reading a PDF that has a real text layer: no recognition, so no recognition errors.
import { extractTextItems, getDocumentProxy } from "unpdf";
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
    const sorted = pageItems
      .filter((it) => it.str.trim().length > 0)
      .sort((a, b) => b.y - a.y || a.x - b.x);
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
      pageLines.push(line.map((it) => it.str.trim()).join("  "));
      for (const it of line) {
        for (const word of it.str.split(/\s+/).filter(Boolean)) {
          tokens.push({ text: word, page: pageIdx + 1, confidence: 100, line: lineIdx });
          totalChars += word.length;
        }
      }
    });
    pages.push(pageLines.join("\n"));
  });

  if (totalChars < MIN_CHARS_PER_PAGE * Math.max(1, items.length)) return null; // scanned PDF
  return { evidence: { source: "pdf-text", tokens }, pages };
}
