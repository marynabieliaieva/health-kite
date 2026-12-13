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
  { id: "ablation", title: "Катетерная абляция", cs: "Katetrizační ablace", re: /ablac|izolac\w*\s+plicních\s+žil/i, not: /nabídnut|zvažuj|souhlas|VSAP|\bVS[AMP]\b|\bkt\b|varix|EVLT/i },
  { id: "pacemaker", title: "Кардиостимулятор / дефибриллятор", cs: "Kardiostimulátor / ICD", re: /kardiostimul|pacemaker|\bICD\b|\bCRT\b/i },
  { id: "cataract", title: "Операция катаракты", cs: "Operace katarakty", re: /katarakt|fakoemulz|\bIOL\b|Implantace čočky/i },
  // "koloskopována nebyla", "ke koloskopii 2034", "ko. koloskopie za 10 let" — not done / planned
  { id: "colonoscopy", title: "Колоноскопия (осмотр кишечника), удаление полипов", cs: "Koloskopie", re: /kolonoskop|koloskop|polypektom|excis\w*\s+(?:\p{L}+\s+){0,2}(?:polyp|polip|adenom)/iu, not: /koloskopován\w*\s+nebyl|nebyl\w*\s+koloskop|ke\s+koloskopii|ko\.\s*koloskop|kontroln\w*\s+koloskop|koloskopi\w*\s+za\s+\d|děloh|uter/i },
  // a joint injection: hyaluronic acid into the knee ("viskosuplementace Hyalone i.a.", "Quickclean i.a. v LA")
  { id: "joint_injection", title: "Укол в сустав (внутрисуставное введение)", cs: "Intraartikulární aplikace (obstřik kloubu)", re: /viskosuplement|\bi\.\s?a\.|intraartikul|obstřik|Hyalone|Quickclean/i, not: /v\s+plánu|plánuj|k\s+aplikaci|zvažuj|nabídnut/i },
  { id: "thyroidectomy", title: "Удаление щитовидной железы", cs: "Tyreoidektomie / strumektomie", re: /(?:st\.?\s*p\.?|\bpo|\b\d{4})\s*TTE\b|\bTTE\s+(?:pro|v\s+\d{4}|\d{4})|thyreoidektom|tyreoidektom|strumektom/i, not: /echo/i },
  { id: "hysterectomy", title: "Удаление матки (гистерэктомия)", cs: "Hysterektomie", re: /\bHYE\b|hysterektom/i },
  { id: "infusions", title: "Курс капельниц (инфузий)", cs: "Série infuzí", re: /infuz/i, not: /zopakuj|naplánov|doporuč/i },
  { id: "surgery", title: "Операция", cs: "Operace", re: /operac|operační|plastik|ektomi|resekc|EVLT|(?:VSAP|\bVS[AM]\b)[^.]*ablac/i, not: /operační\s+diagnóz|kontraindikace|zvažuje|k plastice|indik|operace\s*:?\s*(?:0|neguje|žádné|nebyl)/i },
];

/** Words that an undated mention reports something done. */
const DONE_WORDS_RE = /\bst\.?\s*p\.|\bstp\b|\bstav\s+po\b|\bst\.\s*po\b|\bpo\s+\p{L}|absolvoval|proveden|\bOperace\s*:|\boperace\s+-/iu;

/** Done once in a life: every mention is the same operation, whatever year each document writes. */
const ONCE = new Set(["thyroidectomy", "hysterectomy"]);
/** A study whose whole document is the protocol of the procedure ("Koloskopické vyšetření"). */
const REPORT_STUDY: [RegExp, string][] = [[/kolonoskop|koloskop/i, "colonoscopy"]];

