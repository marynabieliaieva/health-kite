// Is this quote really printed in the document? Fuzzy, because OCR makes small mistakes
// in words (especially in handwriting), but in order, so a quote cannot be stitched together
// from words scattered over the page.
import type { Bbox, TextToken } from "./types.js";

// Latin letters that OCR often returns instead of look-alike Cyrillic ones (and vice versa).
const HOMOGLYPHS: Record<string, string> = {
  a: "а", b: "в", c: "с", e: "е", h: "н", i: "і", k: "к", m: "м", o: "о", p: "р", t: "т", x: "х", y: "у",
};

export function normWord(w: string): string {
  return w
    .toLowerCase()
    .replace(/\|/g, "і") // OCR reads Roman "II" as "||"
    .replace(/ё/g, "е")
    .replace(/[abcehikmoptxy]/g, (ch) => HOMOGLYPHS[ch])
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * For short codes (ICD-10) only: OCR confuses I/l/1/| and O/0, so fold them together.
 * "I11.9" and an OCR'd "(111.9)" both become "iii9". Other digits stay exact.
 */
export function foldCode(s: string): string {
  return s
    .toLowerCase()
    .replace(/[|l1!іi]/g, "i")
    .replace(/[0оo]/g, "o")
    .replace(/[^a-z0-9]/g, "");
}

function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Numbers must match exactly; words may differ by about one letter in five. */
export function similarWord(q: string, p: string): boolean {
  if (q === p) return true;
  if (/\d/.test(q) || /\d/.test(p)) return false;
  if (q.length < 5) return false;
  return levenshtein(q, p, Math.floor(q.length / 5)) <= Math.floor(q.length / 5);
}

export interface QuoteMatch {
  score: number;
  tokens: TextToken[];
}

const LOOKAHEAD = 3;

/** Best in-order alignment of the quote's words with the page tokens. */
export function matchQuote(quote: string, tokens: TextToken[]): QuoteMatch {
  const q = quote.split(/\s+/).map(normWord).filter((w) => w.length >= 2 || /\d/.test(w));
  if (q.length === 0) return { score: 0, tokens: [] };
  const toks = tokens.filter((t) => normWord(t.text).length > 0);
  const p = toks.map((t) => normWord(t.text));

  let best: QuoteMatch = { score: 0, tokens: [] };
  for (let s = 0; s < p.length; s++) {
    if (!q.slice(0, 3).some((w) => similarWord(w, p[s]) || (s + 1 < p.length && similarWord(w, p[s] + p[s + 1])))) continue;
    let j = s;
    let matched = 0;
    const used: number[] = [];
    for (const w of q) {
      for (let k = j; k < Math.min(j + LOOKAHEAD, p.length); k++) {
        if (similarWord(w, p[k])) {
          used.push(k);
          matched++;
          j = k + 1;
          break;
        }
        // A word split by a line break or hyphen: "стено-" + "кардия".
        if (k + 1 < p.length && similarWord(w, p[k] + p[k + 1])) {
          used.push(k, k + 1);
          matched++;
          j = k + 2;
          break;
        }
      }
    }
    const score = matched / q.length;
    if (score > best.score) best = { score, tokens: used.map((i) => toks[i]) };
    if (best.score === 1) break;
  }
  return best;
}

export function unionBox(tokens: TextToken[]): Bbox | null {
  const boxes = tokens.map((t) => t.bbox).filter((b): b is Bbox => !!b);
  if (boxes.length === 0) return null;
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}
