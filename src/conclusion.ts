// Doctor's conclusions and imaging reports. Free text cannot be checked like numbers in a table,
// so the model must return every statement as a WORD-FOR-WORD quote, and each quote is looked up
// in the deterministic reading (OCR / PDF text). A statement that is not on the page is not accepted.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { documentContent, MODEL, type PageInput } from "./extract.js";
import { numbersIn } from "./numbers.js";
import { foldCode, locateByName, matchQuote, normWord, unionBox } from "./textmatch.js";
import type { Bbox, Check, ConclusionExtraction, ConclusionItem, DocType, Evidence, TextToken, VerifiedItem } from "./types.js";

const ItemSchema = z.object({
  section: z
    .enum(["complaint", "anamnesis", "finding", "diagnosis", "medication", "recommendation", "conclusion"])
    .describe("complaint = жалобы; anamnesis = анамнез; finding = objective/instrumental findings; diagnosis = диагноз; medication = a prescribed drug; recommendation = other advice, tests, follow-up; conclusion = заключение of an imaging study"),
  quote: z
    .string()
    .describe("The statement copied WORD FOR WORD from the document, one statement per item, as short as possible but complete. Never paraphrase, translate or fix spelling."),
  icd10: z.string().nullable().describe("ICD-10 code ONLY if it is printed next to this diagnosis; otherwise null. Never infer a code."),
  drug: z.string().nullable().describe("For medication: drug name exactly as written; else null"),
  dose: z.string().nullable().describe("For medication: dose and schedule exactly as written (e.g. '5 мг 1 р/д утром'); else null"),
  page: z.number().int().describe("1-based page number"),
  legible: z.boolean().describe("false if any word of the quote is uncertain (e.g. handwriting)"),
});

export const ConclusionSchema = z.object({
  patient_name: z.string().nullable(),
  birth_date: z.string().nullable(),
  document_date: z.string().nullable().describe("Date of the visit/study as printed"),
  institution: z.string().nullable(),
  doctor_specialty: z.string().nullable().describe("e.g. 'кардиолог', 'ендокринолог', as printed"),
  doctor_name: z.string().nullable(),
  study_type: z.string().nullable().describe("For instrumental studies only: what was examined, as printed"),
  items: z.array(ItemSchema),
  notes: z.array(z.string()).describe("Parts that could not be read (handwriting, stamps over text, cut off)"),
});

const SYSTEM = `You transcribe medical conclusions and instrumental study reports into structured data.
Rules:
- Every item's quote must be copied word for word from the document. No paraphrasing, no summarizing, no translation.
- Do not add diagnoses, codes, drugs or advice that are not written in the document. Do not use medical knowledge to fill gaps.
- If a word is unclear (handwriting, stamp), set legible=false and add a note; do not guess the word.
- Split lists into separate items: one diagnosis, one drug or one recommendation per item.
- Text may be in Ukrainian, Russian or English; keep the original language.`;

export type ConclusionExtractor = (input: PageInput, docType: DocType) => Promise<ConclusionExtraction>;

export function createClaudeConclusionExtractor(client = new Anthropic()): ConclusionExtractor {
  return async (input, docType) => {
    const content = documentContent(input);
    content.push({
      type: "text",
      text:
        docType === "imaging_report"
          ? "This is an instrumental study report. Transcribe its findings and conclusion."
          : "This is a doctor's conclusion. Transcribe complaints, history, findings, diagnoses, medications and recommendations.",
    });
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "high", format: betaZodOutputFormat(ConclusionSchema) },
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") {
      throw new Error(`Модель отказалась обработать документ: ${response.stop_details?.explanation ?? "без пояснения"}`);
    }
    if (response.stop_reason === "max_tokens") throw new Error("Ответ модели обрезан (max_tokens).");
    if (!response.parsed_output) throw new Error("Модель вернула ответ, не подходящий под схему.");
    return response.parsed_output;
  };
}

// ---------- verification ----------

export const QUOTE_OK = 0.85;
export const QUOTE_WEAK = 0.6;
const ICD10_RE = /^[A-TV-Z]\d{2}(\.\d{1,2})?$/;

function sameQuote(a: ConclusionItem, b: ConclusionItem): boolean {
  if (a.section !== b.section) return false;
  const tokens = b.quote.split(/\s+/).map((t, i) => ({ text: t, page: 1, line: 0, confidence: 100, i }));
  return matchQuote(a.quote, tokens).score >= 0.8;
}