/** Words that the statement reports a procedure as done, not planned. */
const DONE_RE = /proveden|excis\w*|polypektom|absolvoval|\bOperace\s*:|Operační výkon|Datum operace|nastolen|výboj|\bst\.?\s*p\.|\bstp\b|úspěšn|\bpo\s+(?:re)?EKV|Průběh operace|s\s+nevýznamným|nálezem/i;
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
  /** ISO date, or only "yyyy-mm" / "yyyy" when the documents write no more; "" when no document dates it (see `before`). */
  date: string;
  /** true — the date is the date of the document (the procedure itself is not dated in the text). */
  date_from_doc: boolean;
  /** Not dated anywhere: done before this date (the first document that mentions it). */
  before: string | null;
  /** Where it is described: the report first, then later mentions. */
  docs: number[];
  /** What the documents say about it and its result, each statement once, the report first. */
  lines: { text: string; doc: number; date: string }[];
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** "V 5/26 absolvovala" → "2026-05", "HYE cum AT 2018" → "2018"; a full date first. Never later than the document. */
export function anyDate(q: string, docDate: string): string | null {
  const full = fullDate(q);
  if (full) return full <= docDate ? full : null;
  const my = /(?<![\d./])(\d{1,2})\s*\/\s*(\d{4}|\d{2})(?![\d./])/.exec(q);
  if (my) {
    const mo = Number(my[1]);
    const y = my[2].length === 2 ? 2000 + Number(my[2]) : Number(my[2]);
    const iso = `${y}-${String(mo).padStart(2, "0")}`;
    if (mo >= 1 && mo <= 12 && y >= 1950 && iso <= docDate.slice(0, 7)) return iso;
  }
  const y = /(?<![\d./])(19[5-9]\d|20\d\d)(?![\d./])/.exec(q);
  if (y && y[1] <= docDate.slice(0, 4)) return y[1];
  return null;
}

/** Two dates of the same procedure: within 3 days, or one only a coarser form of the other ("2026-05" and "2026-05-12"). */
const sameWhen = (a: string, b: string) =>
  a.length === 10 && b.length === 10 ? days(a, b) <= 3 : a.startsWith(b) || b.startsWith(a);

/** Parts of a statement that may each name another operation: "operace - HYE cum AT 2018, strumektomie 2020, op. varixů". */
const parts = (q: string) => q.split(/[,;]\s*/).map((p) => p.trim()).filter(Boolean);

