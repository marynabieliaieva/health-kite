// Medications from doctors' conclusions, placed next to the lab values they are meant to affect.
// What the documents tell us is WHEN a drug was prescribed and at what dose — not when the person
// actually started or stopped taking it. Everything here is labelled accordingly.

export interface DrugInfo {
  id: string;
  name: string; // display name, Russian
  aliases: string[]; // lower-case prefixes: generic names (ru/uk/en) and common brands
  targets: string[]; // analyte ids from analytes.ts
  /** Drugs of one group replace each other: a new drug of the group ends the previous one's course. */
  group: string;
}

/** Display names of the groups. */
export const DRUG_GROUPS: Record<string, string> = {
  thyroid: "гормон щитовидной железы",
  antithyroid: "подавляет щитовидную железу",
  glucose: "снижает сахар",
  statin: "снижает холестерин",
  iron: "железо",
  vitd: "витамин D",
  b12: "витамин B12",
  calcium: "кальций",
  magnesium: "магний",
};

export const DRUGS: DrugInfo[] = [
  { id: "levothyroxine", name: "Левотироксин", group: "thyroid", aliases: ["левотироксин", "l-тироксин", "л-тироксин", "l-thyrox", "levothyrox", "эутирокс", "еутирокс", "euthyrox", "баготирокс", "letrox", "летрокс"], targets: ["tsh", "ft4"] },
  { id: "thiamazole", name: "Тиамазол", group: "antithyroid", aliases: ["тиамазол", "тіамазол", "thiamazol", "тирозол", "мерказолил", "метимазол"], targets: ["tsh", "ft4"] },
  { id: "metformin", name: "Метформин", group: "glucose", aliases: ["метформин", "метформін", "metformin", "сиофор", "сіофор", "глюкофаж", "glucophage"], targets: ["glucose", "hba1c"] },
  { id: "sitagliptin", name: "Ситаглиптин", group: "glucose", aliases: ["ситаглиптин", "ситагліптин", "sitagliptin", "maysiglu", "мейсиглу", "januvia", "янувия", "янувія"], targets: ["glucose", "hba1c"] },
  { id: "statin", name: "Статин", group: "statin", aliases: ["аторвастатин", "розувастатин", "симвастатин", "питавастатин", "atorvastatin", "rosuvastatin", "аторис", "крестор", "роксера", "липримар", "торвакард", "rosucard", "розукард", "sorvasta", "сорваста", "atoris", "crestor", "roxera", "sortis", "сортис", "torvacard", "simvastatin", "pitavastatin", "pravastatin", "fluvastatin"], targets: ["chol", "ldl", "hdl", "tg", "non_hdl"] },
  { id: "iron", name: "Препарат железа", group: "iron", aliases: ["сорбифер", "сорбіфер", "тардиферон", "мальтофер", "феррум", "ferrum", "феро", "ферро", "железа", "заліза", "fe "], targets: ["ferritin", "hgb", "iron"] },
  { id: "vitd", name: "Витамин D", group: "vitd", aliases: ["холекальциферол", "колекальциферол", "cholecalciferol", "вітамін d", "витамин d", "vitamin d", "аквадетрим", "вигантол", "vigantol", "д3", "d3"], targets: ["vitd"] },
  { id: "b12", name: "Витамин B12", group: "b12", aliases: ["цианокобаламин", "ціанокобаламін", "cyanocobalamin", "b12", "в12", "кобаламин"], targets: ["b12"] },
  { id: "calcium", name: "Кальций", group: "calcium", aliases: ["caltrate", "кальтрейт", "calcium", "кальций", "кальцій", "vápník", "vapnik"], targets: [] },
  { id: "magnesium", name: "Магний", group: "magnesium", aliases: ["magnosolv", "магносольв", "magnesium", "магний", "магній", "магне b6", "magne b6"], targets: [] },
];

export function findDrug(text: string): DrugInfo | null {
  return findDrugs(text)[0] ?? null;
}

/** Every catalog drug named in the text: «Letrox 100, Rosucard 10, Detralex» → levothyroxine and statin. */
export function findDrugs(text: string): DrugInfo[] {
  const t = ` ${text.toLowerCase().replace(/ё/g, "е")} `;
  return DRUGS.filter((d) => d.aliases.some((a) => t.includes(a.length <= 3 ? ` ${a}` : a)));
}

export interface MedEvent {
  date: string;
  dose: string | null;
  quote: string;
  doc: number;
  who: string | null;
}

export interface MedCourse {
  /** Catalog id, or "drug:<name>" for drugs not in the catalog. */
  id: string;
  name: string;
  drug_id: string | null;
  /** Catalog group (e.g. "glucose"), null for drugs not in the catalog. */
  group: string | null;
  targets: string[];
  events: MedEvent[];
  /**
   * When the course ended: the first prescription of ANOTHER drug of the same group after this one started
   * (metformin → sitagliptin). null — still on it as far as the documents show.
   */
  end: string | null;
  /** The drug that replaced this one. */
  replaced_by: { id: string; name: string } | null;
}

