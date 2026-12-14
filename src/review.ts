// The overall review: Claude looks at ALL confirmed data together and writes observations
// and questions for the doctor. Guard rails:
//  - it gets only confirmed data, and no name (birth year only);
//  - arithmetic (changes, how often out of range) is done here in code, not by the model;
//  - every observation must cite records that exist in the data; citations are checked here;
//  - numbers in the text must come from the cited data; unsupported numbers are flagged;
//  - it is framed as observations and questions, never a diagnosis or a treatment change.
import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { buildDashboardData, type DashboardData } from "./dashboard.js";
import { MODEL } from "./extract.js";
import { numbersIn } from "./numbers.js";
import type { Check } from "./types.js";
import type { Store } from "./store.js";

// ---------- input ----------

export interface ReviewSeries {
  key: string;
  name: string;
  unit: string | null;
  points: { date: string; value_text: string; ref: string | null; out: "high" | "low" | null; doc: number }[];
  /** Computed here, so the model never has to do arithmetic. */
  summary: {
    count: number;
    first: { date: string; value_text: string };
    last: { date: string; value_text: string };
    change_pct: number | null;
    direction: "up" | "down" | "stable" | "single";
    out_of_range_count: number;
    last_out: "high" | "low" | null;
  };
}

export interface ReviewInput {
  birth_year: number | null;
  today: string;
  series: ReviewSeries[];
  documents: {
    doc: number;
    date: string;
    type: string;
    who: string | null;
    items: { section: string; quote: string; icd10: string | null; drug: string | null; dose: string | null }[];
  }[];
  /**
   * Drugs from the conclusions with the analytes they usually affect, and the values of those
   * analytes before the first prescription and after it — matched by date in code.
   * Prescription dates only: actual start/stop of intake is unknown.
   */
  medications: {
    name: string;
    prescriptions: { date: string; dose: string | null; doc: number }[];
    related: { series_key: string; before: { date: string; value_text: string } | null; after: { date: string; value_text: string }[] }[];
  }[];
}

export function buildReviewInput(store: Store, patientId: number, today = new Date().toISOString().slice(0, 10)): { input: ReviewInput; hash: string; data: DashboardData } {
  const data = buildDashboardData(store, patientId);
  const series: ReviewSeries[] = data.series.map((s) => {
    const nums = s.points.filter((p) => p.value !== null && p.cmp === null);
    const first = s.points[0];
    const last = s.points[s.points.length - 1];
    let change: number | null = null;
    let direction: ReviewSeries["summary"]["direction"] = "single";
    if (nums.length >= 2 && nums[0].value !== 0) {
      change = Math.round(((nums[nums.length - 1].value! - nums[0].value!) / Math.abs(nums[0].value!)) * 100);
      direction = Math.abs(change) < 5 ? "stable" : change > 0 ? "up" : "down";
    }
    return {
      key: s.key,
      name: s.name,
      unit: s.unit,
      points: s.points.map((p) => ({ date: p.date, value_text: p.text, ref: p.ref, out: p.out, doc: p.doc })),
      summary: {
        count: s.points.length,
        first: { date: first.date, value_text: first.text },
        last: { date: last.date, value_text: last.text },
        change_pct: change,
        direction,
        out_of_range_count: s.points.filter((p) => p.out).length,
        last_out: last.out,
      },
    };
  });
  const docs = new Map<number, ReviewInput["documents"][number]>();
  for (const i of data.items) {
    let d = docs.get(i.doc);
    if (!d) docs.set(i.doc, (d = { doc: i.doc, date: i.date, type: i.docType, who: i.who, items: [] }));
    d.items.push({ section: i.section, quote: i.quote, icd10: i.icd10, drug: i.drug, dose: i.dose });
  }
  const birth = /(\d{4})/.exec(store.getPatient(patientId)?.birth_date ?? "");
  const medications: ReviewInput["medications"] = data.courses.map((c) => ({
    name: c.name,
    prescriptions: c.events.map((e) => ({ date: e.date, dose: e.dose, doc: e.doc })),
    related: data.links
      .filter((l) => l.course === c.id && l.expected)
      .map((l) => ({
        series_key: l.series,
        before: l.before && { date: l.before.date, value_text: l.before.text },
        after: l.after.map((p) => ({ date: p.date, value_text: p.text })),
      })),
  }));
  const input: ReviewInput = { birth_year: birth ? Number(birth[1]) : null, today, series, documents: [...docs.values()], medications };
  // The hash ignores `today`: a review goes stale when the DATA changes, not the calendar.
  const hash = createHash("sha256").update(JSON.stringify({ ...input, today: null })).digest("hex");
  return { input, hash, data };
}