export function procedures(items: ProcItem[]): Procedure[] {
  type Src = { kind: ProcKind; date: string; explicit: boolean; report: boolean; doc: number; docDate: string; lines: ProcItem[]; strict: boolean };
  const srcs: Src[] = [];
  // a) the report of the procedure: a document whose own findings say it was done
  const byDoc = new Map<number, ProcItem[]>();
  for (const i of items) (byDoc.get(i.doc) ?? byDoc.set(i.doc, []).get(i.doc)!).push(i);
  for (const [doc, list] of byDoc) {
    const own = list.filter((i) => i.section === "finding" || i.section === "conclusion");
    const seen = new Set<string>();
    // the whole document is the protocol: "Koloskopické vyšetření" — its conclusion is the result
    const study = REPORT_STUDY.find(([re]) => list[0].who && re.test(list[0].who));
    if (study && own.length) {
      const k = PROC_KINDS.find((x) => x.id === study[1])!;
      seen.add(k.id);
      // the conclusion of the procedure itself, not of a study done together with it ("+ UZ břicha": liver, pancreas)
      const lines = own.filter((x) => x.section === "conclusion" && (procKind(x.quote)?.id === k.id || /sigm|rekt|kolon|střev|divertik|hemor|polyp|polip|anál/i.test(x.quote))).concat(own.filter((x) => x.section === "finding" && procKind(x.quote)?.id === k.id));
      srcs.push({ kind: k, date: list[0].date, explicit: false, report: true, doc, docDate: list[0].date, lines: lines.length ? lines : own.slice(0, 3), strict: false });
    }
    for (const i of own) {
      const k = procKind(i.quote);
      if (!k || seen.has(k.id) || !DONE_RE.test(i.quote)) continue;
      // "Průběh operace" in a cataract protocol is that operation, not another one
      if (k.id === "surgery" && srcs.some((x) => x.doc === doc && x.report)) continue;
      seen.add(k.id);
      const related = own.filter((x) => procKind(x.quote)?.id === k.id || RESULT_RE.test(x.quote));
      const dated = related.map((x) => fullDate(x.quote)).find((d) => d !== null) ?? null;
      srcs.push({ kind: k, date: dated ?? i.date, explicit: !!dated, report: true, doc, docDate: i.date, lines: related, strict: false });
    }
    // an injection given at this visit: written in the drug list of the visit ("Quickclean i.a. v LA, manip.")
    for (const i of list) {
      const k = i.section === "medication" ? procKind(i.quote) : null;
      if (!k || k.id !== "joint_injection" || seen.has(k.id)) continue;
      seen.add(k.id);
      srcs.push({ kind: k, date: i.date, explicit: false, report: true, doc, docDate: i.date, lines: [i], strict: false });
    }
  }
  // b) a later mention: with the exact date ("SKG s nevýznamným nálezem 24/4/2022"), with a month or year only
  //    ("strumektomie 2020", "V 5/26 absolvovala sérii infuzí"), or without a date ("St.p. operaci katarakty bilat.")
  const undated: Src[] = [];
  const reportDocs = new Set(srcs.filter((s) => s.report).map((s) => s.doc));
  for (const i of items) {
    if (i.section === "recommendation" || i.section === "medication") continue;
    const whole = procKind(i.quote);
    const wholeDate = fullDate(i.quote);
    if (whole && wholeDate) {
      if (wholeDate <= i.date) srcs.push({ kind: whole, date: wholeDate, explicit: true, report: false, doc: i.doc, docDate: i.date, lines: [i], strict: false });
      continue;
    }
    const seen = new Set<string>();
    for (const part of parts(i.quote)) {
      const k = procKind(part);
      if (!k || seen.has(k.id)) continue;
      seen.add(k.id);
      // a part without its own date takes the date of the statement when that is its only one: "Operace, úrazy: 2020 TTE, hysterektomie" — no
      const d = anyDate(part, i.date);
      // "Po viskosuplementaci zlepšení": done BEFORE this visit, not at it
      const strict = /\bpo\s+\p{L}/iu.test(part) && !d;
      const s: Src = { kind: k, date: d ?? "", explicit: !!d, report: false, doc: i.doc, docDate: i.date, lines: [i], strict };
      if (d) srcs.push(s);
      // an undated line of a protocol belongs to that protocol ("Průběh operace: bez komplikací" in a cataract report)
      else if (!((i.section === "finding" || i.section === "conclusion") && reportDocs.has(i.doc))) undated.push(s);
    }
  }
  // one procedure per kind and date; the exact date written in the text wins over a document date
  type Out = Procedure & { _explicit: boolean; _votes: Map<string, number> };
  const out: Out[] = [];
  const addLines = (p: Out, s: Src) => {
    if (!p.docs.includes(s.doc)) p.docs.push(s.doc);
    for (const l of s.lines) {
      // the same statement copied into later documents (sometimes with more text after it) once
      const n = norm(l.quote).slice(0, 60);
      if (p.lines.some((x) => norm(x.text).slice(0, 60) === n)) {
        // a later copy that only adds to it ("Stav po excisi … sigmatu, ke koloskopii 2034"): one line, the fuller one
        const i = p.lines.findIndex((x) => !p!.docs.slice(0, 1).includes(x.doc) && norm(l.quote).length > norm(x.text).length && norm(l.quote).startsWith(norm(x.text)));
        if (i >= 0) p.lines[i] = { text: l.quote, doc: l.doc, date: l.date };
        continue;
      }
      const longer = p.lines.findIndex((x) => norm(x.text).length >= 30 && norm(l.quote).startsWith(norm(x.text)) && x.doc !== p!.docs[0]);
      if (longer >= 0) { p.lines[longer] = { text: l.quote, doc: l.doc, date: l.date }; continue; }
      // later mentions: at most 3, the report says the most
      if (!s.report && p.lines.filter((x) => x.doc !== p.docs[0]).length >= 3) continue;
      p.lines.push({ text: l.quote, doc: l.doc, date: l.date });
    }
  };
  const precise = (a: string, b: string) => (b.length > a.length ? b : a);
  for (const s of srcs.sort((a, b) => Number(b.report) - Number(a.report) || b.date.length - a.date.length || a.date.localeCompare(b.date))) {
    // a later document that copies the protocol's words ("Závěr: … excise malého polypu") is that procedure, not a new one
    // only a month or a year written ("operace hydrokély v 11/25"): the same operation as one dated within 4 months of it
    const roughly = (a: string, b: string) => b.length < 10 && a.length >= 7 && days(a.length === 7 ? `${a}-15` : a, b.length === 7 ? `${b}-15` : `${b}-07-01`) <= (b.length === 7 ? 120 : 200);
    const copied = (x: Out) => !s.explicit && s.lines.every((l) => x.lines.some((y) => norm(y.text).slice(0, 60) === norm(l.quote).slice(0, 60)));
    let p = out.find((x) => x.kind === s.kind.id && (ONCE.has(x.kind) || sameWhen(x.date, s.date) || copied(x) || roughly(x.date, s.date)));
    if (!p) {
      p = { kind: s.kind.id, title: s.kind.title, title_cs: s.kind.cs, date: s.date, date_from_doc: !s.explicit, before: null, docs: [], lines: [], _explicit: s.explicit, _votes: new Map() };
      out.push(p);
    } else if (ONCE.has(p.kind)) {
      // the year most documents write wins (2020 ×3 over 2022 ×1); a fuller form of the same date is kept
    } else if (s.explicit && !p._explicit) { p.date = s.date; p.date_from_doc = false; p._explicit = true; }
    else if (s.explicit && sameWhen(p.date, s.date)) p.date = precise(p.date, s.date);
    if (ONCE.has(p.kind) && s.explicit) p._votes.set(s.date.slice(0, 4), (p._votes.get(s.date.slice(0, 4)) ?? 0) + 1);
    addLines(p, s);
  }
  for (const p of out) {
    if (!ONCE.has(p.kind) || !p._votes.size) continue;
    const year = [...p._votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    if (!p.date.startsWith(year)) { p.date = year; p.date_from_doc = false; }
  }
  // a mention without a date joins the procedure of its kind done before it; otherwise it is one of its own, "before <date>"
  for (const s of undated.sort((a, b) => a.docDate.localeCompare(b.docDate))) {
    const done = out.filter((x) => x.kind === s.kind.id && x.date && (ONCE.has(x.kind) || (s.strict ? x.date < s.docDate : x.date <= s.docDate)));
    let p: Out | undefined = done.sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!p) p = out.find((x) => x.kind === s.kind.id && !x.date && (ONCE.has(x.kind) || !s.strict || x.before! <= s.docDate));
    // on its own only when the words say it was done: "St.p. …", "Po viskosuplementaci …", "absolvovala" — not "Následně operace"
    if (!p && !DONE_WORDS_RE.test(s.lines[0].quote)) continue;
    if (!p) {
      p = { kind: s.kind.id, title: s.kind.title, title_cs: s.kind.cs, date: "", date_from_doc: false, before: s.docDate, docs: [], lines: [], _explicit: false, _votes: new Map() };
      out.push(p);
    }
    addLines(p, s);
  }
  const when = (p: Procedure) => p.date || p.before || "";
  return out.map(({ _explicit, _votes, ...p }) => { void _explicit; void _votes; return p; }).sort((a, b) => when(b).localeCompare(when(a)));
}
