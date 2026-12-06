// Fresh research on the patient's problems, from PubMed (U.S. National Library of Medicine).
// Every article comes from the PubMed API itself, so links are real; the model only
//  1) turns the patient's problems into English search queries (citing the records they come from),
//  2) picks relevant ones among the articles PubMed returned and retells each abstract in 2 sentences.
// Only medical terms are sent to PubMed — no name, no values.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { MODEL } from "./extract.js";
import { numbersIn } from "./numbers.js";
import type { ReviewInput } from "./review.js";
import type { Check } from "./types.js";

export const MAX_STUDIES = 10;
const YEARS_BACK = 3;
const CANDIDATES_PER_PROBLEM = 8;
const MAX_PROBLEMS = 5;

// Strong study types only: systematic reviews, meta-analyses, RCTs, clinical guidelines.
const STUDY_FILTER =
  "(systematic review[pt] OR meta-analysis[pt] OR randomized controlled trial[pt] OR practice guideline[pt] OR guideline[pt]) AND english[la] AND hasabstract";

// ---------- step 1: problems → queries ----------

const EvidenceSchema = z.object({
  kind: z.enum(["lab", "item"]),
  series_key: z.string().nullable(),
  date: z.string().nullable(),
  doc: z.number().int().nullable(),
  quote: z.string().nullable(),
});

const ProblemsSchema = z.object({
  problems: z
    .array(
      z.object({
        label: z.string().describe("The problem in plain Russian, e.g. 'Субклинический гипотиреоз'"),
        query: z
          .string()
          .describe("PubMed search query in English: 2-6 key terms, MeSH terms welcome, adult population. No study-type filters, no dates."),
        evidence: z.array(EvidenceSchema).describe("Records this problem comes from: a diagnosis quote or out-of-range lab values"),
      }),
    )
    .describe(`At most ${MAX_PROBLEMS} problems, most important first`),
});

export type Problem = z.infer<typeof ProblemsSchema>["problems"][number];
export type ProblemFinder = (input: ReviewInput) => Promise<Problem[]>;

const PROBLEMS_SYSTEM = `From a person's confirmed medical records, list their current health problems to look up in medical literature.
Problems are: diagnoses written by doctors, and lab values currently or repeatedly outside the printed range.
Each problem must cite the records it comes from. Do not invent problems that are not in the records.
Combine closely related items into one problem (a diagnosis and the lab value that tracks it; include the prescribed drug in the query when relevant).`;

// ---------- step 2: pick + retell ----------

const SummariesSchema = z.object({
  studies: z.array(
    z.object({
      pmid: z.string(),
      relevant: z.boolean().describe("true if the study is about this problem in a population that fits an adult with these records"),
      summary: z
        .string()
        .describe("Exactly 2 sentences in simple Russian: what the study looked at and what it found. Only from the abstract; keep numbers exactly as in the abstract."),
    }),
  ),
});

export type RawSummary = z.infer<typeof SummariesSchema>["studies"][number];
export type Summarizer = (problem: string, articles: Article[]) => Promise<RawSummary[]>;

const SUMMARY_SYSTEM = `You retell medical research abstracts for a non-specialist, in simple Russian.
Rules: use only the abstract given; never add facts or advice; keep numbers exactly as in the abstract; exactly 2 sentences per study;
mark as not relevant studies about a different population (children, pregnancy, a specific disease the person does not have) or a different question.`;

export function createClaudeResearchModels(client = new Anthropic()): { findProblems: ProblemFinder; summarize: Summarizer } {
  async function parse<T>(system: string, user: string, format: ReturnType<typeof betaZodOutputFormat>): Promise<T> {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      output_config: { effort: "medium", format },
      messages: [{ role: "user", content: user }],
    });
    if (response.stop_reason === "refusal") throw new Error(`Модель отказалась: ${response.stop_details?.explanation ?? ""}`);
    if (response.stop_reason === "max_tokens") throw new Error("Ответ модели обрезан (max_tokens).");
    if (!response.parsed_output) throw new Error("Модель вернула ответ, не подходящий под схему.");
    return response.parsed_output as T;
  }
  return {
    findProblems: async (input) =>
      (await parse<z.infer<typeof ProblemsSchema>>(PROBLEMS_SYSTEM, `Records (JSON):\n${JSON.stringify(input)}`, betaZodOutputFormat(ProblemsSchema))).problems,
    summarize: async (problem, articles) =>
      (
        await parse<z.infer<typeof SummariesSchema>>(
          SUMMARY_SYSTEM,
          `Problem: ${problem}\n\nArticles:\n` + articles.map((a) => `PMID ${a.pmid}\nTitle: ${a.title}\nAbstract: ${a.abstract}`).join("\n\n"),
          betaZodOutputFormat(SummariesSchema),
        )
      ).studies,
  };
}

