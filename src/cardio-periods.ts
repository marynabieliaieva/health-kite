// Cardiology by treatment periods: the heart drugs as the drug history shows them (first prescription, stops,
// new prescriptions, a later medication list without the drug), cut into periods at every change of the scheme;
// each period with the echo / ECG / Holter descriptions and the blood pressure and pulse measured in it.
import { PAUSE_RE, STOP_RE, type DrugHistory, type MedCourse } from "./medications.js";
import type { CardioEntry, VitalRow } from "./panels.js";

/** A cardiology document: the heart drugs are the ones a cardiologist wrote at least once. */
export const CARDIO_DOC_RE = /kardio|кардіо|кардио|cardio/i;

export interface SchemeDrug { course: string; name: string; dose: string | null }
export interface SchemeChange {
  kind: "start" | "stop" | "dose";
  name: string;
  dose: string | null;
  /** The dose before a dose change. */
  prev: string | null;
  doc: number;
  /** When it changed: the date of the document. */
  date: string;
  /** A dose change: the daily amount before and after, and its unit as written (mg, ml…); null when the doses cannot be read. */
  daily_prev: number | null;
  daily_new: number | null;
  unit: string | null;
}
export interface CardioPeriod {
  from: string;
  /** The start of the next period; null — the scheme still holds as far as the documents show. */
  to: string | null;
  /** Documents of the start date that changed the scheme. */
  docs: { doc: number; who: string | null }[];
  drugs: SchemeDrug[];
  changes: SchemeChange[];
  /** Echo, ECG, Holter and ABPM descriptions dated within the period (the result of the PREVIOUS scheme), oldest first. */
  studies: CardioEntry[];
  /** A drug given for a while instead of another one (around an operation): not a change of the scheme. */
  temporary: { date: string; doc: number; name: string; dose: string | null; note: string }[];
  /** Blood pressure and pulse measured within the period (the result of the PREVIOUS scheme), oldest first. */
  vitals: { date: string; doc: number; bp: string | null; pulse: number | null }[];
}

/**
 * Daily amount from a dose as written, to tell a real change from another way of writing the same dose:
 * "5MG 1-0-0,5" and "2,5 2-0-1" are both 7.5; "40 mg 1/2-0-0 ob den" is 10. null — cannot tell.
 */
export function dailyAmount(dose: string | null): number | null {
  if (!dose) return null;
  const s = dose.toLowerCase().replace(/(\d),(\d)/g, "$1.$2").replace(/(\d+)\s*\/\s*(\d+)(?=\s*-\s*\d)/g, (_m, a: string, b: string) => String(Number(a) / Number(b)));
  const sch = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/.exec(s);
  if (!sch) return null;
  const strength = /(\d+(?:\.\d+)?)/.exec(s.slice(0, sch.index));
  if (!strength) return null;
  let per = Number(sch[1]) + Number(sch[2]) + Number(sch[3]);
  if (/ob\s*den|obden|через день/.test(s)) per /= 2;
  return Math.round(Number(strength[1]) * per * 1000) / 1000;
}

/** true — the two doses are surely different; an unreadable dose ("Lozap ? 1-0-0") is not a change. */
/** The unit of a dose as written: "2.5 mg 1-0-1" → "mg"; a bare "2,5 2-0-1" has none. */
export function doseUnit(dose: string | null): string | null {
  const m = dose ? /\d\s*(mg|ug|µg|mcg|g|ml|IU|iu|j)\b/i.exec(dose) : null;
  if (!m) return null;
  const u = m[1].toLowerCase();
  return u === "ug" || u === "mcg" ? "µg" : u === "iu" || u === "j" ? "IU" : u;
}

export function doseChanged(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const x = dailyAmount(a), y = dailyAmount(b);
  if (x !== null && y !== null) return x !== y;
  if (x !== null || y !== null) return false;
  const n = (d: string) => d.toLowerCase().replace(/(\d),(\d)/g, "$1.$2").replace(/\s+|mg\b/g, "");
  return n(a) !== n(b);
}

