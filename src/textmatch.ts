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
    // Czech/Slovak diacritics are often lost or misread by OCR: "závěr" ~ "zaver".
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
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
  /** Numbers of the quote not found at the best place (OCR misread them, or it is the wrong place). */
  missingNumbers?: string[];
  /**
   * The best place is certainly the quote's line: long words of the quote that occur on just one line of
   * the page (e.g. "TREPONEMA", "pallidum") are matched there. Lets a person check a misread number.
   */
  located?: boolean;
  /** How many of the quote's line-identifying words (see `located`) exist on the page, and how many are here. */
  rareTotal?: number;
  rareHere?: number;
}

const LOOKAHEAD = 3;

/** Best in-order alignment of the quote's words with the page tokens. */
export function matchQuote(quote: string, tokens: TextToken[]): QuoteMatch {
  const q = quote.split(/\s+/).map(normWord).filter((w) => w.length >= 2 || /\d/.test(w));
  if (q.length === 0) return { score: 0, tokens: [] };
  const toks = tokens.filter((t) => normWord(t.text).length > 0);
  const p = toks.map((t) => normWord(t.text));
  // OCR splits or misreads "HbA1c" ("HbA Tc", "HbA lc", "HbA Ic", "HbAlc"): bring it back to one word.
  const hba = normWord("HbA1c");
  const hbaStem = normWord("HbA");
  for (let i = 0; i < p.length; i++) {
    if (p[i] === hbaStem && i + 1 < p.length && /^[1іlт]с/.test(p[i + 1])) p[i] = hba;
    else if (new RegExp(`^${hbaStem}[1іlт]с`).test(p[i])) p[i] = hba;
  }
  // Words of the quote that stand on exactly one line of the page identify that line.
  const lineOf = (i: number) => `${toks[i].page}:${toks[i].line}`;
  const rare = q.filter((w) => {
    if (/\d/.test(w) || w.length < 5) return false;
    const lines = new Set<string>();
    p.forEach((t, i) => t.includes(w) && lines.add(lineOf(i)));
    return lines.size === 1;
  });

  let best: QuoteMatch = { score: 0, tokens: [] };
  const opens = (w: string, s: number) =>
    similarWord(w, p[s]) || (w.length >= 2 && p[s].length > w.length && p[s].startsWith(w)) || (s + 1 < p.length && similarWord(w, p[s] + p[s + 1]));
  for (let s = 0; s < p.length; s++) {
    if (!q.slice(0, 3).some((w) => opens(w, s))) continue;
    // Position = token k, character offset off inside it (several words may sit in one glued token).
    let k = s;
    let off = 0;
    let matched = 0;
    const used = new Set<number>();
    for (const w of q) {
      for (let kk = k; kk < Math.min(k + LOOKAHEAD, p.length); kk++) {
        const from = kk === k ? off : 0;
        if (from === 0 && similarWord(w, p[kk])) {
          used.add(kk);
          matched++;
          k = kk + 1;
          off = 0;
          break;
        }
        // A word split by a line break or hyphen: "стено-" + "кардия".
        if (from === 0 && kk + 1 < p.length && similarWord(w, p[kk] + p[kk + 1])) {
          used.add(kk).add(kk + 1);
          matched++;
          k = kk + 2;
          off = 0;
          break;
        }
        // Words OCR glued together: "Ab anti HBc … total" read as "AbantiHBclgtotalCMA", "0,16 Negat" as "016Negat".
        const at = p[kk].indexOf(w, from);
        if (at >= 0 && p[kk].length > w.length) {
          used.add(kk);
          matched++;
          k = kk;
          off = at + w.length;
          if (off >= p[kk].length) {
            k = kk + 1;
            off = 0;
          }
          break;
        }
      }
    }
    let score = matched / q.length;
    // Numbers tell neighbouring lines apart ("HBc … 0,16" vs "HIV … 0,05"): a place where the quote's
    // numbers are missing is not where the quote is, however many common words it shares.
    const numbers = q.filter((w) => /\d/.test(w));
    const missingNumbers = numbers.filter((w) => ![...used].some((i) => p[i].includes(w)));
    if (missingNumbers.length) score = Math.min(score, 0.59);
    // At least two such words, and more than half of them, must be on this line ("TREPONEMA", "pallidum").
    const rareHere = rare.filter((w) => [...used].some((i) => p[i].includes(w))).length;
    // Equal scores: prefer the line that has the quote's own distinctive words ("F-aktin", not "Anti M2").
    if (score > best.score || (score === best.score && rareHere > (best.rareHere ?? 0))) {
      const located = rareHere >= 2 && rareHere * 2 > rare.length;
      best = { score, tokens: [...used].sort((a, b) => a - b).map((i) => toks[i]), missingNumbers, located, rareTotal: rare.length, rareHere };
    }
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

/** Does token text p contain w, allowing one misread/missing character (w of 4+ characters)? */
function containsApprox(p: string, w: string): boolean {
  if (p.includes(w)) return true;
  if (w.length < 4) return false;
  for (let len = w.length - 1; len <= w.length + 1; len++) {
    for (let i = 0; i + len <= p.length; i++) if (levenshtein(w, p.slice(i, i + len), 1) <= 1) return true;
  }
  return false;
}

/**
 * The line of a short list entry ("Anti SP100 negativní") whose name OCR misread ("AntiSP400",
 * "Anti-F-aktn", "AntiLKM-"): the quote's own name word — one not shared by other lines — is found,
 * nearly exactly, on exactly one line of the page. Returns that line's tokens, or null when the name
 * is nowhere or on several lines (then no crop: a wrong line would mislead).
 */
export function locateByName(quote: string, tokens: TextToken[], page?: number | null): { tokens: TextToken[]; seen: string } | null {
  const toks = tokens.filter((t) => (page == null || t.page === page) && normWord(t.text).length > 0);
  const p = toks.map((t) => normWord(t.text));
  const lineOf = (i: number) => `${toks[i].page}:${toks[i].line % 100000}`;
  const linesWith = (w: string, approx: boolean) => {
    const out = new Set<string>();
    p.forEach((t, i) => (approx ? containsApprox(t, w) : t.includes(w)) && out.add(lineOf(i)));
    return out;
  };
  const words = quote.split(/\s+/).map(normWord).filter((w) => w.length >= 3);
  // "lkm1" may be printed or read as "LKM-": its letters alone count too, if 3+ long.
  const stemOf = (w: string) => { const s = w.replace(/\d+$/, ""); return s.length >= 3 ? s : w; };
  const names = words.filter((w) => linesWith(w, false).size <= 1 && linesWith(stemOf(w), false).size <= 1);
  const hit = new Set<string>();
  for (const w of names) {
    const stem = stemOf(w);
    const lines = new Set([...linesWith(w, true), ...(stem !== w ? linesWith(stem, false) : [])]);
    lines.forEach((l) => hit.add(l));
  }
  if (hit.size !== 1) return null;
  const line = [...hit][0];
  const lineToks = toks.filter((_, i) => lineOf(i) === line);
  return { tokens: lineToks, seen: [...new Set(lineToks.map((t) => t.text))].slice(0, 6).join(" ") };
}
