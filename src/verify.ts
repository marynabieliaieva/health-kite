// Turning "the model says" into "verified": every value must
//  1) be read the same way by independent model passes,
//  2) be physically present in the deterministic reading (OCR / PDF text) on the same row as its name,
//  3) pass common-sense checks (plausible range, units, flag vs range, differential = 100%).
import { findAnalyte, normalizeUnit } from "./analytes.js";
import { numbersIn, parseLabNumber, parseRange } from "./numbers.js";
import { similarWord } from "./textmatch.js";
import type { Bbox, Check, Evidence, Extraction, ExtractedRow, TextToken, VerifiedRow } from "./types.js";

const LOW_OCR_CONFIDENCE = 80;

// ---------- 1. agreement between model passes ----------

export interface MergedRow {
  row: ExtractedRow;
  checks: Check[];
}

function rowKey(r: ExtractedRow): string {
  const a = findAnalyte(r.analyte, r.unit);
  const name = a ? a.id : r.analyte.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return `${r.page}|${name}|${normalizeUnit(r.unit) ?? ""}`;
}

export function mergePasses(passes: Extraction[]): MergedRow[] {
  if (passes.length === 0) return [];
  const [first, ...rest] = passes;
  const used = rest.map(() => new Set<number>());
  const merged: MergedRow[] = [];

  for (const row of first.rows) {
    const checks: Check[] = [];
    const key = rowKey(row);
    const v0 = parseLabNumber(row.value_text)?.canonical ?? row.value_text.trim();
    rest.forEach((pass, pi) => {
      const idx = pass.rows.findIndex((r, i) => !used[pi].has(i) && rowKey(r) === key);
      if (idx < 0) {
        checks.push({ id: "pass-missing", level: "warn", message: `Повторное чтение №${pi + 2} не нашло эту строку` });
        return;
      }
      used[pi].add(idx);
      const other = pass.rows[idx];
      const v1 = parseLabNumber(other.value_text)?.canonical ?? other.value_text.trim();
      if (v1 !== v0 || other.legible !== row.legible) {
        checks.push({
          id: "pass-disagree",
          level: "error",
          message: `Чтения расходятся: «${row.value_text}» vs «${other.value_text}»`,
        });
      }
      if ((other.ref_text ?? "") !== (row.ref_text ?? "")) {
        checks.push({ id: "pass-ref-disagree", level: "warn", message: `Норма прочитана по-разному: «${row.ref_text}» vs «${other.ref_text}»` });
      }
    });
    if (rest.length > 0 && !checks.some((c) => c.level !== "ok")) {
      checks.push({ id: "pass-agree", level: "ok", message: `Все ${passes.length} чтения совпали` });
    }
    merged.push({ row, checks });
  }

  // Rows that only later passes saw: surface them, never drop silently.
  rest.forEach((pass, pi) =>
    pass.rows.forEach((r, i) => {
      if (!used[pi].has(i) && !merged.some((m) => rowKey(m.row) === rowKey(r))) {
        merged.push({
          row: r,
          checks: [{ id: "pass-only-later", level: "error", message: `Строку увидело только чтение №${pi + 2}` }],
        });
      }
    }),
  );
  return merged;
}

// ---------- 2. grounding in the deterministic reading ----------

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function nameWords(name: string): string[] {
  const all = fold(name).split(/[^\p{L}\p{N}]+/u).filter((w) => !/^\d+$/.test(w));
  const long = all.filter((w) => w.length >= 3);
  // A short name like "U_pH" has no long word: then its two-letter word names the row ("ph").
  return long.length ? long : all.filter((w) => w.length === 2);
}

function tokenMatchesName(tok: TextToken, words: string[]): boolean {
  // "S_Glukóza" → ["s", "glukoza"]: specimen prefixes and punctuation split the token into parts.
  const all = fold(tok.text).split(/[^\p{L}\p{N}]+/u);
  if (all.some((t) => t.length === 2 && words.includes(t))) return true; // short names match exactly
  const parts = all.filter((p) => p.length >= 3);
  return parts.some((t) =>
    words.some((w) => {
      if (w.length < 3) return false;
      const stem = w.slice(0, Math.min(w.length, 5));
      if (t.startsWith(stem) || w.startsWith(t.slice(0, 5))) return true;
      // OCR glued the name to a neighbour: "BlymfocytyCD19+", "PomércD4:CD8" — a long word or a code
      // with digits ("cd19") inside the token still names the row.
      if ((w.length >= 6 || (/\d/.test(w) && /\p{L}/u.test(w))) && t.includes(w)) return true;
      // One misread letter at the start ("Зритроциты" for "Эритроциты") still names the same row.
      return w.length >= 6 && t.length >= 6 && similarWord(w.slice(0, 6), t.slice(0, 6));
    }),
  );
}