const hasStrength = (d: string | null) => !!d && /\d/.test(d.replace(/\d+(?:[.,]\d+)?\s*-\s*\d+(?:[.,]\d+)?\s*-\s*\d+(?:[.,]\d+)?/, ""));
/** "ATORIS 10MG TBL" → "Atoris"; "Sortis/Atoris 10 0-0-1" → "Sortis/Atoris". */
function drugName(c: MedCourse): string {
  const ev = [...c.events].reverse().find((e) => CARDIO_DOC_RE.test(e.who ?? "")) ?? c.events[c.events.length - 1];
  const raw = (c.drug_id ? ev.quote.split(/\s+/)[0] : c.name).replace(/[,:;]+$/, "");
  return raw === raw.toUpperCase() ? raw.charAt(0) + raw.slice(1).toLowerCase() : raw;
}

/** "5 dnů před a 2 dny po vysadit Xarelto, nahradit Clexane": the drug named after «nahradit» is given only for that time. */
const REPLACE_RE = /(?:nahradit|nahradí|nahrazen\w*|místo\s+(?:něj|toho)|заменить\s+на|вместо\s+него)\s+(\p{L}[\p{L}\-]+)/iu;
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function cardioPeriods(courses: MedCourse[], histories: DrugHistory[], cardio: CardioEntry[], vitals: VitalRow[], notes: { doc: number; section: string; quote: string }[] = []): CardioPeriod[] {
  const heart = courses.filter((c) => c.events.some((e) => CARDIO_DOC_RE.test(e.who ?? "")));
  if (!heart.length) return [];
  const histOf = new Map(histories.map((h) => [h.course, h]));
  const names = new Map(heart.map((c) => [c.id, drugName(c)]));
  // documents where a drug is written only as a temporary replacement: course id → doc → the doctor's words
  const tempIn = new Map<string, Map<number, string>>();
  for (const n of notes) {
    if (n.section === "medication" || !PAUSE_RE.test(n.quote)) continue;
    const m = REPLACE_RE.exec(n.quote);
    if (!m) continue;
    const w = fold(m[1]);
    for (const c of heart) {
      const k = fold(names.get(c.id)!.split(/[\s/]/)[0]);
      if (k.length >= 4 && (w.startsWith(k) || k.startsWith(w))) (tempIn.get(c.id) ?? tempIn.set(c.id, new Map()).get(c.id)!).set(n.doc, n.quote);
    }
  }
  const temporary: CardioPeriod["temporary"] = [];
  type DocInfo = { doc: number; date: string; who: string | null; taken: Map<string, string | null>; stopped: Set<string> };
  const docs = new Map<number, DocInfo>();
  const docOf = (doc: number, date: string, who: string | null) => docs.get(doc) ?? docs.set(doc, { doc, date, who, taken: new Map(), stopped: new Set() }).get(doc)!;
  for (const c of heart) {
    for (const e of c.events) {
      const why = tempIn.get(c.id)?.get(e.doc);
      if (why !== undefined) { temporary.push({ date: e.date, doc: e.doc, name: names.get(c.id)!, dose: e.dose, note: why }); continue; }
      const d = docOf(e.doc, e.date, e.who);
      if (STOP_RE.test(e.quote) && !PAUSE_RE.test(e.quote)) { d.stopped.add(c.id); continue; }
      // the most informative dose of the document: one with a strength wins over a bare scheme ("Lozap 1-0-0")
      const prev = d.taken.get(c.id);
      if (prev === undefined || !hasStrength(prev) || hasStrength(e.dose)) d.taken.set(c.id, e.dose ?? prev ?? null);
    }
    // stops written in the recommendations: «vysadí Lozap», «Cordarone 200 mg vysadit»
    for (const x of histOf.get(c.id)?.changes ?? []) if (x.kind === "stop") docOf(x.doc, x.date, x.who).stopped.add(c.id);
  }
  const byDate = new Map<string, DocInfo[]>();
  for (const d of [...docs.values()].sort((a, b) => a.date.localeCompare(b.date) || a.doc - b.doc)) (byDate.get(d.date) ?? byDate.set(d.date, []).get(d.date)!).push(d);

  const state = new Map<string, string | null>(); // course → dose, for the drugs taken now
  // drugs a cardiologist stopped: another doctor's copy of an older list does not bring them back
  const stoppedByCardiologist = new Set<string>();
  const periods: CardioPeriod[] = [];
  const change = (kind: SchemeChange["kind"], name: string, dose: string | null, prev: string | null, d: { doc: number; date: string }): SchemeChange => {
    const dp = kind === "dose" ? dailyAmount(prev) : null, dn = kind === "dose" ? dailyAmount(dose) : null;
    return { kind, name, dose, prev, doc: d.doc, date: d.date, daily_prev: dp, daily_new: dn, unit: kind === "dose" ? doseUnit(dose) ?? doseUnit(prev) : null };
  };
  for (const [date, list] of byDate) {
    const changes: SchemeChange[] = [];
    const changedBy = new Set<number>();
    for (const d of list) {
      const cardioDoc = CARDIO_DOC_RE.test(d.who ?? "");
      // a full medication list (≥ 3 heart drugs): a heart drug missing from it is no longer taken
      const full = d.taken.size >= 3;
      for (const c of heart) {
        const on = state.has(c.id);
        const name = names.get(c.id)!;
        if (d.stopped.has(c.id) || (full && !d.taken.has(c.id))) {
          if (on) { state.delete(c.id); changes.push(change("stop", name, null, null, d)); changedBy.add(d.doc); }
          if (cardioDoc && (on || d.stopped.has(c.id))) stoppedByCardiologist.add(c.id);
          continue;
        }
        if (!d.taken.has(c.id)) continue;
        const dose = d.taken.get(c.id) ?? null;
        if (!on && !cardioDoc && stoppedByCardiologist.has(c.id)) continue;
        if (cardioDoc) stoppedByCardiologist.delete(c.id);
        if (!on) { state.set(c.id, dose); changes.push(change("start", name, dose, null, d)); changedBy.add(d.doc); continue; }
        const was = state.get(c.id) ?? null;
        // a dose is changed by a cardiologist; other doctors copy the scheme in their own words
        if ((cardioDoc || !was) && doseChanged(was, dose)) { state.set(c.id, dose); changes.push(change("dose", name, dose, was, d)); changedBy.add(d.doc); }
        else if (!was && dose) state.set(c.id, dose);
      }
    }
    // the same drug stopped and written again on one date (two documents) is no change
    const net = changes.filter((x) => !changes.some((y) => y !== x && y.name === x.name && ((x.kind === "stop" && y.kind === "start") || (x.kind === "start" && y.kind === "stop"))));
    if (!net.length && periods.length) continue;
    if (periods.length) periods[periods.length - 1].to = date;
    periods.push({
      from: date, to: null,
      docs: list.filter((d) => changedBy.has(d.doc)).map((d) => ({ doc: d.doc, who: d.who })),
      drugs: [...state.entries()].map(([course, dose]) => ({ course, name: names.get(course)!, dose })).sort((a, b) => a.name.localeCompare(b.name)),
      changes: net, studies: [], vitals: [], temporary: [],
    });
  }
  // what was seen in a period: from its first visit up to (not including) the visit of the next change.
  // On the visit of a change the doctor first examines, then changes the scheme: what is seen in a period is the
  // RESULT of the scheme before it — the page shows each scheme next to the period that follows it.
  const inside = (p: CardioPeriod, date: string) => date >= p.from && (p.to === null || date < p.to);
  const vit = (v: VitalRow) => ({ date: v.date, doc: v.doc, bp: v.bp, pulse: v.pulse });
  const hasVit = (v: VitalRow) => !!v.bp || v.pulse !== null;
  const byDateAsc = <T extends { date: string }>(a: T, b: T) => a.date.localeCompare(b.date);
  for (const p of periods) {
    p.temporary = temporary.filter((t) => inside(p, t.date)).sort(byDateAsc);
    p.studies = cardio.filter((e) => inside(p, e.date)).sort(byDateAsc);
    p.vitals = vitals.filter((v) => inside(p, v.date) && hasVit(v)).map(vit).sort(byDateAsc);
  }
  // studies and measurements before the first heart drug: the state before treatment, with the first period
  const first = periods[0];
  if (first) {
    first.studies.unshift(...cardio.filter((e) => e.date < first.from).sort(byDateAsc));
    first.vitals.unshift(...vitals.filter((v) => v.date < first.from && hasVit(v)).map(vit).sort(byDateAsc));
  }
  // oldest first
  return periods;
}