export function verifyConclusion(passes: ConclusionExtraction[], evidence: Evidence): { items: VerifiedItem[]; documentChecks: Check[] } {
  const [first, ...rest] = passes;
  const src = evidence.source === "ocr" ? "OCR" : "тексте PDF";
  const evidenceCodes = new Set(evidence.tokens.map((t) => foldCode(t.text)));
  const all: { item: ConclusionItem; checks: Check[] }[] = first.items.map((item) => ({ item, checks: [] }));

  // Agreement between independent readings: catches omissions and invented items.
  rest.forEach((pass, pi) => {
    for (const entry of all) {
      if (!pass.items.some((o) => sameQuote(entry.item, o))) {
        entry.checks.push({ id: "pass-missing", level: "warn", message: `Повторное чтение №${pi + 2} не выписало этот пункт` });
      }
    }
    for (const o of pass.items) {
      if (!all.some((e) => sameQuote(e.item, o))) {
        all.push({ item: o, checks: [{ id: "pass-only-later", level: "warn", message: `Пункт выписало только чтение №${pi + 2}` }] });
      }
    }
  });

  /** Words found of a half-read quote, per item: used below to place it between its neighbours. */
  const partial: TextToken[][] = [];
  const items = all.map(({ item, checks }, idx): VerifiedItem => {
    const m = matchQuote(item.quote, evidence.tokens);
    partial[idx] = m.score >= 0.5 ? m.tokens.filter((t) => t.page === item.page && t.bbox) : [];
    // Not found word for word, but its own name is on exactly one line (OCR misread "SP100" as "SP400"):
    // show that line so a person can check it, instead of calling the quote invented.
    const byName = m.score < QUOTE_OK && !m.located ? locateByName(item.quote, evidence.tokens, item.page) : null;
    if (m.score >= QUOTE_OK) {
      checks.push({ id: "quote-found", level: "ok", message: `Цитата найдена в ${src} (${Math.round(m.score * 100)}% слов)` });
    } else if (byName) {
      checks.push({ id: "quote-line-misread", level: "warn", message: `Строка найдена по названию, но OCR прочёл её с ошибками («${byName.seen}») — сверьте с фрагментом` });
    } else if (m.score >= QUOTE_WEAK) {
      checks.push({ id: "quote-partial", level: "warn", message: `Цитата найдена в ${src} лишь частично (${Math.round(m.score * 100)}% слов) — сверьте с оригиналом` });
    } else if (m.located && m.missingNumbers?.length) {
      // The line is certainly found (its unique words are there); only the number was read differently.
      checks.push({
        id: "quote-number-misread",
        level: "error",
        message: `Строка найдена в ${src}, но число ${item.quote.split(/\s+/).filter((w) => m.missingNumbers!.includes(normWord(w))).join(", ") || m.missingNumbers.join(", ")} ${src === "OCR" ? "OCR прочёл" : "в тексте записано"} иначе — сверьте число с фрагментом`,
      });
    } else {
      checks.push({ id: "quote-not-found", level: "error", message: `Цитаты нет в ${src} (${Math.round(m.score * 100)}% слов) — возможна выдумка или неразборчивый почерк` });
    }
    if (!item.legible) checks.push({ id: "illegible", level: "error", message: "Модель не уверена в части слов" });

    if (item.icd10) {
      const code = item.icd10.trim().toUpperCase();
      if (!ICD10_RE.test(code)) {
        checks.push({ id: "icd-format", level: "error", message: `«${item.icd10}» не похоже на код МКБ-10` });
      } else if (!evidenceCodes.has(foldCode(code))) {
        checks.push({ id: "icd-not-printed", level: "error", message: `Кода ${code} нет в ${src} — код мог быть додуман` });
      } else {
        checks.push({ id: "icd-printed", level: "ok", message: `Код ${code} напечатан в документе` });
      }
    }
    if (item.dose) {
      const quoteNums = new Set(numbersIn(item.quote));
      const missing = numbersIn(item.dose).filter((n) => !quoteNums.has(n));
      if (missing.length > 0) {
        checks.push({ id: "dose-not-in-quote", level: "error", message: `Числа дозы ${missing.join(", ")} нет в цитате — доза могла быть искажена` });
      }
    }
    if (item.drug && !item.quote.toLowerCase().includes(item.drug.toLowerCase().slice(0, Math.min(5, item.drug.length)))) {
      checks.push({ id: "drug-not-in-quote", level: "warn", message: `Название «${item.drug}» не видно в цитате` });
    }

    const hasError = checks.some((c) => c.level === "error");
    const hasWarn = checks.some((c) => c.level === "warn");
    return {
      ...item,
      match: m.score,
      // A crop is shown only where the quote was really found: a "closest" other line would mislead.
      // Partial matches share common words with neighbouring lines ("Anti … negativní"): a crop is shown
      // only when the quote's own distinctive words are at that place.
      box: byName
        ? unionBox(byName.tokens)
        : m.score >= QUOTE_OK || m.located || (m.score >= QUOTE_WEAK && (!m.rareTotal || (m.rareHere ?? 0) > 0))
          ? unionBox(m.tokens.filter((t) => t.page === item.page))
          : null,
      checks,
      status: hasError || hasWarn ? "needs_review" : "confirmed",
    };
  });

  // A half-read short quote ("Trias bpn" read as "nas bpn") gets no crop above. Its found words show its line
  // when they stand between the previous and the next located item of the page: items come in document order.
  const cy = (b: Bbox) => (b.y0 + b.y1) / 2;
  items.forEach((it, i) => {
    if (it.box || !partial[i]?.length) return;
    const prev = items.slice(0, i).reverse().find((x) => x.box && x.page === it.page);
    const next = items.slice(i + 1).find((x) => x.box && x.page === it.page);
    const found = unionBox(partial[i]);
    if (!prev || !next || !found || !(cy(found) > prev.box!.y1 && cy(found) < next.box!.y0)) return;
    const lines = new Set(partial[i].map((t) => t.line));
    it.box = unionBox(evidence.tokens.filter((t) => t.page === it.page && lines.has(t.line)));
  });

  const documentChecks: Check[] = [];
  if (!items.some((i) => i.section === "diagnosis" || i.section === "conclusion")) {
    documentChecks.push({ id: "no-diagnosis", level: "warn", message: "Не найдено ни диагноза, ни заключения — проверьте, всё ли прочитано" });
  }
  return { items, documentChecks };
}