interface MedItem {
  date: string;
  doc: number;
  who: string | null;
  section: string;
  quote: string;
  drug: string | null;
  dose: string | null;
}

/** Groups medication items from all conclusions into one course per drug, in date order. */
export function buildCourses(items: MedItem[]): MedCourse[] {
  const courses = new Map<string, MedCourse>();
  for (const i of items) {
    if (i.section !== "medication") continue;
    // The drug the reading named comes first; other catalog drugs in the same line get their own course too.
    const named = i.drug ? findDrug(i.drug) : null;
    const all = findDrugs(`${i.drug ?? ""} ${i.quote}`);
    // A drug name the catalog does not know (Pregabalin) keeps its own course; catalog drugs in the line are added.
    const info = named ?? (i.drug ? null : all[0] ?? null);
    for (const other of all) {
      if (other === info) continue;
      let o = courses.get(other.id);
      if (!o) courses.set(other.id, (o = { id: other.id, name: other.name, drug_id: other.id, group: other.group, targets: other.targets, events: [], end: null, replaced_by: null }));
      o.events.push({ date: i.date, dose: null, quote: i.quote, doc: i.doc, who: i.who });
    }
    // Without a drug name the quote itself names the course ("FA: trvale pouze vitamíny…"), shortened.
    const raw = (i.drug ?? i.quote.replace(/^\s*[A-ZÁ-Ž]{2,4}:\s*/u, "")).trim();
    const short = i.drug ? raw.split(/\s+/)[0] : raw.length > 40 ? `${raw.slice(0, 40)}…` : raw;
    const id = info ? info.id : `drug:${short.toLowerCase()}`;
    let c = courses.get(id);
    if (!c) {
      courses.set(id, (c = { id, name: info ? info.name : short, drug_id: info?.id ?? null, group: info?.group ?? null, targets: info?.targets ?? [], events: [], end: null, replaced_by: null }));
    }
    c.events.push({ date: i.date, dose: i.dose, quote: i.quote, doc: i.doc, who: i.who });
  }
  for (const c of courses.values()) c.events.sort((a, b) => a.date.localeCompare(b.date) || a.doc - b.doc);
  const list = [...courses.values()].sort((a, b) => a.events[0].date.localeCompare(b.events[0].date));
  // A drug ends where the next drug of its group starts — unless it is prescribed again after that
  // (then both are taken together and nothing ends).
  for (const c of list) {
    if (!c.group) continue;
    const start = c.events[0].date;
    const lastSeen = c.events[c.events.length - 1].date;
    const next = list.find((o) => o !== c && o.group === c.group && o.events[0].date > start);
    if (next && next.events[0].date >= lastSeen) {
      c.end = next.events[0].date;
      c.replaced_by = { id: next.id, name: next.name };
    }
  }
  return list;
}

export interface BeforeAfter {
  course: string;
  series: string;
  /** Catalog says this drug is meant to affect this analyte. */
  expected: boolean;
  first_prescribed: string;
  /** End of the course (replaced by another drug of the group), null if still taken. */
  ended: string | null;
  before: { date: string; text: string; out: "high" | "low" | null } | null;
  /** Every value from the first prescription on (kept for the review input). */
  after: { date: string; text: string; out: "high" | "low" | null }[];
  /** Values while the drug was taken: from the first prescription to the end of the course. */
  during: { date: string; text: string; out: "high" | "low" | null }[];
  /** Values after the course ended. */
  after_end: { date: string; text: string; out: "high" | "low" | null }[];
}

interface SeriesLike {
  key: string;
  analyte_id: string | null;
  points: { date: string; text: string; out: "high" | "low" | null }[];
}

/**
 * For every drug × analyte pair: the last value before the first prescription and all values
 * after it. Plain facts in date order — no claim that the drug caused the change.
 */
export function beforeAfter(courses: MedCourse[], series: SeriesLike[]): BeforeAfter[] {
  const out: BeforeAfter[] = [];
  for (const c of courses) {
    const start = c.events[0].date;
    for (const s of series) {
      const before = [...s.points].reverse().find((p) => p.date < start) ?? null;
      const after = s.points.filter((p) => p.date >= start);
      if (!before && after.length === 0) continue;
      const pick = (p: { date: string; text: string; out: "high" | "low" | null }) => ({ date: p.date, text: p.text, out: p.out });
      out.push({
        course: c.id,
        series: s.key,
        expected: s.analyte_id !== null && c.targets.includes(s.analyte_id),
        first_prescribed: start,
        ended: c.end,
        before: before && pick(before),
        after: after.map(pick),
        during: after.filter((p) => !c.end || p.date < c.end).map(pick),
        after_end: c.end ? after.filter((p) => p.date >= c.end!).map(pick) : [],
      });
    }
  }
  return out;
}

