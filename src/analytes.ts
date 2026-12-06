// Catalog of common analytes: names on Russian/Ukrainian/English forms, typical units
// and a WIDE "physically possible" range. The range is not the norm — it only catches
// misreads such as a lost decimal point (Hb 1300 instead of 130).

export interface AnalyteInfo {
  id: string;
  aliases: string[]; // lower-case fragments
  units: Record<string, [number, number]>; // unit (normalized) -> plausible [min, max]
  /** Part of the leukocyte differential in percent. */
  differential?: boolean;
}

export const ANALYTES: AnalyteInfo[] = [
  { id: "hgb", aliases: ["гемоглобин", "hemoglobin", "haemoglobin", "hgb", "hb"], units: { "g/l": [30, 250], "g/dl": [3, 25] } },
  { id: "rbc", aliases: ["эритроцит", "еритроцит", "erythrocyte", "rbc"], units: { "10^12/l": [1, 9] } },
  { id: "wbc", aliases: ["лейкоцит", "лейкоцит", "leukocyte", "wbc", "white blood"], units: { "10^9/l": [0.3, 150] } },
  { id: "plt", aliases: ["тромбоцит", "platelet", "plt"], units: { "10^9/l": [5, 2000] } },
  { id: "hct", aliases: ["гематокрит", "hematocrit", "hct"], units: { "%": [10, 75], "l/l": [0.1, 0.75] } },
  { id: "mcv", aliases: ["mcv", "средний объем эритроцит", "середній об"], units: { fl: [50, 140] } },
  { id: "mch", aliases: ["mch", "среднее содержание гемоглобина", "середній вміст гемоглобіну"], units: { pg: [10, 50] } },
  { id: "mchc", aliases: ["mchc", "средняя концентрация гемоглобина", "середня концентрація гемоглобіну"], units: { "g/l": [200, 450], "g/dl": [20, 45] } },
  { id: "esr", aliases: ["соэ", "шое", "esr", "скорость оседания", "швидкість осідання"], units: { "mm/h": [0, 150] } },
  { id: "neut_pct", aliases: ["нейтрофил", "нейтрофіл", "neutrophil", "neu"], units: { "%": [0, 100] }, differential: true },
  { id: "lymph_pct", aliases: ["лимфоцит", "лімфоцит", "lymphocyte", "lym"], units: { "%": [0, 100] }, differential: true },
  { id: "mono_pct", aliases: ["моноцит", "monocyte", "mon"], units: { "%": [0, 100] }, differential: true },
  { id: "eos_pct", aliases: ["эозинофил", "еозинофіл", "eosinophil", "eos"], units: { "%": [0, 100] }, differential: true },
  { id: "baso_pct", aliases: ["базофил", "базофіл", "basophil", "bas"], units: { "%": [0, 100] }, differential: true },
  { id: "glucose", aliases: ["глюкоза", "glucose", "glu"], units: { "mmol/l": [0.5, 50], "mg/dl": [10, 900] } },
  { id: "hba1c", aliases: ["гликированный", "глікований", "hba1c", "a1c"], units: { "%": [2, 20], "mmol/mol": [10, 200] } },
  { id: "chol", aliases: ["холестерин общий", "холестерин загальний", "total cholesterol", "холестерин"], units: { "mmol/l": [1, 20], "mg/dl": [40, 800] } },
  { id: "hdl", aliases: ["лпвп", "лпвщ", "hdl"], units: { "mmol/l": [0.1, 5], "mg/dl": [5, 200] } },
  { id: "ldl", aliases: ["лпнп", "лпнщ", "ldl"], units: { "mmol/l": [0.1, 15], "mg/dl": [5, 600] } },
  { id: "tg", aliases: ["триглицерид", "тригліцерид", "triglycerid"], units: { "mmol/l": [0.1, 50], "mg/dl": [10, 4000] } },
  { id: "creat", aliases: ["креатинин", "креатинін", "creatinin"], units: { "umol/l": [10, 2000], "mg/dl": [0.1, 25] } },
  { id: "urea", aliases: ["мочевина", "сечовина", "urea"], units: { "mmol/l": [0.5, 60] } },
  { id: "alt", aliases: ["алт", "alt", "аланинаминотрансфераза", "аланінамінотрансфераза"], units: { "u/l": [1, 5000] } },
  { id: "ast", aliases: ["аст", "ast", "аспартатаминотрансфераза", "аспартатамінотрансфераза"], units: { "u/l": [1, 5000] } },
  { id: "bili_total", aliases: ["билирубин общий", "білірубін загальний", "total bilirubin", "билирубин", "білірубін"], units: { "umol/l": [1, 700], "mg/dl": [0.05, 40] } },
  { id: "ferritin", aliases: ["ферритин", "феритин", "ferritin"], units: { "ng/ml": [1, 10000], "ug/l": [1, 10000] } },
  { id: "iron", aliases: ["железо", "залізо", "iron", "fe"], units: { "umol/l": [1, 100] } },
  { id: "tsh", aliases: ["ттг", "ттг", "tsh", "тиреотроп"], units: { "miu/l": [0.001, 200], "uiu/ml": [0.001, 200] } },
  { id: "ft4", aliases: ["т4 свободный", "т4 вільний", "free t4", "ft4"], units: { "pmol/l": [1, 150] } },
  { id: "crp", aliases: ["срб", "с-реактивный", "с-реактивний", "crp"], units: { "mg/l": [0, 500] } },
  { id: "vitd", aliases: ["витамин d", "вітамін d", "25-oh", "25(oh)"], units: { "ng/ml": [1, 200], "nmol/l": [2, 500] } },
  { id: "b12", aliases: ["b12", "в12", "кобаламин", "кобаламін"], units: { "pg/ml": [50, 3000], "pmol/l": [30, 2200] } },
];

