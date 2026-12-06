import { describe, expect, it } from "vitest";
import { renderDashboard } from "../src/dashboard.js";
import { checkSummary, findResearch, parseAbstracts, PubMed, type Fetcher, type Problem } from "../src/research.js";
import { buildReviewInput } from "../src/review.js";
import { openStore } from "../src/store.js";

function filled() {
  const s = openStore(":memory:");
  const base = { patient_name: "Іваненко Марія Петрівна", birth_date: "01.02.1980" };
  s.importConfirmed({ ...base, sample_date: "05.12.2025", rows: [{ analyte: "ТТГ", value_text: "4,6", unit: "мМО/л", ref_text: "0,4 - 4,0" }] });
  s.importConfirmed({
    doc_type: "doctor_conclusion", ...base, document_date: "20.12.2025", doctor_specialty: "ендокринолог",
    items: [{ section: "diagnosis", quote: "Субклінічний гіпотиреоз", icd10: "E02" }],
  });
  return s;
}

/** A fake PubMed: 12 articles per query, ids derived from the query. */
function fakePubMed(seen: string[]): PubMed {
  const db = new Map<string, { title: string; year: string; types: string[]; abstract: string }>();
  const fetcher: Fetcher = async (url) => {
    seen.push(decodeURIComponent(url));
    const u = new URL(url);
    const page = u.pathname.split("/").pop();
    if (page === "esearch.fcgi") {
      const q = u.searchParams.get("term")!;
      const prefix = q.includes("hypothyroid") ? "1" : "2";
      const ids = Array.from({ length: Number(u.searchParams.get("retmax")) }, (_, i) => `${prefix}00${i}`);
      ids.forEach((id, i) => db.set(id, {
        title: `Study ${id} &amp; more`, year: String(2024 + (i % 3)), types: i === 0 ? ["Meta-Analysis"] : ["Randomized Controlled Trial"],
        abstract: `Adults with the condition were studied. TSH fell by 1.2 mIU/L in ${id}. Third sentence here.`,
      }));
      return { ok: true, status: 200, text: async () => JSON.stringify({ esearchresult: { idlist: ids } }) };
    }
    const ids = u.searchParams.get("id")!.split(",");
    if (page === "esummary.fcgi") {
      const result: Record<string, unknown> = { uids: ids };
      for (const id of ids) {
        const a = db.get(id)!;
        result[id] = { title: a.title, fulljournalname: "Journal", pubdate: `${a.year} Jan`, sortpubdate: `${a.year}/01/0${id.slice(-1)} 00:00`, pubtype: a.types };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ result }) };
    }
    const xml = ids.map((id) => `<PubmedArticle><PMID Version="1">${id}</PMID><Abstract><AbstractText>${db.get(id)!.abstract}</AbstractText></Abstract></PubmedArticle>`).join("");
    return { ok: true, status: 200, text: async () => `<PubmedArticleSet>${xml}</PubmedArticleSet>` };
  };
  return new PubMed(fetcher, 0);
}

describe("PubMed parsing", () => {
  it("reads structured abstracts with labels and XML entities", () => {
    const xml = `<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">123</PMID><Article><Abstract>
      <AbstractText Label="BACKGROUND">TSH &lt; 10 &amp; FT4 normal.</AbstractText><AbstractText Label="RESULTS">No <i>benefit</i> &#x2014; 0.5%.</AbstractText>
      </Abstract></Article></MedlineCitation></PubmedArticle></PubmedArticleSet>`;
    expect(parseAbstracts(xml).get("123")).toBe("BACKGROUND: TSH < 10 & FT4 normal. RESULTS: No benefit — 0.5%.");
  });
  it("keeps summaries to 2 sentences and flags numbers that are not in the abstract", () => {
    const r = checkSummary("Исследовали 120 взрослых. ТТГ снизился на 1,2. Третье лишнее.", "We studied 120 adults; TSH fell by 1.2.");
    expect(r.text).toBe("Исследовали 120 взрослых. ТТГ снизился на 1,2.");
    expect(r.checks).toEqual([]);
    expect(checkSummary("ТТГ снизился на 3,5.", "TSH fell by 1.2.").checks[0].message).toContain("3.5");
  });
});