// ---------- history of a drug: first prescription, stops, restarts (no repeats) ----------

/** A doctor's words that a drug is stopped: "Verospiron 25 mg vysadit", "vysadí Lozap", "Prestarium nyní nebere", «отменить». */
export const STOP_RE = /vysad|vysaz|zrušit|zrušen|ukonč|nebere|neužívá|отмен|прекрат|не принима/i;
/** A pause around a procedure is not a stop: "5 dnů před a 2 dny po vysadit Xarelto", "v případě operace". */
export const PAUSE_RE = /\bpřed\b|\bdn[ůyí]\b|dočasn|v případě|перед операц|на время|на \d+ дн/i;

export interface HistoryEvent { date: string; doc: number; who: string | null; quote: string }

export interface DrugHistory {
  course: string;
  /** The first prescription in the documents. */
  first: HistoryEvent;
  /** Stop, then prescribed again, in date order. */
  changes: ({ kind: "stop" | "restart" } & HistoryEvent)[];
  /** Still on it after the last change: the drug is not in a LATER full medication list (≥ 3 drugs) — where it is missing first. */
  gone: { date: string; doc: number; last: string } | null;
  /** Taken as far as the documents show: not stopped and present in the latest list it could be in. */
  ongoing: boolean;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * One line per change instead of every repeat of the same prescription: the first one, each stop the doctors wrote
 * (in the medication list or in the recommendations), each new prescription after a stop, and the first later
 * medication list without the drug.
 */
export function drugHistories(courses: MedCourse[], items: MedItem[]): DrugHistory[] {
  // documents with a medication list: which courses each one names
  const lists = new Map<number, { date: string; ids: Set<string> }>();
  for (const c of courses) for (const e of c.events) {
    const l = lists.get(e.doc) ?? lists.set(e.doc, { date: e.date, ids: new Set() }).get(e.doc)!;
    l.ids.add(c.id);
  }
  const fullLists = [...lists.entries()].filter(([, l]) => l.ids.size >= 3).sort((a, b) => a[1].date.localeCompare(b[1].date) || a[0] - b[0]);
  return courses.map((c) => {
    const key = fold(c.events[0].quote.split(/[\s/(,]+/)[0] ?? "");
    const names = new Set([fold(c.name.split(/[\s/(,]+/)[0]), key].filter((k) => k.length >= 4));
    const named = (q: string) => { const f = fold(q); return [...names].some((n) => new RegExp(`(^|[^a-z])${n}`).test(f)); };
    type Ev = HistoryEvent & { stop: boolean; order: number };
    const evs: Ev[] = c.events.map((e) => ({ date: e.date, doc: e.doc, who: e.who, quote: e.quote, stop: STOP_RE.test(e.quote) && !PAUSE_RE.test(e.quote), order: 0 }));
    // stops written outside the medication list: «vysadí Lozap», «Prestarium 5 mg nyní nebere»
    for (const i of items) {
      if (i.section === "medication" || !STOP_RE.test(i.quote) || PAUSE_RE.test(i.quote) || !named(i.quote)) continue;
      // a list of drugs ("FA: Furon, Xarelto, …") is not a stop
      if (/^\s*(?:FA|Farmaka|Medikace)\s*:/i.test(i.quote)) continue;
      evs.push({ date: i.date, doc: i.doc, who: i.who, quote: i.quote, stop: true, order: 0 });
    }
    // on one date the list comes before the stop: "Verospiron 25 mg 1-0-0" then "Verospiron 25 mg vysadit"
    evs.sort((a, b) => a.date.localeCompare(b.date) || Number(a.stop) - Number(b.stop) || a.doc - b.doc);
    let on = false, first: HistoryEvent | null = null, lastTaken = "";
    const changes: DrugHistory["changes"] = [];
    let stoppedOn = "";
    for (const e of evs) {
      const ev = { date: e.date, doc: e.doc, who: e.who, quote: e.quote };
      if (e.stop) {
        if (on || !first) { changes.push({ kind: "stop", ...ev }); on = false; stoppedOn = e.date; if (!first) first = ev; }
      } else if (!on) {
        // the same list that has the stop does not restart it
        if (e.date === stoppedOn) continue;
        if (!first) first = ev; else changes.push({ kind: "restart", ...ev });
        on = true; lastTaken = e.date;
      } else lastTaken = e.date;
    }
    let gone: DrugHistory["gone"] = null;
    if (on) {
      const missing = fullLists.find(([, l]) => l.date > lastTaken && !l.ids.has(c.id));
      if (missing) gone = { date: missing[1].date, doc: missing[0], last: lastTaken };
    }
    return { course: c.id, first: first!, changes, gone, ongoing: on && !gone };
  });
}