/**
 * "B_Neutrofily #" (absolute count) and "B_Neutrofily" (fraction) share every word: only the "#" tells
 * them apart. A row fits the name only if both carry "#" or neither does.
 */
const hasCountMark = (s: string) => s.includes("#");
function markFits(name: string, rowTokens: TextToken[]): boolean {
  return hasCountMark(name) === rowTokens.some((t) => hasCountMark(t.text));
}

function sameRow(a: TextToken, b: TextToken): boolean {
  if (a.page !== b.page) return false;
  if (a.bbox && b.bbox) {
    const ca = (a.bbox.y0 + a.bbox.y1) / 2;
    const h = Math.max(b.bbox.y1 - b.bbox.y0, 8);
    return ca >= b.bbox.y0 - h * 0.6 && ca <= b.bbox.y1 + h * 0.6;
  }
  return a.line === b.line;
}

export interface Grounding {
  tokens: TextToken[];
  checks: Check[];
}

/** Box of the row on the page image: around the value token, else around the analyte name. */
export function locateRow(row: ExtractedRow, evidence: Evidence, valueTokens: TextToken[]): Bbox | null {
  const anchor = valueTokens.find((t) => t.bbox);
  const words = nameWords(row.analyte);
  const nameTok = evidence.tokens.filter((t) => t.page === row.page && t.bbox && tokenMatchesName(t, words));
  let boxes: Bbox[];
  if (anchor) {
    boxes = [anchor, ...nameTok.filter((n) => sameRow(n, anchor))].map((t) => t.bbox!);
  } else {
    // No value found: point at the name only if one row carries ALL words of the name.
    // "Tc lymfocyty CD3+ CD8+" must not stand in for "B lymfocyty CD19+" or "Poměr CD4 : CD8".
    const rowOf = (n: TextToken) => nameTok.filter((m) => sameRow(m, n));
    const lineOf = (n: TextToken) => evidence.tokens.filter((m) => m.page === n.page && sameRow(m, n));
    const full = nameTok.find(
      (n) => words.every((w) => rowOf(n).some((m) => tokenMatchesName(m, [w]))) && markFits(row.analyte, lineOf(n)),
    );
    boxes = full ? rowOf(full).map((t) => t.bbox!) : [];
  }
  if (boxes.length === 0) return null;
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}

/**
 * Vertical span of the photo strip shown next to a value whose name is not on the value's OCR line. Some forms
 * print the names half a line off their values (Laboklin): the strip then also takes the nearest line with the
 * name; a name too pale for OCR gets two lines up and down. Null when the name stands on the value's line.
 */
export function cropSpan(row: ExtractedRow, evidence: Evidence, valueTokens: TextToken[]): Bbox | null {
  const anchor = valueTokens.find((t) => t.bbox);
  if (!anchor) return null;
  const words = nameWords(row.analyte);
  const nameTok = evidence.tokens.filter((t) => t.page === row.page && t.bbox && tokenMatchesName(t, words));
  if (nameTok.some((n) => sameRow(n, anchor))) return null;
  const a = anchor.bbox!;
  const cy = (b: Bbox) => (b.y0 + b.y1) / 2;
  const h = a.y1 - a.y0;
  const near = nameTok
    .filter((n) => n.bbox!.x1 <= a.x0 && Math.abs(cy(n.bbox!) - cy(a)) <= 2.5 * h)
    .sort((m, n) => Math.abs(cy(m.bbox!) - cy(a)) - Math.abs(cy(n.bbox!) - cy(a)))[0];
  const boxes = near ? [a, near.bbox!] : [a, { ...a, y0: a.y0 - 2 * h, y1: a.y1 + 2 * h }];
  return { x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) };
}

/**
 * OCR sometimes reads the top rows of a page badly (dark edge, fold): such a row has no box and so no crop.
 * Rows come in document order, so the place is estimated from the nearest located rows on the same page
 * (between two of them, or beyond the last/first one with the same row pitch). Marked as an estimate.
 */
/**
 * Last resort for a row whose value OCR could not read (pale print): the line of its name, found by the
 * name words alone. Used before the neighbour estimate, because the name is where the value stands.
 */
