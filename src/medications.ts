// Medications from doctors' conclusions, placed next to the lab values they are meant to affect.
// What the documents tell us is WHEN a drug was prescribed and at what dose — not when the person
// actually started or stopped taking it. Everything here is labelled accordingly.

export interface DrugInfo {
  id: string;
  name: string; // display name, Russian
  aliases: string[]; // lower-case prefixes: generic names (ru/uk/en) and common brands
  targets: string[]; // analyte ids from analytes.ts
}

export const DRUGS: DrugInfo[] = [
  { id: "levothyroxine", name: "Левотироксин", aliases: ["левотироксин", "l-тироксин", "л-тироксин", "l-thyrox", "levothyrox", "эутирокс", "еутирокс", "euthyrox", "баготирокс", "letrox", "летрокс"], targets: ["tsh", "ft4"] },
  { id: "thiamazole", name: "Тиамазол", aliases: ["тиамазол", "тіамазол", "thiamazol", "тирозол", "мерказолил", "метимазол"], targets: ["tsh", "ft4"] },
  { id: "metformin", name: "Метформин", aliases: ["метформин", "метформін", "metformin", "сиофор", "сіофор", "глюкофаж", "glucophage"], targets: ["glucose", "hba1c"] },
  { id: "statin", name: "Статин", aliases: ["аторвастатин", "розувастатин", "симвастатин", "питавастатин", "atorvastatin", "rosuvastatin", "аторис", "крестор", "роксера", "липримар", "торвакард"], targets: ["chol", "ldl", "tg"] },
  { id: "iron", name: "Препарат железа", aliases: ["сорбифер", "сорбіфер", "тардиферон", "мальтофер", "феррум", "ferrum", "феро", "ферро", "железа", "заліза", "fe "], targets: ["ferritin", "hgb", "iron"] },
  { id: "vitd", name: "Витамин D", aliases: ["холекальциферол", "колекальциферол", "cholecalciferol", "вітамін d", "витамин d", "vitamin d", "аквадетрим", "вигантол", "д3", "d3"], targets: ["vitd"] },
  { id: "b12", name: "Витамин B12", aliases: ["цианокобаламин", "ціанокобаламін", "cyanocobalamin", "b12", "в12", "кобаламин"], targets: ["b12"] },
];

export function findDrug(text: string): DrugInfo | null {
  const t = ` ${text.toLowerCase().replace(/ё/g, "е")} `;
  for (const d of DRUGS) {
    if (d.aliases.some((a) => t.includes(a.length <= 3 ? ` ${a}` : a))) return d;
  }
  return null;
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
  targets: string[];
  events: MedEvent[];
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
    const info = findDrug(`${i.drug ?? ""} ${i.quote}`);
    // Without a drug name the quote itself names the course ("FA: trvale pouze vitamíny…"), shortened.
    const raw = (i.drug ?? i.quote.replace(/^\s*[A-ZÁ-Ž]{2,4}:\s*/u, "")).trim();
    const short = i.drug ? raw.split(/\s+/)[0] : raw.length > 40 ? `${raw.slice(0, 40)}…` : raw;
    const id = info ? info.id : `drug:${short.toLowerCase()}`;
    let c = courses.get(id);
    if (!c) {
      courses.set(id, (c = { id, name: info ? info.name : short, drug_id: info?.id ?? null, targets: info?.targets ?? [], events: [] }));
    }
    c.events.push({ date: i.date, dose: i.dose, quote: i.quote, doc: i.doc, who: i.who });
  }
  for (const c of courses.values()) c.events.sort((a, b) => a.date.localeCompare(b.date) || a.doc - b.doc);
  return [...courses.values()].sort((a, b) => a.events[0].date.localeCompare(b.events[0].date));
}

export interface BeforeAfter {
  course: string;
  series: string;
  /** Catalog says this drug is meant to affect this analyte. */
  expected: boolean;
  first_prescribed: string;
  before: { date: string; text: string; out: "high" | "low" | null } | null;
  after: { date: string; text: string; out: "high" | "low" | null }[];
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
      out.push({
        course: c.id,
        series: s.key,
        expected: s.analyte_id !== null && c.targets.includes(s.analyte_id),
        first_prescribed: start,
        before: before && { date: before.date, text: before.text, out: before.out },
        after: after.map((p) => ({ date: p.date, text: p.text, out: p.out })),
      });
    }
  }
  return out;
}