// ---------- the model's answer ----------

const EvidenceSchema = z.object({
  kind: z.enum(["lab", "item"]),
  series_key: z.string().nullable().describe("For kind=lab: the series `key` exactly as given"),
  date: z.string().nullable().describe("For kind=lab: the point's date (yyyy-mm-dd) exactly as given"),
  doc: z.number().int().nullable().describe("For kind=item: the document number"),
  quote: z.string().nullable().describe("For kind=item: the item's quote exactly as given"),
});

const FindingSchema = z.object({
  kind: z
    .enum(["trend", "out_of_range", "link", "follow_up", "medication"])
    .describe("trend = a value changing over time; out_of_range = currently outside the printed range; link = labs and a diagnosis/finding that relate; follow_up = a recommended control/test with or without a later record; medication = a prescribed drug in context of the labs"),
  severity: z.enum(["info", "attention", "discuss_soon"]),
  title: z.string().describe("Short headline in Russian, plain words"),
  explanation: z
    .string()
    .describe("2-4 sentences in simple Russian. Only facts from the cited records; any general medical knowledge must be marked as 'в целом' / 'обычно'. No diagnosis, no treatment or dose advice."),
  evidence: z.array(EvidenceSchema).describe("Every record the finding relies on. At least one."),
  question_for_doctor: z.string().nullable().describe("A question the patient could ask their doctor, in Russian"),
  group: z
    .enum(["priority", "risk", "recommendation", "other"])
    .nullable()
    .describe("Section of the review: priority = what to look at first; risk = a risk the records point to; recommendation = an additional test, examination, procedure or specialist visit to discuss with the doctor; other = the rest"),
  rec_type: z
    .enum(["lab", "exam", "procedure", "referral"])
    .nullable()
    .describe("For group=recommendation: lab = a lab test; exam = an imaging/functional examination; procedure = a procedure; referral = a visit to a specialist. Null otherwise"),
});

const ReviewSchema = z.object({
  summary: z.string().describe("3-5 sentences in simple Russian: the overall picture, calm and factual"),
  findings: z.array(FindingSchema),
  data_gaps: z.array(z.string()).describe("What is missing to judge better (e.g. no repeat test after a recommendation), in Russian"),
});

export type RawReview = z.infer<typeof ReviewSchema>;
export type Reviewer = (input: ReviewInput) => Promise<RawReview>;

const SYSTEM = `You help a person understand their own confirmed medical records before talking to their doctor.
You receive lab series (with trends already computed) and doctors' conclusions quoted word for word.
Rules:
- Use only the records given. Every finding must cite the exact records it relies on (series key + date, or document number + exact quote).
- Do not compute new numbers; use the values and the computed summaries as given.
- You are not making a diagnosis and not giving treatment advice. Never suggest starting, stopping or changing a drug or a dose.
- General medical knowledge is allowed only to explain how records relate, and must be marked as general ("в целом", "обычно").
- Write in simple, calm Russian without jargon; explain any medical term in plain words.
- Prefer few, meaningful findings over many trivial ones. If the data is too thin for a conclusion, say so in data_gaps.
- medications[].related pairs a drug with the analytes it usually affects, by date (values before the first prescription vs after). Only the prescription date is known, not when intake really started or stopped — say so, and never claim the drug caused a change.
- severity: discuss_soon only for a value far outside its range or a clear worsening trend; otherwise attention or info.
- Put every finding in a group: priority (what to look at first), risk (risks the records point to), recommendation (an additional lab test, examination, procedure or specialist visit worth discussing with the doctor — set rec_type), other.
- Recommendations are suggestions to discuss with the doctor, grounded in the cited records (a doctor's own unfulfilled recommendation, a value out of range, a finding with no follow-up); never a drug or a dose.`;