export function locateRowByName(row: ExtractedRow, evidence: Evidence): Bbox | null {
  const words = nameWords(row.analyte);
  if (!words.length) return null;
  const nameTok = evidence.tokens.filter((t) => t.page === row.page && t.bbox && tokenMatchesName(t, words));
  if (!nameTok.length) return null;
  const lineOf = (n: TextToken) => nameTok.filter((m) => sameRow(m, n));
  // The line that carries the most of the name's words; the first one on a tie.
  const best = nameTok.reduce((a, n) => (words.filter((w) => lineOf(n).some((m) => tokenMatchesName(m, [w]))).length > words.filter((w) => lineOf(a).some((m) => tokenMatchesName(m, [w]))).length ? n : a));
  const boxes = lineOf(best).map((t) => t.bbox!);
  return { x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) };
}

export function estimateMissingBoxes(rows: VerifiedRow[], maxGap = 4): void {
  const cy = (b: Bbox) => (b.y0 + b.y1) / 2;
  // A box shared by two rows ("Vápník" matched onto the "Vápník ionizovaný" line) is not a reliable anchor.
  const unique = (j: number) => rows.filter((o) => o.page === rows[j].page && o.rowBox && Math.abs(cy(o.rowBox) - cy(rows[j].rowBox!)) < 6).length === 1;
  const located = (r: VerifiedRow, j: number) => !!rows[j] && rows[j].page === r.page && !!rows[j].rowBox && !rows[j].rowBoxEstimated && unique(j);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.rowBox) continue;
    let p = i - 1;
    while (p >= 0 && i - p < maxGap && !located(r, p)) p--;
    let n = i + 1;
    while (n < rows.length && n - i < maxGap && !located(r, n)) n++;
    const hasP = p >= 0 && located(r, p);
    const hasN = n < rows.length && located(r, n);
    let y: number | null = null;
    let anchors: Bbox[] = [];
    if (hasP && hasN) {
      const a = rows[p].rowBox!, b = rows[n].rowBox!;
      y = cy(a) + ((cy(b) - cy(a)) * (i - p)) / (n - p);
      anchors = [a, b];
    } else if (hasP || hasN) {
      const near = hasP ? p : n;
      const dir = hasP ? -1 : 1;
      let q = near + dir;
      while (q >= 0 && q < rows.length && Math.abs(q - near) < maxGap + 2 && !located(r, q)) q += dir;
      if (!(q >= 0 && q < rows.length && located(r, q))) continue;
      const pitch = (cy(rows[near].rowBox!) - cy(rows[q].rowBox!)) / (near - q);
      if (!(pitch > 0)) continue;
      y = cy(rows[near].rowBox!) + (i - near) * pitch;
      anchors = [rows[near].rowBox!];
    }
    if (y === null) continue;
    const h = anchors.reduce((t, b) => t + (b.y1 - b.y0), 0) / anchors.length;
    r.rowBox = { x0: Math.min(...anchors.map((b) => b.x0)), x1: Math.max(...anchors.map((b) => b.x1)), y0: y - h / 2, y1: y + h / 2 };
    r.rowBoxEstimated = true;
  }
}

