// Operations and procedures from the doctors' documents: what was done, when, and with what result.
// Only what the documents say was DONE: a report of the procedure (its protocol, a discharge) or a later mention
// with the exact date. Planned or offered procedures (recommendations, "zvažuje", "nabídnuta") are left out.

export interface ProcItem { date: string; doc: number; who: string | null; section: string; quote: string }

export interface ProcKind { id: string; title: string; cs: string; re: RegExp; not?: RegExp }

/** More specific kinds first: a cataract operation is not counted again as an «operation». */
export const PROC_KINDS: ProcKind[] = [
  { id: "cardioversion", title: "Электрическая кардиоверсия (восстановление ритма разрядом)", cs: "Elektrická kardioverze", re: /\b(?:re)?EKV\b|kardiover|\bverz[ei]\b|výboj/i },
  { id: "coronarography", title: "Коронарография (проверка сосудов сердца катетером)", cs: "Koronarografie (SKG)", re: /\bSKG\b|koronarograf/i },
  { id: "pci", title: "Стентирование сосудов сердца (PCI)", cs: "PCI (stent)", re: /\bPCI\b|\bstent/i, not: /bez\s+PCI|snad\s+bez/i },
  { id: "ablation", title: "Катетерная абляция", cs: "Katetrizační ablace", re: /ablac|izolac\w*\s+plicních\s+žil/i, not: /nabídnut|zvažuj|souhlas/i },
  { id: "pacemaker", title: "Кардиостимулятор / дефибриллятор", cs: "Kardiostimulátor / ICD", re: /kardiostimul|pacemaker|\bICD\b|\bCRT\b/i },
  { id: "cataract", title: "Операция катаракты", cs: "Operace katarakty", re: /katarakt|fakoemulz|\bIOL\b|Implantace čočky/i },
  { id: "surgery", title: "Операция", cs: "Operace", re: /operac|operační|plastik|ektomi|resekc/i, not: /operační\s+diagnóz|kontraindikace|zvažuje|k plastice|indikac/i },
];

/** Words that the statement reports a procedure as done, not planned. */
const DONE_RE = /proveden|\bOperace\s*:|Operační výkon|Datum operace|nastolen|výboj|\bst\.?\s*p\.|\bstp\b|úspěšn|\bpo\s+(?:re)?EKV|Průběh operace|s\s+nevýznamným|nálezem/i;
/** Lines of the procedure's own report that tell how it went. */
const RESULT_RE = /průběh|pooperač|bez komplikac|\bOko\s*:|sinus|\bSR\b|po verzi|vzbuzen|nevýznam|úspěšn|recidiv|nastolen|Datum operace|Operační výkon|Metoda|Typ IOL|stabilní dimit/i;

const FULL_DATE_RE = /(?<![\d])(\d{1,2})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{4}|\d{2})(?![\d])/;

/** "24/4/2022", "30.5.2022", "06.01.26", "5/10/22" → ISO; null when there is no full date. */
export function fullDate(q: string): string | null {
  const m = FULL_DATE_RE.exec(q);
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]);
  let y = Number(m[3]);
  if (m[3].length === 2) y += 2000;
  if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 1950 || y > 2100) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function procKind(q: string): ProcKind | null {
  for (const k of PROC_KINDS) if (k.re.test(q) && !(k.not && k.not.test(q))) return k;
  return null;
}

export interface Procedure {
  kind: string;
  title: string;
  title_cs: string;
  date: string;
  /** true — the date is the date of the document (the procedure itself is not dated in the text). */
  date_from_doc: boolean;
  /** Where it is described: the report first, then later mentions. */
  docs: number[];
  /** What the documents say about it and its result, each statement once, the report first. */
  lines: { text: string; doc: number; date: string }[];
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function procedures(items: ProcItem[]): Procedure[] {
  type Src = { kind: ProcKind; date: string; explicit: boolean; report: boolean; doc: number; lines: ProcItem[] };
  const srcs: Src[] = [];
  // a) the report of the procedure: a document whose own findings say it was done
  const byDoc = new Map<number, ProcItem[]>();
  for (const i of items) (byDoc.get(i.doc) ?? byDoc.set(i.doc, []).get(i.doc)!).push(i);
  for (const [doc, list] of byDoc) {
    const own = list.filter((i) => i.section === "finding" || i.section === "conclusion");
    const seen = new Set<string>();
    for (const i of own) {
      const k = procKind(i.quote);
      if (!k || seen.has(k.id) || !DONE_RE.test(i.quote)) continue;
      // "Průběh operace" in a cataract protocol is that operation, not another one
      if (k.id === "surgery" && srcs.some((x) => x.doc === doc && x.report)) continue;
      seen.add(k.id);
      const related = own.filter((x) => procKind(x.quote)?.id === k.id || RESULT_RE.test(x.quote));
      const dated = related.map((x) => fullDate(x.quote)).find((d) => d !== null) ?? null;
      srcs.push({ kind: k, date: dated ?? i.date, explicit: !!dated, report: true, doc, lines: related });
    }
  }
  // b) a later mention with the exact date: "SKG s nevýznamným nálezem 24/4/2022", "EKV 30/5/2022 - časná recidiva"
  for (const i of items) {
    if (i.section === "recommendation" || i.section === "medication") continue;
    const k = procKind(i.quote);
    const d = fullDate(i.quote);
    if (!k || !d || d > i.date) continue;
    srcs.push({ kind: k, date: d, explicit: true, report: false, doc: i.doc, lines: [i] });
  }
  // one procedure per kind within 3 days; the exact date written in the text wins over a document date
  const out: (Procedure & { _explicit: boolean })[] = [];
  for (const s of srcs.sort((a, b) => Number(b.report) - Number(a.report) || a.date.localeCompare(b.date))) {
    let p = out.find((x) => x.kind === s.kind.id && days(x.date, s.date) <= 3);
    if (!p) {
      p = { kind: s.kind.id, title: s.kind.title, title_cs: s.kind.cs, date: s.date, date_from_doc: !s.explicit, docs: [], lines: [], _explicit: s.explicit };
      out.push(p);
    } else if (s.explicit && !p._explicit) { p.date = s.date; p.date_from_doc = false; p._explicit = true; }
    if (!p.docs.includes(s.doc)) p.docs.push(s.doc);
    for (const l of s.lines) {
      // the same statement copied into later documents (sometimes with more text after it) once
      const n = norm(l.quote).slice(0, 60);
      if (p.lines.some((x) => norm(x.text).slice(0, 60) === n)) continue;
      // later mentions: at most 3, the report says the most
      if (!s.report && p.lines.filter((x) => x.doc !== p!.docs[0]).length >= 3) continue;
      p.lines.push({ text: l.quote, doc: l.doc, date: l.date });
    }
  }
  return out.map(({ _explicit, ...p }) => { void _explicit; return p; }).sort((a, b) => b.date.localeCompare(a.date));
}