export function createClaudeReviewer(client = new Anthropic()): Reviewer {
  return async (input) => {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "high", format: betaZodOutputFormat(ReviewSchema) },
      messages: [{ role: "user", content: `Records (JSON):\n${JSON.stringify(input)}\n\nWrite the review.` }],
    });
    if (response.stop_reason === "refusal") {
      throw new Error(`Модель отказалась делать обзор: ${response.stop_details?.explanation ?? "без пояснения"}`);
    }
    if (response.stop_reason === "max_tokens") throw new Error("Ответ модели обрезан (max_tokens).");
    if (!response.parsed_output) throw new Error("Модель вернула ответ, не подходящий под схему.");
    return response.parsed_output;
  };
}

// ---------- verification ----------

export type FindingStatus = "verified" | "check" | "rejected";

export interface VerifiedFinding {
  kind: RawReview["findings"][number]["kind"];
  severity: RawReview["findings"][number]["severity"];
  title: string;
  explanation: string;
  question_for_doctor: string | null;
  /** Only the citations that exist in the data. */
  evidence: { kind: "lab" | "item"; label: string; doc: number; date: string }[];
  checks: Check[];
  status: FindingStatus;
  /** Section of the review (older reviews have none). */
  group?: "priority" | "risk" | "recommendation" | "other" | null;
  rec_type?: "lab" | "exam" | "procedure" | "referral" | null;
}

export interface VerifiedReview {
  created_at: string;
  model: string;
  data_hash: string;
  summary: string;
  summary_checks: Check[];
  findings: VerifiedFinding[];
  data_gaps: string[];
}

const canonNum = (s: string) => String(Number(s));

function allowedNumbers(input: ReviewInput, evidence: VerifiedFinding["evidence"], keys: Set<string>): Set<string> {
  const ok = new Set<string>();
  const add = (s: string | null | undefined) => numbersIn(s ?? "").forEach((n) => ok.add(canonNum(n)));
  for (const e of evidence) add(e.date.replace(/-/g, " "));
  for (const s of input.series) {
    if (!keys.has(s.key)) continue;
    for (const p of s.points) {
      add(p.value_text);
      add(p.ref);
      add(p.date.replace(/-/g, " "));
    }
    add(s.unit); // "10^9/л"
    if (s.summary.change_pct !== null) ok.add(canonNum(String(Math.abs(s.summary.change_pct))));
    ok.add(String(s.summary.count));
    ok.add(String(s.summary.out_of_range_count));
  }
  for (const d of input.documents) {
    if (!evidence.some((e) => e.kind === "item" && e.doc === d.doc)) continue;
    for (const i of d.items) [i.quote, i.icd10, i.dose].forEach(add);
  }
  return ok;
}

// Small counts and durations ("2 раза", "через 3 месяца", "за 5 лет") are ordinary words, not data —
// but only when such a word follows. "Ферритин 7 нг/мл" must come from the data.
const COUNT_WORD = /^(раз|раза|разів|месяц|месяца|месяцев|мес|місяц|місяці|місяців|год|года|лет|рік|роки|років|недел|неделю|недели|тижн|дн|день|дня|днів|анализ|аналіз|измерен|вимірюван|показател|документ|раз[аи]?)/i;