/** Bring a printed unit to one spelling: "г/л" -> "g/l", "x10*9/л" -> "10^9/l", "мкмоль/л" -> "umol/l". */
export function normalizeUnit(unit: string | null | undefined): string | null {
  if (!unit) return null;
  let u = unit.toLowerCase().replace(/\s+/g, "").replace(/µ|μ/g, "u");
  // Order matters: longer / more specific fragments first.
  const map: [RegExp, string][] = [
    [/мкме|мкод/g, "uiu"], [/мме|мод/g, "miu"], [/год|ч/g, "h"],
    [/мкмоль/g, "umol"], [/ммоль/g, "mmol"], [/нмоль/g, "nmol"], [/пмоль/g, "pmol"], [/моль/g, "mol"],
    [/мкг/g, "ug"], [/нг/g, "ng"], [/пг/g, "pg"], [/мг/g, "mg"], [/г/g, "g"],
    [/фл/g, "fl"], [/мл/g, "ml"], [/дл/g, "dl"], [/л/g, "l"], [/мм/g, "mm"],
    [/ед|од/g, "u"],
  ];
  for (const [re, to] of map) u = u.replace(re, to);
  u = u.replace(/^[x×*]/, "").replace(/10[*^]?(\d+)/, "10^$1");
  // OCR often loses the superscript: "10⁹/л" is read as "109/л".
  u = u.replace(/^10\^?(9|12)\//, "10^$1/").replace(/^10⁹/, "10^9").replace(/^10¹²/, "10^12");
  if (u === "iu/l") u = "u/l";
  return u;
}

/** Ukrainian and Russian spellings differ by a few letters: "гемоглобін" = "гемоглобин". */
function foldUkr(s: string): string {
  return s.toLowerCase().replace(/[іїы]/g, "и").replace(/є/g, "е").replace(/ґ/g, "г").replace(/ё/g, "е");
}

export function findAnalyte(name: string): AnalyteInfo | null {
  const n = foldUkr(name);
  let best: { a: AnalyteInfo; len: number } | null = null;
  for (const a of ANALYTES) {
    for (const rawAlias of a.aliases) {
      const alias = foldUkr(rawAlias);
      const hit = alias.length <= 3 ? new RegExp(`(^|[^\\p{L}])${escapeRe(alias)}([^\\p{L}]|$)`, "u").test(n) : n.includes(alias);
      if (hit && (!best || alias.length > best.len)) best = { a, len: alias.length };
    }
  }
  return best?.a ?? null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
