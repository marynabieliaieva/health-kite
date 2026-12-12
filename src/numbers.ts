// Parsing numbers the way they are printed on lab forms: "5,4", "<0.5", "1 234,5", "12.3*".

export interface ParsedNumber {
  value: number;
  comparator: "<" | ">" | "<=" | ">=" | null;
  /** Canonical digits, e.g. "5.4" — used to match against OCR text. */
  canonical: string;
}

const NUM_RE = /^\s*(<=|>=|≤|≥|<|>)?\s*([+-]?\d[\d\s]*(?:[.,]\d+)?)\s*[*↑↓HLhl!]*\s*(?:\(\s*[<>+-]{1,3}\s*\))?\s*$/u;

export function parseLabNumber(raw: string | null | undefined): ParsedNumber | null {
  if (!raw) return null;
  const m = NUM_RE.exec(raw.replace(/ /g, " "));
  if (!m) return null;
  const cmpRaw = m[1] ?? null;
  const comparator =
    cmpRaw === "≤" ? "<=" : cmpRaw === "≥" ? ">=" : (cmpRaw as ParsedNumber["comparator"]);
  const canonical = m[2].replace(/\s+/g, "").replace(",", ".");
  const value = Number(canonical);
  if (!Number.isFinite(value)) return null;
  return { value, comparator, canonical };
}

/** All numbers found inside a free-form token like "4,5-11,0" or "(3.5)". */
export function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.replace(/ /g, " ").matchAll(/\d+(?:[.,]\d+)?/g)) {
    out.push(m[0].replace(",", "."));
  }
  return out;
}

export interface ParsedRange {
  low: number | null;
  high: number | null;
}

/** Reference range as printed: "4.0 - 9.0", "3,5–5,1", "< 5.2", "до 5,2", "> 60". */
export function parseRange(raw: string | null | undefined): ParsedRange | null {
  if (!raw) return null;
  const t = raw.replace(/ /g, " ").trim();
  // "4.0 - 9.0", "3,5–5,1", and "6,60 / 28,00" (some labs print ranges with a slash)
  const two = /(-?\d+(?:[.,]\d+)?)\s*[-–—/]\s*(-?\d+(?:[.,]\d+)?)/.exec(t);
  if (two) {
    return { low: toNum(two[1]), high: toNum(two[2]) };
  }
  const upper = /(?:<=?|≤|до|менее|меньше|less than)\s*(\d+(?:[.,]\d+)?)/iu.exec(t);
  if (upper) return { low: null, high: toNum(upper[1]) };
  const lower = /(?:>=?|≥|от|более|больше|більше|понад|more than)\s*(\d+(?:[.,]\d+)?)/iu.exec(t);
  if (lower) return { low: toNum(lower[1]), high: null };
  return null;
}

function toNum(s: string): number {
  return Number(s.replace(",", "."));
}
