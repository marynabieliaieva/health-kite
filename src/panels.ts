// Related analytes shown and summarized together, indices computed from them, and a plain summary
// of what is out of range — the overview a person reads before the individual charts.
// Everything here is arithmetic on confirmed values; no diagnosis is made.
import type { DashItem, DashPoint, DashSeries } from "./dashboard.js";
import type { ActualIntake, ItemRow } from "./store.js";
import { PAUSE_RE } from "./medications.js";
import { anyDate, fullDate as fullDateOf } from "./procedures.js";

export interface PanelDef {
  id: string;
  title: string;
  /** What the group is about, in plain words. */
  about: string;
  /** Czech title and description (the «Čeština» switch). */
  cs: { title: string; about: string };
  members: string[]; // analyte ids, in display order
}

export const PANELS: PanelDef[] = [
  {
    id: "iron", title: "Железо и анемия",
    about: "Хватает ли организму железа и гемоглобина: гемоглобин и эритроциты показывают результат, ферритин — запасы железа, железо и насыщение трансферрина — сколько его переносится сейчас.",
    cs: { title: "Železo a chudokrevnost", about: "Má tělo dost železa a hemoglobinu: hemoglobin a erytrocyty ukazují výsledek, feritin zásoby železa, železo a saturace transferinu — kolik se ho právě přenáší." },
    members: ["hgb", "rbc", "hct", "mcv", "mch", "mchc", "rdw", "ferritin", "iron", "tsat", "transferrin", "tibc", "uibc", "stfr", "stfr_index", "b12", "folate"],
  },
  {
    id: "thyroid", title: "Щитовидная железа",
    about: "ТТГ — сигнал гипофиза щитовидной железе; Т4 и Т3 — её гормоны; антитела к ТПО — признак аутоиммунного процесса.",
    cs: { title: "Štítná žláza", about: "TSH je signál z hypofýzy pro štítnou žlázu; T4 a T3 jsou její hormony; protilátky proti TPO ukazují na autoimunitní proces." },
    members: ["tsh", "ft4", "ft3", "atpo"],
  },
  {
    id: "lipids", title: "Холестерин и жиры",
    about: "LDL — «плохой» холестерин, HDL — «хороший», non-HDL — всё, кроме хорошего; триглицериды — жиры крови. Индексы посчитаны программой из этих значений.",
    cs: { title: "Cholesterol a tuky", about: "LDL je „špatný“ cholesterol, HDL „dobrý“, non-HDL — všechno kromě dobrého; triglyceridy jsou tuky v krvi. Indexy spočítal program z těchto hodnot." },
    members: ["chol", "ldl", "hdl", "non_hdl", "tg", "chol_hdl", "ldl_hdl", "aip"],
  },
  { id: "kidney", title: "Почки", about: "Креатинин, мочевина и посчитанная лабораторией скорость фильтрации (eGFR).",
    cs: { title: "Ledviny", about: "Kreatinin, urea a glomerulární filtrace (eGFR) spočítaná laboratoří." }, members: ["creat", "urea", "egfr", "uric"] },
  { id: "liver", title: "Печень", about: "Ферменты печени (АЛТ, АСТ, ГГТ, ЩФ) и билирубин.",
    cs: { title: "Játra", about: "Jaterní enzymy (ALT, AST, GGT, ALP) a bilirubin." }, members: ["alt", "ast", "ggt", "alp", "bili_total", "bili_direct", "protein_total"] },
  {
    id: "inflammation", title: "Лейкоциты и воспаление",
    about: "Лейкоциты и их виды подсказывают характер воспаления: нейтрофилы чаще растут при бактериальном, лимфоциты — при вирусном, эозинофилы — при аллергии и паразитах; СРБ и СОЭ — общие маркеры воспаления. NLR — соотношение нейтрофилов и лимфоцитов, посчитано программой.",
    cs: { title: "Leukocyty a zánět", about: "Leukocyty a jejich druhy napovídají povaze zánětu: neutrofily rostou spíše při bakteriálním, lymfocyty při virovém, eozinofily při alergii a parazitech; CRP a sedimentace jsou obecné ukazatele zánětu. NLR je poměr neutrofilů a lymfocytů, spočítal program." },
    members: ["wbc", "neut_pct", "lymph_pct", "mono_pct", "eos_pct", "baso_pct", "crp", "esr", "ddimer"],
  },
  { id: "glucose", title: "Сахар", about: "Глюкоза натощак и гликированный гемоглобин (средний сахар за 2–3 месяца).",
    cs: { title: "Cukr", about: "Glukóza nalačno a glykovaný hemoglobin (průměrná hladina cukru za 2–3 měsíce)." }, members: ["glucose", "hba1c"] },
];

/** Russian names for summaries. */
export const RU: Record<string, string> = {
  hgb: "гемоглобин", rbc: "эритроциты", hct: "гематокрит", mcv: "объём эритроцита (MCV)", mch: "гемоглобин в эритроците (MCH)", mchc: "MCHC", rdw: "RDW",
  ferritin: "ферритин", iron: "железо", tsat: "насыщение трансферрина", transferrin: "трансферрин", tibc: "ОЖСС", uibc: "ЛЖСС", stfr: "sTfR", stfr_index: "sTfR/log ферритин",
  b12: "витамин B12", folate: "фолиевая кислота", tsh: "ТТГ", ft4: "Т4 свободный", ft3: "Т3 свободный", atpo: "антитела к ТПО",
  chol: "холестерин общий", ldl: "LDL («плохой»)", hdl: "HDL («хороший»)", non_hdl: "non-HDL", tg: "триглицериды", chol_hdl: "общий/HDL", ldl_hdl: "LDL/HDL", aip: "индекс атерогенности",
  wbc: "лейкоциты", neut_pct: "нейтрофилы", lymph_pct: "лимфоциты", mono_pct: "моноциты", eos_pct: "эозинофилы", baso_pct: "базофилы", crp: "СРБ", esr: "СОЭ", ddimer: "D-димер",
  alt: "АЛТ", ast: "АСТ", ggt: "ГГТ", alp: "щелочная фосфатаза", bili_total: "билирубин общий", bili_direct: "билирубин прямой", protein_total: "общий белок",
  creat: "креатинин", urea: "мочевина", egfr: "скорость фильтрации (eGFR)", uric: "мочевая кислота", glucose: "глюкоза", hba1c: "гликированный гемоглобин",
};

/** Czech names for summaries. */
export const CS: Record<string, string> = {
  hgb: "hemoglobin", rbc: "erytrocyty", hct: "hematokrit", mcv: "objem erytrocytu (MCV)", mch: "hemoglobin v erytrocytu (MCH)", mchc: "MCHC", rdw: "RDW",
  ferritin: "feritin", iron: "železo", tsat: "saturace transferinu", transferrin: "transferin", tibc: "celková vazebná kapacita železa", uibc: "volná vazebná kapacita železa", stfr: "sTfR", stfr_index: "sTfR/log feritin",
  b12: "vitamin B12", folate: "kyselina listová", tsh: "TSH", ft4: "volný T4", ft3: "volný T3", atpo: "protilátky proti TPO",
  chol: "celkový cholesterol", ldl: "LDL („špatný“)", hdl: "HDL („dobrý“)", non_hdl: "non-HDL", tg: "triglyceridy", chol_hdl: "celkový/HDL", ldl_hdl: "LDL/HDL", aip: "aterogenní index",
  wbc: "leukocyty", neut_pct: "neutrofily", lymph_pct: "lymfocyty", mono_pct: "monocyty", eos_pct: "eozinofily", baso_pct: "bazofily", crp: "CRP", esr: "sedimentace", ddimer: "D-dimer",
  alt: "ALT", ast: "AST", ggt: "GGT", alp: "alkalická fosfatáza", bili_total: "celkový bilirubin", bili_direct: "přímý bilirubin", protein_total: "celková bílkovina",
  creat: "kreatinin", urea: "urea", egfr: "glomerulární filtrace (eGFR)", uric: "kyselina močová", glucose: "glukóza", hba1c: "glykovaný hemoglobin",
};