// ---------- PubMed client ----------

export interface Article {
  pmid: string;
  title: string;
  journal: string;
  year: string;
  pubdate: string; // yyyy/mm/dd for sorting
  types: string[];
  abstract: string;
}

export type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function decodeXml(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Abstracts by PMID from efetch XML; structured abstracts keep their section labels. */
export function parseAbstracts(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const art of xml.split("<PubmedArticle>").slice(1)) {
    const pmid = /<PMID[^>]*>(\d+)<\/PMID>/.exec(art)?.[1];
    const abs = /<Abstract>([\s\S]*?)<\/Abstract>/.exec(art)?.[1];
    if (!pmid || !abs) continue;
    const parts = [...abs.matchAll(/<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/g)].map((m) => {
      const label = /Label="([^"]+)"/.exec(m[1])?.[1];
      return (label ? `${label}: ` : "") + decodeXml(m[2]);
    });
    if (parts.length) out.set(pmid, parts.join(" "));
  }
  return out;
}

export class PubMed {
  private last = 0;
  constructor(private readonly fetcher: Fetcher = fetch as unknown as Fetcher, private readonly minGapMs = 400) {}

  private async get(path: string): Promise<string> {
    // NCBI allows 3 requests/second without a key.
    const wait = this.last + this.minGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
    const res = await this.fetcher(`${EUTILS}${path}&tool=health-kite`);
    if (!res.ok) throw new Error(`PubMed ответил ошибкой ${res.status}`);
    return res.text();
  }

  async search(query: string, sinceYear: number, max: number): Promise<string[]> {
    const term = `(${query}) AND ${STUDY_FILTER}`;
    const json = JSON.parse(
      await this.get(`esearch.fcgi?db=pubmed&retmode=json&sort=relevance&datetype=pdat&mindate=${sinceYear}&maxdate=3000&retmax=${max}&term=${encodeURIComponent(term)}`),
    );
    return (json.esearchresult?.idlist ?? []) as string[];
  }

  async fetch(pmids: string[]): Promise<Article[]> {
    if (pmids.length === 0) return [];
    const sum = JSON.parse(await this.get(`esummary.fcgi?db=pubmed&retmode=json&id=${pmids.join(",")}`));
    const abstracts = parseAbstracts(await this.get(`efetch.fcgi?db=pubmed&rettype=abstract&retmode=xml&id=${pmids.join(",")}`));
    const out: Article[] = [];
    for (const id of pmids) {
      const r = sum.result?.[id];
      const abstract = abstracts.get(id);
      if (!r || !abstract) continue;
      out.push({
        pmid: id,
        title: decodeXml(r.title ?? ""),
        journal: r.fulljournalname || r.source || "",
        year: /(\d{4})/.exec(r.pubdate ?? "")?.[1] ?? "",
        pubdate: (r.sortpubdate ?? "").slice(0, 10),
        types: r.pubtype ?? [],
        abstract,
      });
    }
    return out;
  }
}

// ---------- result + verification ----------

export interface Study {
  problem: string;
  pmid: string;
  title: string;
  journal: string;
  year: string;
  type: string;
  summary: string;
  url: string;
  checks: Check[];
}

export interface ResearchResult {
  created_at: string;
  model: string;
  data_hash: string;
  problems: { label: string; query: string }[];
  studies: Study[];
  notes: string[];
}

const TYPE_RU: [string, string][] = [
  ["Practice Guideline", "клинические рекомендации"],
  ["Guideline", "клинические рекомендации"],
  ["Meta-Analysis", "метаанализ"],
  ["Systematic Review", "систематический обзор"],
  ["Randomized Controlled Trial", "рандомизированное исследование"],
];
const TYPE_RANK = (types: string[]) => {
  const i = TYPE_RU.findIndex(([en]) => types.includes(en));
  return i < 0 ? TYPE_RU.length : i;
};
export const typeLabel = (types: string[]) => TYPE_RU.find(([en]) => types.includes(en))?.[1] ?? "исследование";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