describe("finding research", () => {
  it("uses only real PubMed results, drops ungrounded problems, caps at 10, newest first per problem", async () => {
    const s = filled();
    const { input, hash } = buildReviewInput(s, 1);
    const doc = input.documents[0].doc;
    const seen: string[] = [];
    const problems: Problem[] = [
      { label: "Субклинический гипотиреоз", query: "subclinical hypothyroidism", evidence: [{ kind: "item", series_key: null, date: null, doc, quote: "Субклінічний гіпотиреоз" }] },
      { label: "Повышенный ТТГ", query: "elevated TSH adults", evidence: [{ kind: "lab", series_key: input.series[0].key, date: "2025-12-05", doc: null, quote: null }] },
      { label: "Диабет", query: "diabetes", evidence: [{ kind: "item", series_key: null, date: null, doc, quote: "Цукровий діабет" }] }, // not in the records
    ];
    const r = await findResearch(input, hash, {
      pubmed: fakePubMed(seen),
      now: new Date("2026-12-06T00:00:00Z"),
      findProblems: async () => problems,
      summarize: async (_p, articles) => [
        ...articles.map((a, i) => ({ pmid: a.pmid, relevant: i !== 1, summary: `Изучали взрослых. ТТГ снизился на 1,2 в ${a.pmid}. Лишнее.` })),
        { pmid: "99999999", relevant: true, summary: "Выдуманная статья." }, // not returned by PubMed
      ],
    });

    expect(r.problems.map((p) => p.label)).toEqual(["Субклинический гипотиреоз", "Повышенный ТТГ"]);
    expect(r.notes[0]).toContain("Отброшено проблем");
    expect(r.studies.length).toBeLessThanOrEqual(10);
    expect(r.studies.some((x) => x.pmid === "99999999")).toBe(false);
    expect(r.studies.some((x) => x.pmid === "1001")).toBe(false); // marked not relevant
    expect(r.studies.every((x) => x.url === `https://pubmed.ncbi.nlm.nih.gov/${x.pmid}/`)).toBe(true);
    expect(r.studies[0].summary.split(". ").length).toBe(2);
    expect(r.studies[0].title).toBe(`Study ${r.studies[0].pmid} & more`);
    // within one problem: newest first
    const first = r.studies.filter((x) => x.problem === "Субклинический гипотиреоз").map((x) => x.year);
    expect([...first].sort().reverse()).toEqual(first);
    // the second problem had the same query results → no duplicates
    expect(new Set(r.studies.map((x) => x.pmid)).size).toBe(r.studies.length);

    // Only medical terms leave the computer: no name, no values, recent years only.
    const all = seen.join("\n");
    expect(all).not.toContain("Іваненко");
    expect(all).not.toContain("4,6");
    expect(seen.filter((u) => u.includes("esearch")).every((u) => u.includes("mindate=2023") && u.includes("systematic review[pt]"))).toBe(true);
  });

  it("is stored and shown at the bottom of the page", async () => {
    const s = filled();
    const { input, hash, data } = buildReviewInput(s, 1);
    const doc = input.documents[0].doc;
    const r = await findResearch(input, hash, {
      pubmed: fakePubMed([]),
      findProblems: async () => [{ label: "Гипотиреоз", query: "subclinical hypothyroidism", evidence: [{ kind: "item", series_key: null, date: null, doc, quote: "Субклінічний гіпотиреоз" }] }],
      summarize: async (_p, articles) => articles.map((a) => ({ pmid: a.pmid, relevant: true, summary: "Первое. Второе." })),
    });
    s.saveResearch(1, r);
    data.research = { ...s.latestResearch<typeof r>(1)!, stale: false };
    const html = renderDashboard(data);
    expect(html).toContain("Свежие исследования по проблемам пациента");
    expect(html.indexOf("Свежие исследования")).toBeGreaterThan(html.indexOf("Заключения и исследования</h2>"));
    expect(html).toContain('"https://pubmed.ncbi.nlm.nih.gov/" + s.pmid + "/"'); // links are only rendered for PubMed ids
  });
});