export type Lang = "ru" | "cs";

// ---------- computed indices ----------

interface Val { v: number; unit: string | null; doc: number }

/** Values by date and analyte (first numeric value of that analyte on that date, with its normalized unit). */
function byDate(series: DashSeries[]): Map<string, Map<string, Val>> {
  const out = new Map<string, Map<string, Val>>();
  for (const s of series) {
    if (!s.analyte_id) continue;
    const unit = s.key.split("|")[1] || null;
    for (const p of s.points) {
      if (p.value === null || p.cmp) continue;
      const day = out.get(p.date) ?? new Map<string, Val>();
      const key = `${s.analyte_id}|${unit ?? ""}`;
      if (!day.has(key)) day.set(key, { v: p.value, unit, doc: p.doc });
      out.set(p.date, day);
    }
  }
  return out;
}

const fmt = (v: number) => String(Math.round(v * 100) / 100).replace(".", ",");

function point(date: string, v: number, doc: number): DashPoint {
  return { date, value: Math.round(v * 1000) / 1000, text: fmt(v), cmp: null, lo: null, hi: null, ref: null, out: null, doc, lab: "посчитано программой" };
}

/**
 * Indices computed from values measured on the same date:
 *  - lipids (mmol/l): total/HDL, LDL/HDL, non-HDL = total − HDL, TG/HDL, AIP = log10(TG/HDL);
 *  - NLR = neutrophils / lymphocytes (absolute counts, or both as fractions/percent).
 * Only where the lab did not print the same index; no norms are invented for them.
 */
export function computeIndices(series: DashSeries[]): DashSeries[] {
  const days = [...byDate(series).entries()].sort(([a], [b]) => a.localeCompare(b));
  const printed = new Set(series.map((s) => s.analyte_id));
  const defs: { key: string; name: string; unit: string | null; panel: string; calc: (d: Map<string, Val>) => { v: number; doc: number } | null }[] = [
    { key: "calc:chol_hdl", name: "Общий холестерин / HDL", unit: null, panel: "lipids", calc: (d) => ratio(d.get("chol|mmol/l"), d.get("hdl|mmol/l")) },
    { key: "calc:ldl_hdl", name: "LDL / HDL", unit: null, panel: "lipids", calc: (d) => ratio(d.get("ldl|mmol/l"), d.get("hdl|mmol/l")) },
    { key: "calc:non_hdl", name: "non-HDL (общий − HDL)", unit: "mmol/l", panel: "lipids", calc: (d) => {
      const c = d.get("chol|mmol/l"), h = d.get("hdl|mmol/l");
      return c && h ? { v: c.v - h.v, doc: c.doc } : null;
    } },
    { key: "calc:tg_hdl", name: "Триглицериды / HDL", unit: null, panel: "lipids", calc: (d) => ratio(d.get("tg|mmol/l"), d.get("hdl|mmol/l")) },
    { key: "calc:aip", name: "Индекс атерогенности плазмы log(TG/HDL)", unit: null, panel: "lipids", calc: (d) => {
      const r = ratio(d.get("tg|mmol/l"), d.get("hdl|mmol/l"));
      return r && r.v > 0 ? { v: Math.log10(r.v), doc: r.doc } : null;
    } },
    { key: "calc:nlr", name: "NLR — нейтрофилы / лимфоциты", unit: null, panel: "inflammation", calc: (d) =>
      ratio(d.get("neut_pct|10^9/l"), d.get("lymph_pct|10^9/l")) ?? ratio(d.get("neut_pct|%"), d.get("lymph_pct|%")) ?? ratio(d.get("neut_pct|1"), d.get("lymph_pct|1")) },
  ];
  const out: DashSeries[] = [];
  for (const def of defs) {
    // A computed non-HDL/AIP is still useful next to a printed one only on dates where none was printed.
    const pts = days.map(([date, d]) => {
      const r = def.calc(d);
      return r ? point(date, r.v, r.doc) : null;
    }).filter((p): p is DashPoint => p !== null);
    if (pts.length === 0) continue;
    if (def.key === "calc:non_hdl" && printed.has("non_hdl") && pts.length < 2) continue;
    out.push({ key: def.key, analyte_id: def.key, name: def.name, unit: def.unit, points: pts, computed: true, panel: def.panel });
  }
  return out;
}

function ratio(a?: Val, b?: Val): { v: number; doc: number } | null {
  return a && b && b.v !== 0 ? { v: a.v / b.v, doc: a.doc } : null;
}

// ---------- the summary ----------

export interface PanelFinding {
  level: "out" | "trend" | "ok";
  /** Out of range in the last analysis AND in the one before: the deviation holds, not a single result. */
  persistent?: boolean;
  text: string;
}

export interface PanelSummary {
  id: string;
  title: string;
  about: string;
  /** alert (lipids and glucose only): a deviation that holds (last two analyses out of range); attention: any other deviation, now or before. */
  status: "alert" | "attention" | "ok" | "nodata";
  findings: PanelFinding[];
  /** Series keys of this group: measured analytes and computed indices. */
  keys: string[];
  /** The colour was set by hand for this patient (npm run db -- panel); `status` is that colour. */
  status_by_hand?: boolean;
}

const fmtDate = (iso: string) => iso.split("-").reverse().join(".");

/** Groups whose card turns red «внимание» when a deviation holds over the last two analyses. */
const ALERT_PANELS = ["lipids", "glucose"];

export function summarizePanels(series: DashSeries[], computed: DashSeries[], lang: Lang = "ru"): PanelSummary[] {
  const cs = lang === "cs";
  return PANELS.map((panel) => {
    const members = series
      .filter((s) => s.analyte_id && panel.members.includes(s.analyte_id))
      .sort((a, b) => panel.members.indexOf(a.analyte_id!) - panel.members.indexOf(b.analyte_id!));
    const calc = computed.filter((c) => c.panel === panel.id);
    const findings: PanelFinding[] = [];
    for (const s of members) {
      const pts = s.points.filter((p) => p.value !== null || p.text);
      const last = pts[pts.length - 1];
      if (!last) continue;
      const name = (cs ? CS : RU)[s.analyte_id!] ?? s.name;
      const unit = s.unit ? ` ${s.unit}` : "";
      const dir = (o: "high" | "low") => (o === "high" ? (cs ? "nad" : "выше") : (cs ? "pod" : "ниже"));
      if (last.out) {
        const prev = pts.length > 1 ? pts[pts.length - 2] : null;
        findings.push({
          level: "out",
          persistent: !!prev?.out,
          text: cs
            ? `${name}: ${dir(last.out)} normou — ${last.text}${unit} (${fmtDate(last.date)})${prev ? `, předtím ${prev.text} (${fmtDate(prev.date)})${prev.out ? ", také mimo normu" : ""}` : ""}`
            : `${name}: ${dir(last.out)} нормы — ${last.text}${unit} (${fmtDate(last.date)})${prev ? `, до этого ${prev.text} (${fmtDate(prev.date)})${prev.out ? ", тоже вне нормы" : ""}` : ""}`,
        });
      } else if (pts.some((p) => p.out)) {
        const lastOut = [...pts].reverse().find((p) => p.out)!;
        findings.push({
          level: "trend",
          text: cs
            ? `${name}: ${fmtDate(last.date)} v normě (${last.text}${unit}), ale ${fmtDate(lastOut.date)} byl ${dir(lastOut.out!)} normou (${lastOut.text})`
            : `${name}: ${fmtDate(last.date)} в норме (${last.text}${unit}), но ${fmtDate(lastOut.date)} был ${dir(lastOut.out!)} нормы (${lastOut.text})`,
        });
      }
    }
    if (findings.length === 0 && members.length) {
      findings.push({ level: "ok", text: cs
        ? `Ukazatele skupiny (${members.length}) jsou v posledních rozborech v mezích norem z laboratorních zpráv.`
        : `Показатели группы (${members.length}) в последних анализах — в пределах норм бланков.` });
    }
    return {
      id: panel.id,
      title: cs ? panel.cs.title : panel.title,
      about: cs ? panel.cs.about : panel.about,
      // red «внимание» only for cholesterol and sugar; other groups stay «есть отклонения»
      status: members.length === 0 ? "nodata" : ALERT_PANELS.includes(panel.id) && findings.some((f) => f.persistent) ? "alert" : findings.some((f) => f.level !== "ok") ? "attention" : "ok",
      findings,
      keys: [...members.map((s) => s.key), ...calc.map((c) => c.key)],
    };
  });
}