/** Numbers in the text that are not plain small counts/durations. */
export function dataNumbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.replace(/ /g, " ").matchAll(/(?<![\p{L}\d.,])(\d+(?:[.,]\d+)?)(\s*)(%|[\p{L}]+)?/gu)) {
    // The lookbehind skips digits that are part of a name, like "HbA1c" or "B12".
    const num = m[1].replace(",", ".");
    const next = m[3] ?? "";
    const small = /^\d+$/.test(num) && Number(num) <= 12;
    if (small && next && COUNT_WORD.test(next)) continue;
    out.push(num);
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export function verifyReview(raw: RawReview, input: ReviewInput, dataHash: string, model = MODEL): VerifiedReview {
  const findings = raw.findings.map((f): VerifiedFinding => {
    const checks: Check[] = [];
    const evidence: VerifiedFinding["evidence"] = [];
    const keys = new Set<string>();
    let bad = 0;
    for (const e of f.evidence) {
      if (e.kind === "lab") {
        const s = input.series.find((x) => x.key === e.series_key);
        const p = s?.points.find((x) => x.date === e.date);
        if (!s || !p) {
          bad++;
          continue;
        }
        keys.add(s.key);
        evidence.push({ kind: "lab", label: `${s.name}: ${p.value_text} ${s.unit ?? ""}`.trim(), doc: p.doc, date: p.date });
      } else {
        const d = input.documents.find((x) => x.doc === e.doc);
        const it = d?.items.find((x) => e.quote && norm(x.quote) === norm(e.quote));
        if (!d || !it) {
          bad++;
          continue;
        }
        evidence.push({ kind: "item", label: `«${it.quote}»`, doc: d.doc, date: d.date });
      }
    }
    if (evidence.length === 0) {
      checks.push({ id: "no-evidence", level: "error", message: "Ни одна ссылка не найдена в данных — вывод отброшен" });
    } else if (bad > 0) {
      checks.push({ id: "bad-evidence", level: "warn", message: `${bad} ссылк(и) не найдены в данных и убраны` });
    } else {
      checks.push({ id: "evidence-ok", level: "ok", message: "Все ссылки найдены в подтверждённых данных" });
    }

    if (evidence.length > 0) {
      const ok = allowedNumbers(input, evidence, keys);
      const text = `${f.title} ${f.explanation} ${f.question_for_doctor ?? ""}`;
      const unsupported = [...new Set(dataNumbersIn(text).map(canonNum))].filter((n) => !ok.has(n));
      if (unsupported.length > 0) {
        checks.push({
          id: "unsupported-number",
          level: "warn",
          message: `В тексте есть числа, которых нет в процитированных данных: ${unsupported.join(", ")}`,
        });
      }
    }
    const status: FindingStatus = evidence.length === 0 ? "rejected" : checks.some((c) => c.level === "warn") ? "check" : "verified";
    return {
      kind: f.kind, severity: f.severity, title: f.title, explanation: f.explanation, question_for_doctor: f.question_for_doctor, evidence, checks, status,
      group: f.group ?? null, rec_type: f.group === "recommendation" ? (f.rec_type ?? null) : null,
    };
  });

  // The summary cites nothing, so its numbers must exist somewhere in the data.
  const everything = allowedNumbers(
    input,
    input.documents.map((d) => ({ kind: "item" as const, label: "", doc: d.doc, date: d.date })),
    new Set(input.series.map((s) => s.key)),
  );
  const summaryUnsupported = [...new Set(dataNumbersIn(raw.summary).map(canonNum))].filter((n) => !everything.has(n));
  const summary_checks: Check[] = summaryUnsupported.length
    ? [{ id: "unsupported-number", level: "warn", message: `В общем описании есть числа, которых нет в данных: ${summaryUnsupported.join(", ")}` }]
    : [];

  const order = { discuss_soon: 0, attention: 1, info: 2 } as const;
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    created_at: new Date().toISOString(),
    model,
    data_hash: dataHash,
    summary: raw.summary,
    summary_checks,
    findings,
    data_gaps: raw.data_gaps,
  };
}