function problemIsGrounded(p: Problem, input: ReviewInput): boolean {
  return p.evidence.some((e) =>
    e.kind === "lab"
      ? input.series.some((s) => s.key === e.series_key && s.points.some((pt) => pt.date === e.date))
      : input.documents.some((d) => d.doc === e.doc && d.items.some((i) => e.quote && norm(i.quote) === norm(e.quote))),
  );
}

/** First two sentences; numbers must exist in the abstract. */
export function checkSummary(summary: string, abstract: string): { text: string; checks: Check[] } {
  const sentences = summary.match(/[^.!?…]+[.!?…]+(\s|$)/g)?.map((s) => s.trim()) ?? [summary.trim()];
  const text = sentences.slice(0, 2).join(" ");
  const checks: Check[] = [];
  const absNums = new Set(numbersIn(abstract).map((n) => String(Number(n))));
  const missing = [...new Set(numbersIn(text).map((n) => String(Number(n))))].filter((n) => !absNums.has(n));
  if (missing.length) checks.push({ id: "summary-number", level: "warn", message: `Числа ${missing.join(", ")} нет в аннотации — сверьте по ссылке` });
  return { text, checks };
}

export interface ResearchDeps {
  findProblems: ProblemFinder;
  summarize: Summarizer;
  pubmed: PubMed;
  now?: Date;
  model?: string;
}

export async function findResearch(input: ReviewInput, dataHash: string, deps: ResearchDeps): Promise<ResearchResult> {
  const notes: string[] = [];
  const now = deps.now ?? new Date();
  const since = now.getUTCFullYear() - YEARS_BACK;

  const all = await deps.findProblems(input);
  const problems = all.filter((p) => problemIsGrounded(p, input)).slice(0, MAX_PROBLEMS);
  if (problems.length < all.length) notes.push(`Отброшено проблем без подтверждения в данных: ${all.length - problems.length}`);

  // Per problem: candidates from PubMed → model picks relevant ones and retells them.
  const perProblem: Study[][] = [];
  const seen = new Set<string>();
  for (const p of problems) {
    const ids = (await deps.pubmed.search(p.query, since, CANDIDATES_PER_PROBLEM)).filter((id) => !seen.has(id));
    const articles = await deps.pubmed.fetch(ids);
    if (articles.length === 0) {
      notes.push(`По теме «${p.label}» за ${YEARS_BACK} года не нашлось обзоров и исследований с аннотацией`);
      perProblem.push([]);
      continue;
    }
    const byId = new Map(articles.map((a) => [a.pmid, a]));
    const picked: Study[] = [];
    for (const s of await deps.summarize(p.label, articles)) {
      const a = byId.get(s.pmid); // the model can only choose among real PubMed results
      if (!a || !s.relevant || seen.has(a.pmid)) continue;
      seen.add(a.pmid);
      const { text, checks } = checkSummary(s.summary, a.abstract);
      picked.push({
        problem: p.label, pmid: a.pmid, title: a.title, journal: a.journal, year: a.year, type: typeLabel(a.types),
        summary: text, url: `https://pubmed.ncbi.nlm.nih.gov/${a.pmid}/`, checks,
      });
    }
    // Newest first; for the same date, the stronger kind of study (guideline > meta-analysis > review > RCT).
    picked.sort((x, y) => {
      const ax = byId.get(x.pmid)!, ay = byId.get(y.pmid)!;
      return ay.pubdate.localeCompare(ax.pubdate) || TYPE_RANK(ax.types) - TYPE_RANK(ay.types);
    });
    perProblem.push(picked);
  }

  // Round-robin across problems so every problem gets a share of the 10 places.
  const studies: Study[] = [];
  for (let i = 0; studies.length < MAX_STUDIES && perProblem.some((l) => l.length > i); i++) {
    for (const list of perProblem) if (list[i] && studies.length < MAX_STUDIES) studies.push(list[i]);
  }
  return {
    created_at: now.toISOString(),
    model: deps.model ?? MODEL,
    data_hash: dataHash,
    problems: problems.map((p) => ({ label: p.label, query: p.query })),
    studies,
    notes,
  };
}