/** Diagnoses and conclusions written by doctors, newest first, without repeats. */
export function doctorDiagnoses(items: DashItem[]): { date: string; text: string; who: string | null; icd10: string | null }[] {
  const seen = new Set<string>();
  return items
    .filter((i) => i.section === "diagnosis" || i.section === "conclusion")
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((i) => {
      const k = i.quote.toLowerCase().replace(/\s+/g, " ").trim();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((i) => ({ date: i.date, text: i.quote, who: i.who, icd10: i.icd10 }));
}

export interface HistoryEntry { date: string; doc: number; text: string; ru: string | null; icd10: string | null }
export interface HistoryGroup {
  /** Doctor as printed; null when the document does not name one. */
  doctor: string | null;
  /** Specialty / kind of visit and the institution. */
  role: string | null;
  last: string;
  entries: HistoryEntry[];
}

/** The meaningful words of a statement: no accents, no numbers (a repeated line often differs only in a value), at least 3 letters. */
export function statementWords(q: string): Set<string> {
  return new Set(stripAccents(q).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !/^\d+$/.test(w)));
}
/**
 * Is `next` a repeat of the already shown statement `shown`? Yes when it shares (almost) all words of the shorter one
 * — the same line with another value ("HbA1c 47" / "HbA1c 49"), cut off or continued ("… medikace kardiologem" /
 * "… kardiologem (vysazena diuretika)") — and does not bring three or more new words (then it says something more,
 * e.g. "… KI bisfosfonátů pro zuby"). Statements under 3 words are repeats only when identical.
 */
export function sameStatement(shown: Set<string>, next: Set<string>): boolean {
  if (shown.size < 3 || next.size < 3) return false;
  let common = 0;
  for (const w of next) if (shown.has(w)) common++;
  const extra = next.size - common;
  return common / Math.min(shown.size, next.size) >= 0.7 && extra < 3;
}

/**
 * Anamnesis or diagnoses of one section, grouped by the doctor who wrote them (a document without a doctor's
 * name is kept apart, not attributed to anybody). `ru` = a Russian translation of a statement written in
 * another language (Czech), when one is stored.
 *
 * Repeats (by meaning, see sameStatement): by default a statement is shown once across ALL doctors, with the date of
 * its latest appearance. With `firstOnly` it is kept at its FIRST appearance (the doctor and date who wrote it
 * first); a later one that is the same text, or only the same text continued ("… s.r." / "… NNH 10/22"), counts as a repeat.
 */
/**
 * `loose`: a statement that only continues an earlier one, or shares most of its words, is a repeat — unless it brings
 * DETAILS_WORDS or more words that none of those earlier statements has ("Jaterní leze dle dok" → "… zde bez patologie v JT
 * a bez nálezu specifické hepatopatie"): then it is shown too, as the later, fuller record.
 */
/** New words that make a later, similar statement worth showing (see historyGroups `loose`). */
const DETAILS_WORDS = 6;

export function historyGroups(rows: ItemRow[], section: string, ru: Record<string, string>, firstOnly = false, loose = false): HistoryGroup[] {
  const norm = (q: string) => q.toLowerCase().replace(/[\s.,;:]+/g, " ").trim();
  const groups = new Map<string, HistoryGroup>();
  // Every kept statement, across all doctors: a repeat is dropped wherever it comes from.
  const kept: { n: string; words: Set<string>; icd: string | null }[] = [];
  // Identical, or the same text continued — unless the continuation brings three or more new words (it says more).
  const extraWords = (shown: Set<string>, next: Set<string>) => [...next].filter((w) => !shown.has(w)).length;
  const same = (k: { n: string; words: Set<string> }, n: string, words: Set<string>) =>
    k.n === n || (Math.min(k.n.length, n.length) >= 15 && (k.n.startsWith(n) || n.startsWith(k.n)) && (loose || extraWords(k.words, words) < 3));
  const similar = (a: Set<string>, b: Set<string>) => {
    if (a.size < 3 || b.size < 3) return false;
    let common = 0;
    for (const w of b) if (a.has(w)) common++;
    return common / Math.min(a.size, b.size) >= 0.7;
  };
  const sorted = rows
    .filter((r) => r.section === section)
    .sort((a, b) => (firstOnly ? a.doc_date.localeCompare(b.doc_date) || a.document_id - b.document_id : b.doc_date.localeCompare(a.doc_date) || b.document_id - a.document_id));
  for (const r of sorted) {
    const key = r.doctor_name ?? `\u0000${r.doctor_specialty ?? ""}|${r.institution ?? ""}`;
    const n = norm(r.quote);
    const words = statementWords(r.quote);
    // loose: different ICD-10 codes printed on both are different diagnoses, however alike the words
    const icd = r.icd10 ? r.icd10.toUpperCase().replace(/\s+/g, "") : null;
    const matched = kept.filter((k) => !(loose && k.icd && icd && k.icd !== icd) && (same(k, n, words) || (loose ? similar(k.words, words) : sameStatement(k.words, words))));
    if (matched.length) {
      if (!loose || matched.some((k) => k.n === n)) continue;
      const known = new Set(matched.flatMap((k) => [...k.words]));
      if ([...words].filter((w) => !known.has(w)).length < DETAILS_WORDS) continue;
    }
    kept.push({ n, words, icd });
    let g = groups.get(key);
    if (!g) {
      g = { doctor: r.doctor_name, role: [r.doctor_specialty ?? r.study_type, r.institution].filter(Boolean).join(" · ") || null, last: r.doc_date, entries: [] };
      groups.set(key, g);
    }
    if (r.doc_date > g.last) g.last = r.doc_date;
    g.entries.push({ date: r.doc_date, doc: r.document_id, text: r.quote, ru: ru[r.quote] ?? null, icd10: r.icd10 });
  }
  for (const g of groups.values()) g.entries.sort((x, y) => y.date.localeCompare(x.date));
  return [...groups.values()].sort((a, b) => b.last.localeCompare(a.last));
}

/**
 * Anamnesis lines that are not the patient's history and are left out of the «Анамнез» list:
 * - drug lists ("FA: Furon, Xarelto, …", "Farmaka: …", "Glucophage 750mg XR 0-0-1") — the drugs have their own sections;
 * - a result still to come ("Byl vyšetřen na urologii, zprávu přinese.", "Byla na denzitometrii, výsledek zatím neví.");
 * - only the name of a treating doctor ("Ambulantní urolog: dr.Stolz").
 * A drug line that says the patient does NOT take a drug, stopped it or does not tolerate it ("Prestarium 5 mg nyní
 * nebere (…1-0-0)") is history, not a drug list: it stays.
 */
export function anamnesisNoise(q: string): boolean {
  const t = q.trim();
  if (/\bnebere\b|neužív|neuživ|přestal\w*\s+(?:brát|užívat)|vysadil|nesnáš|nesnes|netoleru|не\s+принима|отмен/i.test(t)) return false;
  if (/^(?:FA|Farmaka|Farmakologická anamnéza|Medikace|Léky|Chronická medikace|Trvalá medikace|Лекарства|Препараты)\s*:/i.test(t)) return true;
  // one drug with its dose and scheme: "Letrox 100ug 1-0-0 dlouhodobě stabilní dávka"
  if (t.length < 90 && /^\p{L}[\p{L}\-]+\s+\d/u.test(t) && /\d\s*(?:mg|ug|µg|mcg|g|ml|IU|j)\b/i.test(t) && /\b\d+(?:[.,]\d+)?\s*-\s*\d+(?:[.,]\d+)?\s*-\s*\d+/.test(t)) return true;
  if (/zprávu\s+přinese|přinese\s+zprávu|zprávu\s+dodá|dodá\s+zprávu|výsledek\s+(?:zatím|ještě)\s+neví|принес[её]т\s+заключение/i.test(t)) return true;
  if (/^[^:]{2,40}:\s*(?:MUDr|dr)\.?\s*\p{Lu}[\p{L}\-]*\.?\s*$/u.test(t)) return true;
  return false;
}

/**
 * Lines among the diagnoses that are paperwork, not a diagnosis: a lab order ("Laboratorní žádanka NEFR32403 *ODESLÁNO*"),
 * billed procedures ("Výkony (Ambulantní): 18021 (N189)", "Provedené výkony: DG:D21.2"), the insurer ("Plátce : 111"),
 * a referral form ("Poukaz na vyšetření: DG: E89.0"). Left out of the «Диагнозы» list.
 */
export function diagnosisNoise(q: string): boolean {
  return /laboratorní\s+žádank|\bžádank[ay]\b|\*\s*ODESL|^\s*(?:provedené\s+)?výkony\b|^\s*plátce\b|^\s*poukaz\s+na\s+vyšetření/i.test(q);
}

/**
 * One list for a section, not split by doctor: every statement once, at its EARLIEST appearance — a later one that
 * repeats it, continues it or shares most of its words is dropped (historyGroups firstOnly + loose); each with its document; newest first.
 */
export function historyList(rows: ItemRow[], section: string, ru: Record<string, string>): HistoryEntry[] {
  const noise = section === "anamnesis" ? anamnesisNoise : section === "diagnosis" ? diagnosisNoise : null;
  const kept = noise ? rows.filter((r) => r.section !== section || !noise(r.quote)) : rows;
  return historyGroups(kept, section, ru, true, true)
    .flatMap((g) => g.entries)
    .sort((a, b) => b.date.localeCompare(a.date) || b.doc - a.doc);
}

export interface HistoryDocEntry { date: string; doc: number; lines: { text: string; ru: string | null; icd10: string | null }[] }

/** historyList joined by document: the statements of one document make one entry (in their order), newest first. */
export function historyByDocument(rows: ItemRow[], section: string, ru: Record<string, string>): HistoryDocEntry[] {
  const out: HistoryDocEntry[] = [];
  const byDoc = new Map<number, HistoryDocEntry>();
  for (const e of historyList(rows, section, ru)) {
    let d = byDoc.get(e.doc);
    if (!d) { byDoc.set(e.doc, (d = { date: e.date, doc: e.doc, lines: [] })); out.push(d); }
    d.lines.push({ text: e.text, ru: e.ru, icd10: e.icd10 });
  }
  return out;
}

// ---------- actual drug scheme (from the latest medication list) ----------

export interface CurrentDrug {
  /** As written in the document ("Letrox", "Atoris"), not the catalog name. */
  drug: string;
  dose: string | null;
  /** First and latest date the drug was written in a medication list. */
  since: string;
  last: string;
  doc: number;
  who: string | null;
  quote: string;
  /** The previous different dose, when the dose was changed: where it was seen last. */
  prev_dose: { dose: string; date: string } | null;
  /** How the patient really takes it, set by hand (the documents say `dose`). */
  actual: { dose: string | null; note: string | null } | null;
}

export interface MedsNow {
  /** Date of the latest document that has a medication list; null when there is none. */
  as_of: string | null;
  doc: number | null;
  current: CurrentDrug[];
  /** Written earlier, not in the latest list. */
  earlier: { drug: string; dose: string | null; last: string; doc: number }[];
  /**
   * Written AFTER that list, alone in a document (another doctor copying "FA: Glucophage 500 1x1"):
   * shown apart, not as the scheme. `stopped` — the latest line before it that says the drug was stopped.
   */
  later: { drug: string; dose: string | null; date: string; doc: number; who: string | null; stopped: { date: string; doc: number; quote: string } | null }[];
  /** In the latest list, but marked by hand as not taken ("Magnosolv — does not take it"). */
  not_taking: { drug: string; dose: string | null; note: string | null; last: string; doc: number }[];
  /** Marked by hand as taken, but not in the latest list: "Zolpidem ½ tbl", "Guttalax". `seen` — its latest record in the documents, if any. */
  by_hand: { drug: string; dose: string | null; note: string | null; seen: { dose: string | null; date: string; doc: number } | null }[];
}

const stripAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const drugKey = (d: string) => stripAccents(d).toLowerCase().trim().split(/[\s/(,]+/)[0] ?? "";
/** "ATORIS" → "Atoris"; mixed case is kept. */
const drugName = (d: string) => {
  const t = d.trim();
  return t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t;
};
/** "10MG 1-0-0" → "10 mg 1-0-0"; only the unit is lowered. */
const doseText = (d: string | null) => (d ? d.trim().replace(/(\d)\s*(MG|UG|G|ML|MCG|IU|IJ)\b/g, (_m, n: string, u: string) => `${n} ${u.toLowerCase()}`) : null);

/** A dose as printed after a drug name: "75mg 2-0-3", "100 ug 1-0-0". */
const DOSE_RE = /^\d[\d.,/]*\s*(?:mg|ug|µg|mcg|g|ml|IU|j)\b/i;

/**
 * One medication line can carry several drugs: "Pregabalin 75mg 2-0-3, Sorvasta 20mg 1-0-0". The reading names one
 * (Sorvasta); every other part that is a name followed by a dose becomes a line of its own, quoted as that part.
 * Only when EVERY part of the line looks like that — a sentence with a comma is left alone.
 */
export function splitDrugLines<T extends { section: string; quote: string; drug: string | null; dose: string | null }>(items: T[]): T[] {
  const out: T[] = [];
  for (const i of items) {
    out.push(i);
    if (i.section !== "medication" || !i.drug) continue;
    const parts = i.quote.split(/[,;]\s+(?=\p{Lu})/u).map((p) => p.trim());
    if (parts.length < 2) continue;
    const read = parts.map((p) => /^(\p{L}[\p{L}\-]+)\s+(.+)$/u.exec(p)).map((m) => (m && DOSE_RE.test(m[2]) ? { drug: m[1], dose: m[2] } : null));
    if (read.some((r) => !r)) continue;
    const named = drugKey(i.drug);
    for (let n = 0; n < parts.length; n++) {
      if (drugKey(read[n]!.drug) === named) continue;
      out.push({ ...i, quote: parts[n], drug: read[n]!.drug, dose: read[n]!.dose });
    }
  }
  return out;
}

/**
 * The latest line up to `date` that says THIS drug was stopped: "Glucophage vysadit.", "vysadila Caltrate".
 * The stop word must stand next to the name in one sentence: "Caltrate vysadila - netoleruje. Lze užívat Calcium"
 * stops Caltrate, not Calcium. A pause around a procedure and a drug list ("FA: …") are not stops (as in drugHistories).
 */
function stoppedBefore(items: DashItem[], drug: string, date: string): { date: string; doc: number; quote: string } | null {
  const name = drugKey(drug).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (name.length < 3) return null;
  const stop = "(?:vysad|vysaz|netoler|zrus|ukonc|nebere|neuziva|отмен|прекрат|не принима)";
  const re = new RegExp(`(?<!\\p{L})${name}[^.]{0,30}?${stop}|${stop}\\p{L}*\\s+(?:\\p{L}+\\s+){0,2}${name}`, "iu");
  let found: { date: string; doc: number; quote: string } | null = null;
  for (const i of items) {
    if (i.date > date || PAUSE_RE.test(i.quote) || /^\s*(?:FA|Farmaka|Medikace)\s*:/i.test(i.quote)) continue;
    if (!re.test(stripAccents(i.quote).toLowerCase())) continue;
    if (!found || i.date >= found.date) found = { date: i.date, doc: i.doc, quote: i.quote };
  }
  return found;
}

/**
 * What the patient takes now, as far as the documents show: the drugs of the LATEST medication LIST — the newest
 * document that names at least two drugs — each with its dose as written. Drugs seen before but absent from that
 * list go to `earlier`. A drug written alone in a later document (a gastroenterologist copying one line of the
 * patient's old list) does not replace the scheme: it goes to `later`, with the line that stopped it, if any.
 * Without any document naming two drugs, the newest document is the list.
 */
export function currentMedications(allItems: DashItem[], actual: ActualIntake[] = []): MedsNow {
  // only lines where the reading named a drug (a free sentence like "trvale pouze vitamíny" is not a drug)
  const meds = splitDrugLines(allItems).filter((i) => i.section === "medication" && i.drug);
  if (!meds.length) return { as_of: null, doc: null, current: [], earlier: [], later: [], not_taking: [], by_hand: byHand(actual, [], new Set()) };
  const nameOf = (i: DashItem) => i.drug ?? "";
  const drugsOf = new Map<number, Set<string>>();
  for (const i of meds) (drugsOf.get(i.doc) ?? drugsOf.set(i.doc, new Set()).get(i.doc)!).add(drugKey(nameOf(i)));
  const lists = meds.filter((i) => drugsOf.get(i.doc)!.size >= 2);
  const pool = lists.length ? lists : meds;
  const asOf = pool.map((i) => i.date).sort().pop()!;
  const doc = Math.max(...pool.filter((i) => i.date === asOf).map((i) => i.doc));
  const laterItems = meds.filter((i) => i.date > asOf);
  // a later drug marked by hand as not taken ("Glucophage — не подошёл") goes to `not_taking`, not to «check whether she takes it»
  const markOf = (d: string) => actual.find((a) => a.key === drugKey(d));
  const laterStopped: MedsNow["not_taking"] = laterItems.filter((i) => markOf(nameOf(i))?.not_taking)
    .map((i) => ({ drug: drugName(nameOf(i)), dose: doseText(i.dose), note: markOf(nameOf(i))!.note, last: i.date, doc: i.doc }));
  const later: MedsNow["later"] = laterItems.filter((i) => !markOf(nameOf(i))?.not_taking).map((i) => ({
    drug: drugName(nameOf(i)), dose: doseText(i.dose), date: i.date, doc: i.doc, who: i.who, stopped: stoppedBefore(allItems, nameOf(i), i.date),
  }));
  later.sort((a, b) => b.date.localeCompare(a.date) || a.drug.localeCompare(b.drug));
  const history = new Map<string, DashItem[]>();
  for (const i of meds.filter((m) => m.date <= asOf).sort((a, b) => a.date.localeCompare(b.date) || a.doc - b.doc)) {
    const k = drugKey(nameOf(i));
    if (!k) continue;
    (history.get(k) ?? history.set(k, []).get(k)!).push(i);
  }
  const current: CurrentDrug[] = [];
  const earlier: MedsNow["earlier"] = [];
  const notTaking: MedsNow["not_taking"] = [];
  for (const [k, list] of history) {
    const last = list[list.length - 1];
    if (last.date === asOf) {
      let prev: CurrentDrug["prev_dose"] = null;
      for (let n = list.length - 2; n >= 0; n--) {
        if (list[n].dose && last.dose && differentDose(list[n].dose!, last.dose)) { prev = { dose: doseText(list[n].dose)!, date: list[n].date }; break; }
      }
      const mark = actual.find((a) => a.key === k);
      if (mark?.not_taking) { notTaking.push({ drug: drugName(nameOf(last)), dose: doseText(last.dose), note: mark.note, last: last.date, doc: last.doc }); continue; }
      current.push({ drug: drugName(nameOf(last)), dose: doseText(last.dose), since: list[0].date, last: last.date, doc: last.doc, who: last.who, quote: last.quote, prev_dose: prev,
        actual: mark && (mark.dose || mark.note) ? { dose: doseText(mark.dose), note: mark.note } : null });
    } else {
      earlier.push({ drug: drugName(nameOf(last)), dose: doseText(last.dose), last: last.date, doc: last.doc });
    }
    void k;
  }
  current.sort((a, b) => a.drug.localeCompare(b.drug));
  earlier.sort((a, b) => b.last.localeCompare(a.last) || a.drug.localeCompare(b.drug));
  const listed = new Set([...history.keys()].filter((k) => history.get(k)!.at(-1)!.date === asOf));
  return { as_of: asOf, doc, current, earlier, later, not_taking: [...notTaking, ...laterStopped], by_hand: byHand(actual, meds, listed) };
}

/** Drugs marked by hand as taken that the latest list does not have; their latest record in the documents, if any. */
function byHand(actual: ActualIntake[], meds: DashItem[], listed: Set<string>): MedsNow["by_hand"] {
  return actual.filter((a) => !a.not_taking && !listed.has(a.key)).map((a) => {
    const last = meds.filter((i) => drugKey(i.drug ?? "") === a.key).sort((x, y) => x.date.localeCompare(y.date) || x.doc - y.doc).at(-1);
    return { drug: drugName(a.drug), dose: doseText(a.dose), note: a.note, seen: last ? { dose: doseText(last.dose), date: last.date, doc: last.doc } : null };
  }).sort((x, y) => x.drug.localeCompare(y.drug));
}
const drugDoseKey = (d: string) => d.toLowerCase().replace(/\s+/g, "");
/** Two dose texts are different doses unless one only abbreviates the other ("1-0-0" vs "100mg 1-0-0"). */
const differentDose = (a: string, b: string) => {
  const x = drugDoseKey(a), y = drugDoseKey(b);
  return !(x === y || x.includes(y) || y.includes(x));
};

// ---------- blood pressure, height, weight, BMI (from the examination texts) ----------

export interface VitalRow {
  date: string;
  doc: number;
  bp: string | null;
  pulse: number | null;
  height: number | null;
  weight: number | null;
  /** BMI as printed, else computed from weight and height. */
  bmi: number | null;
  bmi_calc: boolean;
  /** Height taken from the nearest other examination (this one did not print it). */
  height_borrowed: boolean;
  /** Height set by hand in the database for this period (it wins over the printed one; BMI recomputed from it). */
  height_set: boolean;
}

/** A height set by hand: valid from `from` (ISO date) until the next entry. */
export interface KnownHeight { from: string; cm: number }

const num = (s: string) => parseFloat(s.replace(",", "."));
const within = (v: number, lo: number, hi: number) => (v >= lo && v <= hi ? v : null);

/** The hand-set height for a date: the latest entry that starts on or before it; the earliest entry also covers older dates. */
export function heightOn(known: KnownHeight[], date: string): number | null {
  if (!known.length) return null;
  const sorted = [...known].sort((a, b) => a.from.localeCompare(b.from));
  let h = sorted[0].cm;
  for (const k of sorted) if (k.from <= date) h = k.cm;
  return h;
}

/** Everything the examination lines say about pressure, pulse, height, weight and BMI, one row per document and date, newest first. */
export function vitalsFromItems(items: DashItem[], known: KnownHeight[] = []): VitalRow[] {
  const rows = new Map<string, VitalRow & { _bmiPrinted: boolean }>();
  for (const i of items) {
    // the history of past visits ("7/24 … TK 95/70, váha 88kg") is not a measurement on this document's date
    if (i.section === "anamnesis") continue;
    const q = i.quote;
    // "TK 94/69", and a range as printed: "Tlak : 85-90/55-60"
    const bp = /(?:\bTK\b|\btlak\b|krevn[ií]\s+tlak|давлен\w*|\bтиск\b|\bBP\b)\s*[:=]?\s*~?\s*(\d{2,3})(?:\s*-\s*(\d{2,3}))?\s*\/\s*(\d{2,3})(?:\s*-\s*(\d{2,3}))?/i.exec(q);
    const pulse = /\bP\b\s*:?\s*~?\s*(\d{2,3})/.exec(q) ?? /(?:puls|пульс\w*|\btep\b)\s*:?\s*~?\s*(\d{2,3})/i.exec(q);
    // Unlabeled "187 cm 82 kg" / "91kg 183cm" counts only when the line has both (a lone "120 cm" may be anything).
    const bareH = /(?<![\d.,])(\d{3}(?:[.,]\d+)?)\s*cm\b(?!\s*\/)/i.exec(q), bareW = /(?<![\d.,/])(\d{2,3}(?:[.,]\d+)?)\s*kg\b/i.exec(q);
    const both = bareH && bareW;
    const height = /(?:výška|vyska|рост|зріст|height)\s*:?\s*~?\s*(\d{2,3}(?:[.,]\d+)?)/i.exec(q) ?? (both ? bareH : null);
    // After a weight label the unit may be left out ("váha 94"), but not another unit ("hmotnost 55 g").
    const weight = /(?:váha|vaha|hmotnost|вес|вага|масса тела|weight)\s*:?\s*~?\s*(\d{2,3}(?:[.,]\d+)?)(?!\s*(?:g|gr|mg|ml|cm|mm)\b)(?![\d.,])/i.exec(q) ?? (both ? bareW : null);
    const bmi = /(?:BMI|ИМТ)\s*:?\s*~?\s*(\d{2}(?:[.,]\d+)?)/i.exec(q);
    const ok = (x: string | undefined, lo: number, hi: number) => (x === undefined ? true : within(+x, lo, hi) !== null);
    const sys = bp ? within(+bp[1], 60, 260) : null, dia = bp ? within(+bp[3], 30, 160) : null;
    const rangeOk = bp ? ok(bp[2], 60, 260) && ok(bp[4], 30, 160) && (!bp[2] || +bp[2] > +bp[1]) && (!bp[4] || +bp[4] > +bp[3]) : false;
    const v = {
      bp: bp && sys !== null && dia !== null && sys > dia && rangeOk ? `${sys}${bp[2] ? `-${bp[2]}` : ""}/${dia}${bp[4] ? `-${bp[4]}` : ""}` : null,
      pulse: pulse ? within(+pulse[1], 30, 220) : null,
      height: height ? within(num(height[1]), 100, 230) : null,
      weight: weight ? within(num(weight[1]), 20, 300) : null,
      bmi: bmi ? within(num(bmi[1]), 10, 70) : null,
    };
    if (v.bp === null && v.pulse === null && v.height === null && v.weight === null && v.bmi === null) continue;
    const key = `${i.date}|${i.doc}`;
    const r = rows.get(key) ?? { date: i.date, doc: i.doc, bp: null, pulse: null, height: null, weight: null, bmi: null, bmi_calc: false, height_borrowed: false, height_set: false, _bmiPrinted: false };
    r.bp ??= v.bp; r.pulse ??= v.pulse; r.height ??= v.height; r.weight ??= v.weight;
    if (v.bmi !== null && !r._bmiPrinted) { r.bmi = v.bmi; r._bmiPrinted = true; }
    rows.set(key, r);
  }
  const list = [...rows.values()];
  if (known.length) {
    // The height set by hand is the truth for its period: it replaces the printed one, and BMI is computed from it.
    for (const r of list) {
      r.height = heightOn(known, r.date);
      r.height_set = true;
      if (r.weight !== null) { r.bmi = Math.round((r.weight / (r.height! / 100) ** 2) * 10) / 10; r.bmi_calc = true; }
      else if (r._bmiPrinted) r.bmi_calc = false;
    }
    return list
      .map(({ _bmiPrinted, ...r }) => (void _bmiPrinted, r))
      .sort((a, b) => b.date.localeCompare(a.date) || b.doc - a.doc);
  }
  const withHeight = list.filter((r) => r.height !== null);
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
  for (const r of list) {
    if (r.height === null && r.weight !== null && !r._bmiPrinted && withHeight.length) {
      const near = withHeight.reduce((a, b) => (Math.abs(day(b.date) - day(r.date)) < Math.abs(day(a.date) - day(r.date)) ? b : a));
      r.height = near.height; r.height_borrowed = true;
    }
    if (!r._bmiPrinted && r.weight !== null && r.height !== null) {
      r.bmi = Math.round((r.weight / (r.height / 100) ** 2) * 10) / 10;
      r.bmi_calc = true;
    }
  }
  return list
    .map(({ _bmiPrinted, ...r }) => (void _bmiPrinted, r))
    .sort((a, b) => b.date.localeCompare(a.date) || b.doc - a.doc);
}

// ---------- heart examinations: ECG, echocardiography, Holter ECG, ABPM (from the examination texts) ----------

export type CardioKind = "ecg" | "holter" | "abpm" | "echo";
export interface CardioLine {
  text: string;
  ru: string | null;
}
export interface CardioEntry { date: string; doc: number; kind: CardioKind; lines: CardioLine[] }

const ABPM_RE = /\bABPM\b|\bTK\s*-?\s*holter/i;
const HOLTER_RE = /holter/i;
const ECG_RE = /\b(?:EKG|ECG)\b|ЭКГ|\bQRS\b|\bQTc?\b|\bPQ\s*\d/i;
// No bare "TTE": it is also a total thyroidectomy. Catheterization lines (LVG, SKG) are not echo.
const ECHO_RE = /echokardio|\becho\b|ЭхоКГ|УЗИ сердца|levá komora|\bLKd\b|\bEF\s*LK\b|\bEFLK\b|\bEF\b|\bEFPK\b|MAPSE|TAPSE|\bPASP\b|LVEDP|chlop|regurgitac|mitráln|trikuspid|aortální:|pulmonální:|perikard|hypokin|poruchy kinetiky|srdečních oddíl|dilatace\s+(?:obou\s+|všech\s+)?(?:síní|srdečních)|septum síní/i;
const NOT_ECHO_RE = /\bLVG\b|\bSKG\b/;
// A line after a Holter heading without its own keyword: heart rate, ectopy, pauses — the Holter ECG.
const HOLTER_CONT_RE = /frekvenc|\bTF\b|ektopi|dysrytm|stah|\bKES\b|\bKT\b|\bAVB\b|pauz|kuplet|tachykard/i;

function cardioKind(q: string, prev: CardioKind | null): CardioKind | null {
  if (ABPM_RE.test(q)) return "abpm";
  if (HOLTER_RE.test(q)) return "holter";
  if ((prev === "holter" || prev === "abpm") && HOLTER_CONT_RE.test(q)) return "holter";
  if (prev && /^\s*Z\s*:/.test(q)) return prev;
  if (ECG_RE.test(q)) return "ecg";
  if (ECHO_RE.test(q) && !NOT_ECHO_RE.test(q)) return "echo";
  return null;
}

const KIND_ORDER: CardioKind[] = ["ecg", "holter", "abpm", "echo"];

/**
 * ECG, echo, Holter ECG and ABPM descriptions from the examination lines (findings and the doctor's conclusion),
 * one entry per document and kind, newest first. A line copied unchanged from an older document is left out
 * (the doctor carried the old description over); an entry with nothing new is left out too.
 */
export function cardioStudies(items: DashItem[], ru: Record<string, string> = {}): CardioEntry[] {
  const entries = new Map<string, CardioEntry>();
  let prevDoc = -1, prevSection = "", prev: CardioKind | null = null;
  // items come in document order (date, document, line), so a line can continue the one before it
  for (const i of items) {
    if (i.section !== "finding" && i.section !== "conclusion") { continue; }
    if (i.doc !== prevDoc || i.section !== prevSection) prev = null;
    prevDoc = i.doc; prevSection = i.section;
    const kind = cardioKind(i.quote, prev);
    prev = kind;
    if (!kind) continue;
    const key = `${i.doc}|${kind}`;
    const e = entries.get(key) ?? { date: i.date, doc: i.doc, kind, lines: [] };
    e.lines.push({ text: i.quote, ru: ru[i.quote] ?? null });
    entries.set(key, e);
  }
  const list = [...entries.values()];
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const firstDoc = new Map<string, number>();
  for (const e of [...list].sort((a, b) => a.date.localeCompare(b.date) || a.doc - b.doc)) {
    e.lines = e.lines.filter((l) => {
      const k = `${e.kind}|${norm(l.text)}`;
      const f = firstDoc.get(k);
      if (f === undefined) firstDoc.set(k, e.doc);
      return f === undefined || f === e.doc;
    });
  }
  return list.filter((e) => e.lines.length).sort((a, b) => b.date.localeCompare(a.date) || b.doc - a.doc || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

// ---------- ultrasound of the other organs (everything but the heart): abdomen, kidneys, prostate, scrotum, thyroid… ----------

export type UsgOrgan = "liver" | "gallbladder" | "spleen" | "pancreas" | "aorta" | "kidneys" | "bladder" | "prostate" | "scrotum" | "pelvis" | "thyroid" | "breast" | "vessels" | "nodes" | "abdomen";
export interface UsgEntry { date: string; doc: number; organs: UsgOrgan[]; lines: CardioLine[] }

/** A line that opens an ultrasound description: "USG břicha 7/22", "USG skrota:", "sonograficky", "UZ břicha". */
const USG_START_RE = /\bUSG\b|\bUZ\b|\bSONO\b|sonograf|ultrazvuk|ultrasonograf|\bsono\b|УЗИ|УЗД/i;
/** A study title that is an ultrasound and nothing else (a colonoscopy "+ UZ břicha" is read line by line). */
const USG_STUDY_RE = /ultrasonograf|sonograf|ultrazvuk|\bUSG\b|\bUZ\b|УЗИ|УЗД/i;
const OTHER_STUDY_RE = /kolosk|gastrosk|endosk|\bCT\b|\bMR\b|\bMRI\b|\bRTG\b|rentgen|scintigraf|denzitometr|\bDXA\b/i;
const USG_ORGANS: [UsgOrgan, RegExp][] = [
  ["liver", /\bjátr|\bjatr|jaterní|\bhepat|vena portae|\bv\. portae|печен/i],
  ["gallbladder", /žlučník|žlučov|choledoch|cholecyst|желчн/i],
  ["spleen", /slezin|селез/i],
  ["pancreas", /pankrea|поджелуд/i],
  ["aorta", /\baort|аорт/i],
  ["kidneys", /ledvin|\bren(?:ál|o)|nefro|почк/i],
  ["bladder", /měchýř|(?<!\p{L})M\.\s?m\.|мочев\p{L}* пузыр/iu],
  ["prostate", /prostat|простат/i],
  ["scrotum", /skrot|varl|hydrok[ée]l|varikok[ée]l|яичк|мошон/i],
  ["pelvis", /děloh|ovari|vaječník|adnex|матк|яичник/i],
  ["thyroid", /štítn|щитовид/i],
  ["breast", /\bprs[ůuy]|\bprsou|молочн/i],
  ["vessels", /karotid|\bžil\w*\s+(?:obou\s+)?(?:DK|HK|dolních|horních)|сосуд|сонн/i],
  ["nodes", /(?<!\p{L})LU(?!\p{L})|uzlin|lymfadeno|лимф/u],
  ["abdomen", /dutin\w* břišn|meteoris|volná tekutina|břich|брюшн/i],
];
/** Words of an organ description; a line after an ultrasound heading with none of these ends the description ("Moč chemicky…"). */
const USG_CONT_RE = /echogen|kontur|ložisk|dilatac|lithi|doppler|\bRI\s*=|perfuz|tekutin|parenchym|cyst|konkrement|stěn|\d\s*(?:mm|cm|ml|g|gr)\b/i;

/** Wording only an ultrasound description uses: "Difuzní hepatopatie typu steatozy, v přehledném úseku bez ložisek". */
const USG_WORDS_RE = /echogen|v přehledném úseku|hepatopatie typu steat|sonografick/i;
/** "Koloskopické vyšetření (+ UZ břicha 26.6.2024)": an ultrasound printed in the report of another study, with its date. */
const USG_ALONG_RE = /\+\s*(?:UZ|USG|sono)\b[^)]*/i;
/** Lines of the colonoscopy itself in such a report. */
const COLON_RE = /ileum|sigm|rekt|kolon|c[ée]k|střev|divertik|hemor|polyp|polip|BBPS|příprav|anál/i;
/** CT / MRI wording: a line after an ultrasound line that reads like this is from another study ("Lipodystrofie pankreatu", "nižších denzit"). */
const NOT_USG_RE = /denzit|lipodystrof|\bCT\b|\bMR\b|\bMRI\b|vakuov|pseudoartikul|\bSUV\b/i;
const ABDOMEN_ORGANS = new Set<UsgOrgan>(["liver", "gallbladder", "spleen", "pancreas", "kidneys", "aorta", "abdomen"]);

const usgOrgans = (q: string): UsgOrgan[] => USG_ORGANS.filter(([, re]) => re.test(q)).map(([o]) => o);

/**
 * Ultrasound descriptions of the organs other than the heart, one entry per document, newest first.
 * A whole ultrasound report counts line by line; in a doctor's report the description starts at a line that says
 * it is an ultrasound ("USG břicha 7/22", "USG skrota:") and goes on while the lines describe organs — so a palpation
 * finding ("Per rectum: … adenom prostaty") never counts as an ultrasound. Heart echo stays in the heart section;
 * a line copied unchanged from an older document is left out, as there.
 */
export function ultrasoundStudies(items: DashItem[], ru: Record<string, string> = {}): UsgEntry[] {
  const entries = new Map<number, UsgEntry>();
  let prevDoc = -1, prevSection = "", inUsg = false, prevCardio: CardioKind | null = null;
  for (const i of items) {
    if (i.section !== "finding" && i.section !== "conclusion") continue;
    if (i.doc !== prevDoc || i.section !== prevSection) { inUsg = false; prevCardio = null; }
    prevDoc = i.doc; prevSection = i.section;
    const q = i.quote;
    const cardio = cardioKind(q, prevCardio);
    prevCardio = cardio;
    const wholeReport = i.docType === "imaging_report" && !!i.who && USG_STUDY_RE.test(i.who) && !OTHER_STUDY_RE.test(i.who);
    const along = i.docType === "imaging_report" && !!i.who && USG_ALONG_RE.test(i.who) && !wholeReport;
    const organs = usgOrgans(q);
    let take: boolean;
    if ((cardio === "echo" && !organs.length) || (!wholeReport && NOT_USG_RE.test(q) && !USG_START_RE.test(q))) take = false;
    else if (wholeReport) take = true;
    else if (USG_START_RE.test(q) || (organs.length > 0 && USG_WORDS_RE.test(q))) take = true;
    // the ultrasound part of a colonoscopy report "(+ UZ břicha 26.6.2024)": the abdominal organs, not the bowel
    else if (along && !COLON_RE.test(q) && (organs.some((o) => ABDOMEN_ORGANS.has(o)) || USG_CONT_RE.test(q))) take = true;
    else take = inUsg && !(along && COLON_RE.test(q)) && (organs.length > 0 || USG_CONT_RE.test(q));
    inUsg = take;
    if (!take) continue;
    if (!wholeReport && !organs.length && !USG_CONT_RE.test(q)) continue;
    // the date of an ultrasound printed with another study is the one written with it: "+ UZ břicha 26.6.2024"
    const alongDate = along ? fullDateOf(USG_ALONG_RE.exec(i.who!)![0]) : null;
    const e = entries.get(i.doc) ?? { date: alongDate && alongDate <= i.date ? alongDate : i.date, doc: i.doc, organs: [], lines: [] };
    for (const o of organs) if (!e.organs.includes(o)) e.organs.push(o);
    e.lines.push({ text: q, ru: ru[q] ?? null });
    entries.set(i.doc, e);
  }
  const list = [...entries.values()];
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const firstDoc = new Map<string, number>();
  for (const e of [...list].sort((a, b) => a.date.localeCompare(b.date) || a.doc - b.doc)) {
    e.lines = e.lines.filter((l) => {
      const k = norm(l.text);
      const f = firstDoc.get(k);
      if (f === undefined) firstDoc.set(k, e.doc);
      return f === undefined || f === e.doc;
    });
  }
  const order = USG_ORGANS.map(([o]) => o);
  for (const e of list) e.organs.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return list.filter((e) => e.lines.length).sort((a, b) => b.date.localeCompare(a.date) || b.doc - a.doc);
}

// ---------- X-ray, CT, MRI, densitometry, scintigraphy (every imaging study except ultrasound and the heart) ----------

export type ImagingKind = "xray" | "ct" | "mri" | "dxa" | "nuclear" | "other";
/** `date`: ISO, or "yyyy-mm" / "yyyy" when a quoting doctor writes only that ("Rtg LSp (6/25)"). */
export interface ImagingEntry { date: string; doc: number; kind: ImagingKind; /** The study as printed ("RTG - Hrudník - PA/AP projekce", "Rtg LSp (6/25)"). */ study: string | null; lines: CardioLine[] }

/** More specific first: "DXA - denzitometrie" is not an X-ray; "Plíce ZP" (zadopřední projekce) is a chest X-ray. */
const IMAGING_KINDS: [ImagingKind, RegExp][] = [
  ["dxa", /\bDXA\b|\bDEXA\b|denzitometr|osteodenzit/i],
  ["nuclear", /scintigraf|\bPET\b|\bSPECT\b/i],
  ["ct", /\bCT\b|\bHRCT\b|\bCTA\b|výpočetní\s+tomograf/i],
  ["mri", /\bMR\b|\bMRI\b|magnetick\w*\s+rezonan/i],
  ["xray", /\bRTG\b|\bRtg\b|rentgen|skiagra|\bZP\b|\bPA\/AP\b|\bsnímek\b/i],
];
const imagingKind = (s: string): ImagingKind | null => IMAGING_KINDS.find(([, re]) => re.test(s))?.[0] ?? null;
/** A line of a doctor's report that quotes a study: "Rtg LSp (6/25): Sinskolioza…", "DXA (1/25): Prokazujeme…". */
const IMAGING_LINE_RE = /^\s*((?:RTG|Rtg|rtg|CT|HRCT|MR|MRI|DXA|DEXA|[Dd]enzitometrie|[Ss]cintigrafie)\b[^:]{0,40}):\s*\S/;
/** Not an imaging report of this block: ultrasound (its own block), endoscopy (procedures), the heart (its own block). */
const NOT_IMAGING_STUDY_RE = /kolosk|gastrosk|endosk|echokard|\bEKG\b|holter/i;

/**
 * Imaging studies other than ultrasound: a whole imaging report (RTG, CT, MR, DXA, scintigraphy — its findings and
 * conclusion), and a line of another doctor's report that quotes one ("Rtg LSp (6/25): …") — one entry per quoted study,
 * dated by what it writes, and left out when it only quotes a report that is itself in the documents (the same kind
 * and month). Newest first; a line copied unchanged from an older document is left out.
 */
export function imagingStudies(items: DashItem[], ru: Record<string, string> = {}): ImagingEntry[] {
  const entries = new Map<string, ImagingEntry & { quoted: boolean }>();
  for (const i of items) {
    if (i.section !== "finding" && i.section !== "conclusion") continue;
    const q = i.quote;
    let kind: ImagingKind | null = null, study: string | null = null, date = i.date, quoted = false;
    if (i.docType === "imaging_report") {
      const who = i.who ?? "";
      if (NOT_IMAGING_STUDY_RE.test(who) || (USG_START_RE.test(who) && !imagingKind(who))) continue;
      kind = imagingKind(who) ?? "other";
      study = i.who;
    } else {
      const m = IMAGING_LINE_RE.exec(q);
      if (!m) continue;
      kind = imagingKind(m[1]);
      study = m[1].trim();
      date = anyDate(study, i.date) ?? i.date;
      quoted = true;
    }
    if (!kind) continue;
    const key = quoted ? `${i.doc}|${kind}|${study}` : `${i.doc}|${kind}`;
    const e = entries.get(key) ?? { date, doc: i.doc, kind, study, lines: [], quoted };
    e.lines.push({ text: q, ru: ru[q] ?? null });
    entries.set(key, e);
  }
  const reports = [...entries.values()].filter((e) => !e.quoted);
  const list = [...entries.values()].filter((e) => !e.quoted || !reports.some((r) => r.kind === e.kind && r.date.slice(0, 7) === e.date.slice(0, 7)))
    .map(({ quoted, ...e }) => { void quoted; return e; });
  const seen = new Map<string, number>();
  for (const e of [...list].sort((a, b) => a.date.localeCompare(b.date) || a.doc - b.doc)) {
    e.lines = e.lines.filter((l) => {
      const k = l.text.toLowerCase().replace(/\s+/g, " ").trim();
      const f = seen.get(k);
      if (f === undefined) seen.set(k, e.doc);
      return f === undefined || f === e.doc;
    });
  }
  return list.filter((e) => e.lines.length).sort((a, b) => b.date.localeCompare(a.date) || b.doc - a.doc);
}