export function groundRow(row: ExtractedRow, evidence: Evidence): Grounding {
  const checks: Check[] = [];
  const src = evidence.source === "ocr" ? "OCR" : "тексте PDF";
  const parsed = parseLabNumber(row.value_text);
  if (!parsed) return { tokens: [], checks };

  const onPage = evidence.tokens.filter((t) => t.page === row.page);
  // OCR digits carry no sign, so "-0.01" is looked up as "0.01".
  const digits = parsed.canonical.replace(/^[+-]/, "");
  // OCR may glue the value to a "10^9" unit: "303 10^9/L" → "30310". For a whole number those are
  // still exactly the printed digits, followed by the unit's digits.
  const exp = /^10\^(\d+)/.exec(normalizeUnit(row.unit) ?? "")?.[1];
  const unitTails = exp ? [`10${exp}`, "10"] : [];
  const tokenDigits = (t: TextToken) => t.text.replace(/\D/g, "");
  const gluedToUnit = (t: TextToken, num: string) => unitTails.some((tail) => tokenDigits(t) === num + tail);
  const candidates = onPage.filter(
    (t) => numbersIn(t.text).includes(digits) || (!/[.,]/.test(digits) && gluedToUnit(t, digits)),
  );
  const words = nameWords(row.analyte);
  const nameTokens = onPage.filter((t) => tokenMatchesName(t, words));
  const inNamedRow = candidates.filter((c) => nameTokens.some((n) => sameRow(n, c)));
  // The same number in the "B_Neutrofily" row does not ground "B_Neutrofily #", and the other way round.
  const inRow = inNamedRow.filter((c) => markFits(row.analyte, onPage.filter((t) => sameRow(t, c))));

  if (inRow.length > 0) {
    // The same number often stands in neighbouring rows ("0,29" for lymphocytes and for monocytes).
    // Take the row that carries most words of the name, then the one closest to the name, then OCR confidence.
    const centre = (t: TextToken) => (t.bbox ? (t.bbox.y0 + t.bbox.y1) / 2 : t.line);
    const fit = (c: TextToken) => {
      const names = nameTokens.filter((n) => sameRow(n, c));
      const wordsHit = new Set(words.filter((w) => names.some((n) => tokenMatchesName(n, [w])))).size;
      const dist = Math.min(...names.map((n) => Math.abs(centre(n) - centre(c))));
      return { wordsHit, dist };
    };
    const best = inRow.reduce((a, b) => {
      const fa = fit(a), fb = fit(b);
      if (fb.wordsHit !== fa.wordsHit) return fb.wordsHit > fa.wordsHit ? b : a;
      if (Math.abs(fb.dist - fa.dist) > 1) return fb.dist < fa.dist ? b : a;
      return b.confidence > a.confidence ? b : a;
    });
    checks.push({ id: "grounded", level: "ok", message: `Число найдено в ${src} в той же строке, что и название` });
    if (best.confidence < LOW_OCR_CONFIDENCE) {
      checks.push({ id: "low-ocr-conf", level: "warn", message: `OCR не уверен в этом числе (${Math.round(best.confidence)}%)` });
    }
    const refNums = row.ref_text ? numbersIn(row.ref_text) : [];
    const rowTokens = onPage.filter((t) => sameRow(t, best));
    const rowNums = new Set(rowTokens.flatMap((t) => numbersIn(t.text)));
    // A lost decimal point in the range ("3.5" read as "35") still counts as the same printed number.
    const rowBare = new Set([...rowNums].map((n) => n.replace(/[.,]/g, "")));
    const missingRef = refNums.filter((n) => !rowNums.has(n) && !rowBare.has(n.replace(/[.,]/g, "")));
    if (missingRef.length > 0) {
      checks.push({ id: "ref-not-grounded", level: "warn", message: `Числа нормы не найдены в этой строке: ${missingRef.join(", ")}` });
    }
    return { tokens: [best], checks };
  }
  // Scans often lose the tiny decimal comma: "5,2" is read as "52". The same digits in the same row
  // support the reading, but where the comma goes is then the model's word only — a person must check.
  const bare = digits.replace(/[.,]/g, "");
  if (candidates.length === 0 && /[.,]/.test(digits)) {
    const sameDigits = onPage.filter(
      (t) => numbersIn(t.text).some((n) => n.replace(/[.,]/g, "") === bare) || gluedToUnit(t, bare),
    );
    const inRowDigits = sameDigits.filter((c) => nameTokens.some((n) => sameRow(n, c)));
    if (inRowDigits.length > 0) {
      checks.push({
        id: "grounded-digits",
        level: "warn",
        message: `${src} видит в этой строке те же цифры «${inRowDigits[0].text}», но без запятой — проверьте, где стоит запятая`,
      });
      return { tokens: inRowDigits.slice(0, 1), checks };
    }
  }
  if (candidates.length > 0) {
    checks.push({
      id: "grounded-elsewhere",
      level: "warn",
      message: `Число есть в ${src}, но не в строке с названием «${row.analyte}» — проверьте, не перепутана ли строка`,
    });
    return { tokens: candidates.slice(0, 1), checks };
  }
  checks.push({
    id: "not-grounded",
    level: "error",
    message: `Числа ${row.value_text} нет в ${src} — возможна ошибка распознавания`,
  });
  return { tokens: [], checks };
}

// ---------- 3. common-sense checks ----------

