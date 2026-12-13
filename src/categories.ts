// The usual sections of a lab report, for the table of all results: every measured analyte goes to
// exactly one section. Catalogued analytes by id; the rest (antibodies, urine, coagulation...) by name.
import type { DashSeries } from "./dashboard.js";

export interface CategoryDef {
  id: string;
  title: string;
  /** Czech title (the «Čeština» switch). */
  cs: string;
  ids: string[];
  /** For analytes outside the catalog: a pattern on the printed name (and unit). */
  match?: RegExp;
}

export const CATEGORIES: CategoryDef[] = [
  { id: "cbc", title: "Общий анализ крови", cs: "Krevní obraz", ids: ["hgb", "rbc", "hct", "mcv", "mch", "mchc", "rdw", "plt", "mpv", "pdw", "wbc", "neut_pct", "lymph_pct", "mono_pct", "eos_pct", "baso_pct", "esr"],
    match: /(^|[^a-z])luc(#|[^a-z]|$)|retikul|ery\.?k[řr]ivka|trombokrit|\bpct\b|normoblast|granulocyt/i },
  { id: "glucose", title: "Углеводный обмен", cs: "Metabolismus cukrů", ids: ["glucose", "hba1c"], match: /inzul|insulin|c-?pept|homa/i },
  { id: "lipids", title: "Липидный профиль", cs: "Lipidový profil", ids: ["chol", "hdl", "ldl", "non_hdl", "tg", "chol_hdl", "ldl_hdl", "aip"], match: /lipoprot|apo ?[ab]|lp\(a\)/i },
  { id: "liver", title: "Печень и белки", cs: "Játra a bílkoviny", ids: ["alt", "ast", "ggt", "alp", "bili_total", "bili_direct", "protein_total", "albumin", "ag_ratio", "ld", "ck", "amylase_p"], match: /fib-?4|albumin|bilirub|cholinest|\bldh?\b|amyl|lipas/i },
  { id: "kidney", title: "Почки и электролиты", cs: "Ledviny a elektrolyty", ids: ["creat", "egfr", "urea", "uric", "creat_clear", "creat_u24", "na", "k", "cl", "ca", "ca_ion", "phos", "mg", "acr", "pcr", "u_alb"], match: /^s,?p?_?(na|k|cl|ca|mg|p)\b|natrium|sod[ií]k|draslík|kalium|chlorid|vápník|kalcium|hořčík|fosfor|cystatin|osmolal/i },
  { id: "iron", title: "Железо и анемия", cs: "Železo a chudokrevnost", ids: ["ferritin", "iron", "tsat", "transferrin", "tibc", "uibc", "stfr", "stfr_index"], match: /vazebn|ferit|transfer/i },
  { id: "vitamins", title: "Витамины", cs: "Vitaminy", ids: ["vitd", "b12", "folate"], match: /vitam|kys\.? listov|folát|kalcidiol|25-?oh/i },
  { id: "inflammation", title: "Воспаление", cs: "Zánět", ids: ["crp"], match: /prokalcitonin|\bpct\b|interleukin|il-6|sérov[ýy] amyloid/i },
  { id: "coag", title: "Свёртывание крови", cs: "Srážlivost krve", ids: ["ddimer"], match: /aptt|protromb|\binr\b|quick|fibrinog|antitromb|d-?dim/i },
  { id: "thyroid", title: "Щитовидная железа", cs: "Štítná žláza", ids: ["tsh", "ft4", "ft3", "atpo"], match: /thyre|tyre|\btg\b|trab|\bt[34]\b/i },
  { id: "hormones", title: "Половые и другие гормоны", cs: "Pohlavní a jiné hormony", ids: ["fsh", "lh", "e2", "prog", "amh", "prl", "testo", "dheas", "shbg", "hcg"], match: /kortizol|cortisol|estradi|progest|androst|17-?oh|acth|růst|igf|aldoster|renin|parathorm|\bpth\b/i },
  // infections before immunology: "Anti-HCV", "Toxoplasma IgG" are infections
  { id: "infections", title: "Инфекции", cs: "Infekce", ids: [], match: /aslo|antistreptolys|hbs|hbc|hcv|hiv|trepon|syfil|toxopl|cmv|cytomeg|ebv|epstein|borreli|chlamyd|mycoplasm|pneumoniae|herpes|hsv|rubeol|zarděn|spalničk|varicel|helicobact|quantiferon/i },
  { id: "immunology", title: "Иммунология и аутоантитела", cs: "Imunologie a autoprotilátky", ids: ["lymph_subset", "rf"], match: /\bcd\d|lymfocyty|\bnk\b|\bnkt\b|\bil-\d|\bige\b|\biga\b|\bigg\b|\bigm\b|imunoglob|komplement|(^|[^a-z])c[34]c?([^a-z]|$)|\bana\b|anti|apla|protilát|fosfolip|ccp|\bena\b|dsdna|anca/i },
  { id: "urine", title: "Анализ мочи", cs: "Rozbor moči", ids: [], match: /^\s*u[_-]|moč|urine|sediment|^\s*ph\s*$|specifick[áa] hustota/i },
  { id: "other", title: "Прочее", cs: "Ostatní", ids: [] },
];

const URINE_UNIT = /elem|hpf|zorn|po[čc]et/i;

/** Section of one series (the last one, "Прочее", catches the rest). */
export function categoryOf(s: Pick<DashSeries, "analyte_id" | "name" | "unit">): string {
  if (/^\s*u[_-]/i.test(s.name) || (s.unit && URINE_UNIT.test(s.unit))) return "urine";
  // Antibodies ("Anti PS/PT … protrombin", "APLA") are immunology, unless they are an infection test.
  const infections = CATEGORIES.find((c) => c.id === "infections")!;
  if (/(^|[^a-z])anti|apla|protilát/i.test(s.name) && !/antitromb/i.test(s.name) && !infections.match!.test(s.name)) return "immunology";
  if (s.analyte_id) {
    const byId = CATEGORIES.find((c) => c.ids.includes(s.analyte_id!));
    if (byId) return byId.id;
  }
  const byName = CATEGORIES.find((c) => c.match?.test(s.name));
  return byName?.id ?? "other";
}

/** Sections in the usual order, each with its series keys in catalog order; empty sections are left out. */
export function categorize(series: DashSeries[], lang: "ru" | "cs" = "ru"): { id: string; title: string; keys: string[] }[] {
  return CATEGORIES.map((c) => {
    const members = series.filter((s) => !s.computed && categoryOf(s) === c.id);
    const rank = (s: DashSeries) => (s.analyte_id && c.ids.includes(s.analyte_id) ? c.ids.indexOf(s.analyte_id) : c.ids.length);
    members.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    return { id: c.id, title: lang === "cs" ? c.cs : c.title, keys: members.map((s) => s.key) };
  }).filter((c) => c.keys.length > 0);
}
