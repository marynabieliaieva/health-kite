// Related analytes shown and summarized together, indices computed from them, and a plain summary
// of what is out of range — the overview a person reads before the individual charts.
// Everything here is arithmetic on confirmed values; no diagnosis is made.
import type { DashItem, DashPoint, DashSeries } from "./dashboard.js";
import type { ItemRow } from "./store.js";

export interface PanelDef {
  id: string;
  title: string;
  /** What the group is about, in plain words. */
  about: string;
  members: string[]; // analyte ids, in display order
}

export const PANELS: PanelDef[] = [
  {
    id: "iron", title: "Железо и анемия",
    about: "Хватает ли организму железа и гемоглобина: гемоглобин и эритроциты показывают результат, ферритин — запасы железа, железо и насыщение трансферрина — сколько его переносится сейчас.",
    members: ["hgb", "rbc", "hct", "mcv", "mch", "mchc", "rdw", "ferritin", "iron", "tsat", "transferrin", "tibc", "uibc", "stfr", "stfr_index", "b12", "folate"],
  },
  {
    id: "thyroid", title: "Щитовидная железа",
    about: "ТТГ — сигнал гипофиза щитовидной железе; Т4 и Т3 — её гормоны; антитела к ТПО — признак аутоиммунного процесса.",
    members: ["tsh", "ft4", "ft3", "atpo"],
  },
  {
    id: "lipids", title: "Холестерин и жиры",
    about: "LDL — «плохой» холестерин, HDL — «хороший», non-HDL — всё, кроме хорошего; триглицериды — жиры крови. Индексы посчитаны программой из этих значений.",
    members: ["chol", "ldl", "hdl", "non_hdl", "tg", "chol_hdl", "ldl_hdl", "aip"],
  },
  {
    id: "inflammation", title: "Лейкоциты и воспаление",
    about: "Лейкоциты и их виды подсказывают характер воспаления: нейтрофилы чаще растут при бактериальном, лимфоциты — при вирусном, эозинофилы — при аллергии и паразитах; СРБ и СОЭ — общие маркеры воспаления. NLR — соотношение нейтрофилов и лимфоцитов, посчитано программой.",
    members: ["wbc", "neut_pct", "lymph_pct", "mono_pct", "eos_pct", "baso_pct", "crp", "esr", "ddimer"],
  },
  { id: "liver", title: "Печень", about: "Ферменты печени (АЛТ, АСТ, ГГТ, ЩФ) и билирубин.", members: ["alt", "ast", "ggt", "alp", "bili_total", "bili_direct", "protein_total"] },
  { id: "kidney", title: "Почки", about: "Креатинин, мочевина и посчитанная лабораторией скорость фильтрации (eGFR).", members: ["creat", "urea", "egfr", "uric"] },
  { id: "glucose", title: "Сахар", about: "Глюкоза натощак и гликированный гемоглобин (средний сахар за 2–3 месяца).", members: ["glucose", "hba1c"] },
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
  text: string;
}

export interface PanelSummary {
  id: string;
  title: string;
  about: string;
  status: "attention" | "ok" | "nodata";
  findings: PanelFinding[];
  /** Series keys of this group: measured analytes and computed indices. */
  keys: string[];
}

const fmtDate = (iso: string) => iso.split("-").reverse().join(".");

export function summarizePanels(series: DashSeries[], computed: DashSeries[]): PanelSummary[] {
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
      const name = RU[s.analyte_id!] ?? s.name;
      const unit = s.unit ? ` ${s.unit}` : "";
      if (last.out) {
        const prev = pts.length > 1 ? pts[pts.length - 2] : null;
        findings.push({
          level: "out",
          text: `${name}: ${last.out === "high" ? "выше" : "ниже"} нормы — ${last.text}${unit} (${fmtDate(last.date)})${prev ? `, до этого ${prev.text} (${fmtDate(prev.date)})${prev.out ? ", тоже вне нормы" : ""}` : ""}`,
        });
      } else if (pts.some((p) => p.out)) {
        const lastOut = [...pts].reverse().find((p) => p.out)!;
        findings.push({ level: "trend", text: `${name}: ${fmtDate(last.date)} в норме (${last.text}${unit}), но ${fmtDate(lastOut.date)} был ${lastOut.out === "high" ? "выше" : "ниже"} нормы (${lastOut.text})` });
      }
    }
    if (findings.length === 0 && members.length) findings.push({ level: "ok", text: `Показатели группы (${members.length}) в последних анализах — в пределах норм бланков.` });
    return {
      id: panel.id,
      title: panel.title,
      about: panel.about,
      status: members.length === 0 ? "nodata" : findings.some((f) => f.level !== "ok") ? "attention" : "ok",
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

export interface HistoryEntry { date: string; text: string; ru: string | null; icd10: string | null }
export interface HistoryGroup {
  /** Doctor as printed; null when the document does not name one. */
  doctor: string | null;
  /** Specialty / kind of visit and the institution. */
  role: string | null;
  last: string;
  entries: HistoryEntry[];
}

/**
 * Anamnesis or diagnoses of one section, grouped by the doctor who wrote them (a document without a doctor's
 * name is kept apart, not attributed to anybody). `ru` = a Russian translation of a statement written in
 * another language (Czech), when one is stored.
 *
 * Repeats: by default a statement repeated in later documents of the same doctor is shown once, with the
 * date of its latest appearance. With `firstOnly` a statement is kept once across ALL doctors, at its
 * FIRST appearance (the doctor and date who wrote it first); a later one that is the same text, or only
 * the same text continued ("… s.r." / "… NNH 10/22"), counts as a repeat.
 */
export function historyGroups(rows: ItemRow[], section: string, ru: Record<string, string>, firstOnly = false): HistoryGroup[] {
  const norm = (q: string) => q.toLowerCase().replace(/[\s.,;:]+/g, " ").trim();
  const groups = new Map<string, HistoryGroup>();
  const kept: string[] = [];
  const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 15 && (a.startsWith(b) || b.startsWith(a)));
  const sorted = rows
    .filter((r) => r.section === section)
    .sort((a, b) => (firstOnly ? a.doc_date.localeCompare(b.doc_date) || a.document_id - b.document_id : b.doc_date.localeCompare(a.doc_date) || b.document_id - a.document_id));
  for (const r of sorted) {
    const key = r.doctor_name ?? `\u0000${r.doctor_specialty ?? ""}|${r.institution ?? ""}`;
    const n = norm(r.quote);
    const dup = firstOnly ? kept.some((k) => same(k, n)) : kept.includes(`${key}|${n}`);
    if (dup) continue;
    kept.push(firstOnly ? n : `${key}|${n}`);
    let g = groups.get(key);
    if (!g) {
      g = { doctor: r.doctor_name, role: [r.doctor_specialty ?? r.study_type, r.institution].filter(Boolean).join(" · ") || null, last: r.doc_date, entries: [] };
      groups.set(key, g);
    }
    if (r.doc_date > g.last) g.last = r.doc_date;
    g.entries.push({ date: r.doc_date, text: r.quote, ru: ru[r.quote] ?? null, icd10: r.icd10 });
  }
  for (const g of groups.values()) g.entries.sort((x, y) => y.date.localeCompare(x.date));
  return [...groups.values()].sort((a, b) => b.last.localeCompare(a.last));
}