export function sanityChecks(row: ExtractedRow): { checks: Check[]; analyteId: string | null } {
  const checks: Check[] = [];
  const info = findAnalyte(row.analyte, row.unit);
  const parsed = parseLabNumber(row.value_text);
  const range = parseRange(row.ref_text);
  const unit = normalizeUnit(row.unit);

  if (!info) {
    // Not a problem in itself (many tests are rare): grounding and agreement still apply.
    checks.push({ id: "unknown-analyte", level: "ok", message: "Показатель не из справочника — правдоподобие значения не проверялось" });
  } else if (parsed) {
    const plausible = unit ? info.units[unit] : undefined;
    if (unit && !plausible) {
      checks.push({ id: "unexpected-unit", level: "warn", message: `Необычные единицы «${row.unit}» для этого показателя` });
    }
    // A value inside the range printed next to it is on the form's own scale (e.g. RDW "0,132 %" with norm 0,1–0,152).
    const insidePrinted = range && (range.low === null || parsed.value >= range.low) && (range.high === null || parsed.value <= range.high);
    if (plausible && !insidePrinted && (parsed.value < plausible[0] || parsed.value > plausible[1])) {
      checks.push({
        id: "implausible",
        level: "error",
        message: `Значение ${row.value_text} ${row.unit ?? ""} физически маловероятно (ожидается ${plausible[0]}–${plausible[1]}). Вероятно, потеряна запятая`,
      });
    }
  }

  // "0 - 0" is a real norm (casts in urine: none expected); only low > high is a misread.
  if (range && range.low !== null && range.high !== null && range.low > range.high) {
    checks.push({ id: "bad-range", level: "error", message: `Норма прочитана некорректно: нижняя граница больше верхней (${row.ref_text})` });
  }

  if (parsed && range && parsed.comparator === null) {
    const above = range.high !== null && parsed.value > range.high;
    const below = range.low !== null && parsed.value < range.low;
    const inside = !above && !below;
    if (row.flag_printed === "high" && !above) {
      checks.push({ id: "flag-mismatch", level: "error", message: "На бланке отметка ↑, но значение не выше нормы — одно из чисел прочитано неверно" });
    } else if (row.flag_printed === "low" && !below) {
      checks.push({ id: "flag-mismatch", level: "error", message: "На бланке отметка ↓, но значение не ниже нормы — одно из чисел прочитано неверно" });
    } else if (row.flag_printed === "none" && !inside) {
      checks.push({ id: "flag-missing", level: "warn", message: "Значение вне нормы, но отметки на бланке нет — проверьте" });
    }
  }

  return { checks, analyteId: info?.id ?? null };
}

export function documentChecks(rows: VerifiedRow[]): Check[] {
  const checks: Check[] = [];
  const diff = rows.filter((r) => r.analyteId?.endsWith("_pct") && normalizeUnit(r.unit) === "%" && r.value !== null);
  if (diff.length >= 4) {
    const sum = diff.reduce((s, r) => s + (r.value ?? 0), 0);
    if (Math.abs(sum - 100) > 2) {
      checks.push({
        id: "differential-sum",
        level: "error",
        message: `Лейкоцитарная формула в сумме ${sum.toFixed(1)}% вместо ~100% — какое-то число прочитано неверно`,
      });
    } else {
      checks.push({ id: "differential-sum", level: "ok", message: `Лейкоцитарная формула в сумме ${sum.toFixed(1)}%` });
    }
  }
  const byId = new Map<string, VerifiedRow[]>();
  for (const r of rows) if (r.analyteId) byId.set(r.analyteId, [...(byId.get(r.analyteId) ?? []), r]);
  for (const [id, list] of byId) {
    const units = new Set(list.map((r) => normalizeUnit(r.unit)));
    if (list.length > 1 && units.size === 1 && new Set(list.map((r) => r.value)).size > 1) {
      checks.push({ id: "duplicate", level: "warn", message: `Показатель ${id} встречается несколько раз с разными значениями` });
    }
  }
  return checks;
}

// ---------- same person across documents ----------

function normName(s: string): string[] {
  return fold(s)
    .replace(/ё/g, "е")
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length > 1)
    .sort();
}

const CYR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", є: "e", ж: "z", з: "z", и: "i", і: "i", ї: "i", й: "j", к: "k", л: "l",
  м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "c", ш: "s", щ: "s", ь: "", ъ: "",
  ю: "u", я: "a", ы: "i", э: "e",
};

/** Consonant skeleton across transliterations: "kovaliova", "kovaljova", "ковалева" → "kvlv"; "halyna", "galina" → "gln". */
export function nameSkeleton(w: string): string {
  return fold(w)
    .replace(/./g, (ch) => CYR[ch] ?? ch)
    .replace(/h/g, "g") // Ukrainian Г is written h, Russian Г is g
    .replace(/[aeiouyj]/g, "")
    .replace(/(.)\1+/g, "$1");
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if ((a.length <= 2 && b.startsWith(a[0])) || (b.length <= 2 && a.startsWith(b[0]))) return true; // initials
  const sa = nameSkeleton(a);
  return sa.length >= 2 && sa === nameSkeleton(b);
}

