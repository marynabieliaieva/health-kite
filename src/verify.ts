// Turning "the model says" into "verified": every value must
//  1) be read the same way by independent model passes,
//  2) be physically present in the deterministic reading (OCR / PDF text) on the same row as its name,
//  3) pass common-sense checks (plausible range, units, flag vs range, differential = 100%).
import { findAnalyte, normalizeUnit } from "./analytes.js";
import { numbersIn, parseLabNumber, parseRange } from "./numbers.js";
import type { Bbox, Check, Evidence, Extraction, ExtractedRow, TextToken, VerifiedRow } from "./types.js";

const LOW_OCR_CONFIDENCE = 80;

// ---------- 1. agreement between model passes ----------

export interface MergedRow {
  row: ExtractedRow;
  checks: Check[];
}

function rowKey(r: ExtractedRow): string {
  const a = findAnalyte(r.analyte);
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

function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w));
}

function tokenMatchesName(tok: TextToken, words: string[]): boolean {
  const t = tok.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  if (t.length < 3) return false;
  return words.some((w) => {
    const stem = w.slice(0, Math.min(w.length, 5));
    return t.startsWith(stem) || w.startsWith(t.slice(0, 5));
  });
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
  const boxes = anchor
    ? [anchor, ...nameTok.filter((n) => sameRow(n, anchor))].map((t) => t.bbox!)
    : nameTok.slice(0, 1).map((t) => t.bbox!);
  if (boxes.length === 0) return null;
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}

export function groundRow(row: ExtractedRow, evidence: Evidence): Grounding {
  const checks: Check[] = [];
  const src = evidence.source === "ocr" ? "OCR" : "тексте PDF";
  const parsed = parseLabNumber(row.value_text);
  if (!parsed) return { tokens: [], checks };

  const onPage = evidence.tokens.filter((t) => t.page === row.page);
  const candidates = onPage.filter((t) => numbersIn(t.text).includes(parsed.canonical));
  const words = nameWords(row.analyte);
  const nameTokens = onPage.filter((t) => tokenMatchesName(t, words));
  const inRow = candidates.filter((c) => nameTokens.some((n) => sameRow(n, c)));

  if (inRow.length > 0) {
    const best = inRow.reduce((a, b) => (b.confidence > a.confidence ? b : a));
    checks.push({ id: "grounded", level: "ok", message: `Число найдено в ${src} в той же строке, что и название` });
    if (best.confidence < LOW_OCR_CONFIDENCE) {
      checks.push({ id: "low-ocr-conf", level: "warn", message: `OCR не уверен в этом числе (${Math.round(best.confidence)}%)` });
    }
    const refNums = row.ref_text ? numbersIn(row.ref_text) : [];
    const rowTokens = onPage.filter((t) => sameRow(t, best));
    const rowNums = new Set(rowTokens.flatMap((t) => numbersIn(t.text)));
    const missingRef = refNums.filter((n) => !rowNums.has(n));
    if (missingRef.length > 0) {
      checks.push({ id: "ref-not-grounded", level: "warn", message: `Числа нормы не найдены в этой строке: ${missingRef.join(", ")}` });
    }
    return { tokens: [best], checks };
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
  const info = findAnalyte(row.analyte);
  const parsed = parseLabNumber(row.value_text);
  const range = parseRange(row.ref_text);
  const unit = normalizeUnit(row.unit);

  if (!info) {
    checks.push({ id: "unknown-analyte", level: "warn", message: "Показатель не из справочника — диапазоны не проверены" });
  } else if (parsed) {
    const plausible = unit ? info.units[unit] : undefined;
    if (unit && !plausible) {
      checks.push({ id: "unexpected-unit", level: "warn", message: `Необычные единицы «${row.unit}» для этого показателя` });
    }
    if (plausible && (parsed.value < plausible[0] || parsed.value > plausible[1])) {
      checks.push({
        id: "implausible",
        level: "error",
        message: `Значение ${row.value_text} ${row.unit ?? ""} физически маловероятно (ожидается ${plausible[0]}–${plausible[1]}). Вероятно, потеряна запятая`,
      });
    }
  }

  if (range && range.low !== null && range.high !== null && range.low >= range.high) {
    checks.push({ id: "bad-range", level: "error", message: `Норма прочитана некорректно: нижняя граница ≥ верхней (${row.ref_text})` });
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
  return s
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length > 1)
    .sort();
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
    const match = short.every((w) => long.some((l) => l === w || (w.length <= 2 && l.startsWith(w[0])) || (l.length <= 2 && w.startsWith(l[0]))));
    if (!match) {
      checks.push({
        id: "patient-mismatch",
        level: "error",
        message: `Разные пациенты: «${named[0].patient_name}» (${named[0].file}) и «${named[i].patient_name}» (${named[i].file})`,
      });
    }
    const da = named[0].birth_date?.replace(/\D/g, "");
    const db = named[i].birth_date?.replace(/\D/g, "");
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
      suggested_value: null,
      checks,
      status: !hasError && !hasWarn && grounded ? "confirmed" : "needs_review",
    };
  });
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