/** "7.4.1981" and "07.04.1981" are the same date. */
function normBirth(s: string | null | undefined): string | null {
  const m = s && /(\d{1,2})\D+(\d{1,2})\D+(\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const iso = s && /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return iso ? iso[0] : null;
}

/**
 * Before documents are combined into one picture, they must belong to one person.
 * Compares surnames/first names (order-insensitive; initials match full names) and birth dates.
 */
export function checkSamePatient(docs: { file: string; patient_name: string | null; birth_date: string | null }[]): Check[] {
  const named = docs.filter((d) => d.patient_name);
  const checks: Check[] = [];
  for (let i = 1; i < named.length; i++) {
    const a = normName(named[0].patient_name!);
    const b = normName(named[i].patient_name!);
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    const match = short.every((w) => long.some((l) => sameWord(w, l)));
    if (!match) {
      checks.push({
        id: "patient-mismatch",
        level: "error",
        message: `Разные пациенты: «${named[0].patient_name}» (${named[0].file}) и «${named[i].patient_name}» (${named[i].file})`,
      });
    }
    const da = normBirth(named[0].birth_date);
    const db = normBirth(named[i].birth_date);
    if (da && db && da !== db) {
      checks.push({ id: "birthdate-mismatch", level: "error", message: `Разные даты рождения: ${named[0].birth_date} и ${named[i].birth_date}` });
    }
  }
  if (docs.length > 1 && named.length < docs.length) {
    checks.push({ id: "patient-unknown", level: "warn", message: "В части документов не найдено имя пациента — принадлежность не проверена" });
  }
  return checks;
}

// ---------- assemble ----------

export function verify(passes: Extraction[], evidence: Evidence): { rows: VerifiedRow[]; documentChecks: Check[] } {
  const rows: VerifiedRow[] = mergePasses(passes).map(({ row, checks: passChecks }) => {
    const parsed = parseLabNumber(row.value_text);
    const range = parseRange(row.ref_text);
    const checks: Check[] = [...passChecks];
    if (!row.legible || !row.value_text.trim()) {
      checks.push({ id: "illegible", level: "error", message: "Модель не смогла уверенно прочитать значение" });
    } else if (!parsed) {
      checks.push({ id: "non-numeric", level: "warn", message: `Нечисловой результат «${row.value_text}» — проверьте вручную` });
    }
    const grounding = groundRow(row, evidence);
    checks.push(...grounding.checks);
    const sanity = sanityChecks(row);
    checks.push(...sanity.checks);

    const hasError = checks.some((c) => c.level === "error");
    const hasWarn = checks.some((c) => c.level === "warn");
    const grounded = checks.some((c) => c.id === "grounded");
    return {
      analyte: row.analyte,
      analyteId: sanity.analyteId,
      value_text: row.value_text,
      value: parsed?.value ?? null,
      comparator: parsed?.comparator ?? null,
      unit: row.unit,
      ref_text: row.ref_text,
      refLow: range?.low ?? null,
      refHigh: range?.high ?? null,
      flag_printed: row.flag_printed,
      page: row.page,
      evidence: grounding.tokens,
      rowBox: locateRow(row, evidence, grounding.tokens),
      cropSpan: cropSpan(row, evidence, grounding.tokens) ?? undefined,
      suggested_value: null,
      checks,
      status: !hasError && !hasWarn && grounded ? "confirmed" : "needs_review",
    };
  });
  rows.forEach((r) => {
    if (r.rowBox) return;
    const box = locateRowByName({ analyte: r.analyte, page: r.page } as ExtractedRow, evidence);
    if (box) {
      r.rowBox = box;
      r.rowBoxEstimated = true;
    }
  });
  estimateMissingBoxes(rows);
  const docChecks = documentChecks(rows);
  // A failed document-level check casts doubt on every row it covers.
  if (docChecks.some((c) => c.id === "differential-sum" && c.level === "error")) {
    for (const r of rows) {
      if (r.analyteId?.endsWith("_pct") && normalizeUnit(r.unit) === "%") {
        r.status = "needs_review";
        r.checks.push({ id: "differential-sum", level: "error", message: "Входит в формулу, сумма которой ≠ 100%" });
      }
    }
  }
  return { rows, documentChecks: docChecks };
}
