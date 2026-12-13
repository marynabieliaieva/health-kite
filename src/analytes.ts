// Catalog of common analytes: names on Russian/Ukrainian/English/Czech forms, typical units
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
  // Blood count — aliases in Russian, Ukrainian, English and Czech (diacritics are ignored when matching)
  { id: "hgb", aliases: ["гемоглобин", "hemoglobin", "haemoglobin", "hgb", "hb"], units: { "g/l": [30, 250], "g/dl": [3, 25] } },
  { id: "rbc", aliases: ["эритроцит", "еритроцит", "erythrocyte", "erytrocyt", "rbc", "ery"], units: { "10^12/l": [1, 9] } },
  { id: "wbc", aliases: ["лейкоцит", "leukocyte", "leukocyt", "wbc", "leu", "white blood"], units: { "10^9/l": [0.3, 150] } },
  { id: "plt", aliases: ["тромбоцит", "platelet", "trombocyt", "plt", "trombo"], units: { "10^9/l": [5, 2000] } },
  { id: "hct", aliases: ["гематокрит", "hematocrit", "hematokrit", "hct", "htk", "htc"], units: { "%": [10, 75], "l/l": [0.1, 0.75], "1": [0.1, 0.75], "1/1": [0.1, 0.75] } },
  { id: "mcv", aliases: ["mcv", "средний объем эритроцит", "середній об", "stredni objem", "str.obj.erytr", "obj.ery"], units: { fl: [50, 140] } },
  { id: "mch", aliases: ["mch", "среднее содержание гемоглобина", "середній вміст гемоглобіну", "barvivo erytr", "bar.k.ery"], units: { pg: [10, 50] } },
  { id: "mchc", aliases: ["mchc", "средняя концентрация гемоглобина", "середня концентрація гемоглобіну", "str.barev.konc", "st.bar.k"], units: { "g/l": [200, 450], "g/dl": [20, 45], "kg/l": [0.2, 0.45] } },
  { id: "rdw", aliases: ["rdw", "krivka rdw", "ery.krivka"], units: { "%": [5, 40], "1": [0.05, 0.4] } },
  { id: "esr", aliases: ["соэ", "шое", "esr", "скорость оседания", "швидкість осідання", "sedimentace", "fw "], units: { "mm/h": [0, 150] } },
  { id: "neut_pct", aliases: ["нейтрофил", "нейтрофіл", "neutrophil", "neutrofil", "neutr", "neu"], units: { "%": [0, 100], "1": [0, 1], "10^9/l": [0, 100] }, differential: true },
  { id: "lymph_pct", aliases: ["лимфоцит", "лімфоцит", "lymphocyte", "lymfocyt", "lymf", "lym"], units: { "%": [0, 100], "1": [0, 1], "10^9/l": [0, 100] }, differential: true },
  // Lymphocyte subsets (immunology panels) are not part of the leukocyte differential.
  { id: "lymph_subset", aliases: ["t lymfocyty", "b lymfocyty", "nk lymfocyty", "nkt lymfocyty", "th lymfocyty", "tc lymfocyty", "nk bunky", "nkt bunky", "cd3+", "cd19+", "cd16+", "cd56+"], units: { "%": [0, 100] } },
  { id: "mono_pct", aliases: ["моноцит", "monocyte", "monocyt", "mon", "mono-abs", "mono-%"], units: { "%": [0, 100], "1": [0, 1], "10^9/l": [0, 100] }, differential: true },
  { id: "eos_pct", aliases: ["эозинофил", "еозинофіл", "eosinophil", "eozinofil", "eosinofil", "eosin", "eos"], units: { "%": [0, 100], "1": [0, 1], "10^9/l": [0, 100] }, differential: true },
  { id: "baso_pct", aliases: ["базофил", "базофіл", "basophil", "bazofil", "basofil", "bas", "bazo-abs", "baso-abs", "bazo-%", "baso-%"], units: { "%": [0, 100], "1": [0, 1], "10^9/l": [0, 100] }, differential: true },
  // Metabolism
  { id: "glucose", aliases: ["глюкоза", "glucose", "glukoza", "gluk", "glu", "p-pglu", "s-glu"], units: { "mmol/l": [0.5, 50], "mg/dl": [10, 900] } },
  { id: "hba1c", aliases: ["гликированный", "глікований", "hba1c", "a1c", "glykovany", "glyk.hemoglobin", "glyk. hemoglobin"], units: { "%": [2, 20], "mmol/mol": [10, 200] } },
  { id: "chol", aliases: ["холестерин общий", "холестерин загальний", "total cholesterol", "~холестерин", "cholesterol celkovy", "~cholesterol"], units: { "mmol/l": [1, 20], "mg/dl": [40, 800] } },
  { id: "chol_hdl", aliases: ["chol/hdl", "cholesterol/hdl", "chol / hdl", "коэффициент атерогенности", "коефіцієнт атерогенності"], units: { "1": [0, 30] } },
  { id: "aip", aliases: ["aterogenni index plasmy", "aterogenni index plazmy", "atherogenic index of plasma", "индекс атерогенности плазмы"], units: { "1": [-3, 3] } },
  { id: "non_hdl", aliases: ["non hdl", "non-hdl", "nonhdl", "не-лпвп", "не лпвп"], units: { "mmol/l": [0.1, 20], "mg/dl": [5, 800] } },
  { id: "ldl_hdl", aliases: ["ldl/hdl", "ldl / hdl"], units: { "1": [0, 20] } },
  { id: "hdl", aliases: ["лпвп", "лпвщ", "hdl"], units: { "mmol/l": [0.1, 5], "mg/dl": [5, 200] } },
  { id: "ldl", aliases: ["лпнп", "лпнщ", "ldl"], units: { "mmol/l": [0.1, 15], "mg/dl": [5, 600] } },
  { id: "tg", aliases: ["триглицерид", "тригліцерид", "triglycerid", "triacylglycerol", "tag"], units: { "mmol/l": [0.1, 50], "mg/dl": [10, 4000] } },
  { id: "creat", aliases: ["креатинин", "креатинін", "creatinin", "kreatinin", "krea"], units: { "umol/l": [10, 2000], "mg/dl": [0.1, 25] } },
  // Not creatinine although the name has "krea": creatinine clearance, creatinine in 24-h urine, pancreatic amylase.
  { id: "creat_clear", aliases: ["clearance krea", "clearance kreat", "clearance kr.", "klirens kreat", "клиренс креатинин", "кліренс креатинін"], units: { "ml/s/1,73m2": [0.01, 10], "ml/s": [0.01, 10], "ml/min": [1, 500] } },
  { id: "creat_u24", aliases: ["kreatinin-odpad", "kreatinin odpad", "odpad kreatinin", "суточная экскреция креатинин"], units: { "mmol/d": [0.5, 60] } },
  { id: "amylase_p", aliases: ["pankreaticka amylaza", "pankreat. amylaza", "pankreat.amylaza", "s-pams", "s_pams", "панкреатическая амилаза", "панкреатична амілаза"], units: { "ukat/l": [0.01, 200], "u/l": [1, 10000] } },
  { id: "egfr", aliases: ["odhad gf", "ckd-epi", "ckd - epi", "mdrd (", "gf ckd", "gf-mdrd", "mdrd", "gl.filtr", "glomerul", "скф", "egfr"], units: { "ml/s/1,73m2": [0.05, 5], "ml/s": [0.05, 5], "ml/min/1,73m2": [3, 300], "ml/min": [3, 300] } },
  // Urine albumin and protein per creatinine: "Index albumin/kreatinin (ACR)" is not creatinine.
  { id: "acr", aliases: ["albumin/kreatinin", "albumin / kreatinin", "(acr)", "alb/krea", "альбумин/креатинин", "альбумін/креатинін"], units: { "mg/mmol": [0, 500], "mg/g": [0, 5000], "g/mol": [0, 5000] } },
  { id: "pcr", aliases: ["m-tp / kreatinin", "m-tp/kreatinin", "(pcr)", "bilk/u_krea", "белок/креатинин", "білок/креатинін"], units: { "1": [0, 5000], "g/mol": [0, 5000], "mg/mmol": [0, 5000] } },
  { id: "u_alb", aliases: ["albumin (mau)", "albuminurie", "mikroalbumin", "микроальбумин", "мікроальбумін"], units: { "mg/l": [0, 5000] } },
  { id: "urea", aliases: ["мочевина", "сечовина", "urea", "mocovina"], units: { "mmol/l": [0.5, 60] } },
  { id: "uric", aliases: ["мочевая кислота", "сечова кислота", "uric acid", "kyselina mocova", "kys.mocova", "kys. mocova"], units: { "umol/l": [50, 1500] } },
  // Electrolytes. Lab codes ("S-NA", "S_K") count only as whole tokens: "s_k" is not "S_Kreatinin".
  { id: "na", aliases: ["натрий", "натрій", "sodium", "sodik", "natrium", "s-na", "s_na"], units: { "mmol/l": [90, 200] } },
  { id: "k", aliases: ["калий", "калій", "potassium", "draslik", "kalium", "s-k", "s_k"], units: { "mmol/l": [1, 10] } },
  { id: "cl", aliases: ["хлор", "chlorid", "chloride", "s-cl", "s_cl"], units: { "mmol/l": [60, 150] } },
  { id: "ca", aliases: ["кальций общ", "кальцій загальн", "vapnik", "calcium", "kalcium", "s-ca", "s_ca"], units: { "mmol/l": [0.5, 5] } },
  { id: "ca_ion", aliases: ["vapnik ioniz", "ionizovany vapnik", "ca ioniz", "ca2+", "кальций ионизир", "ионизированный кальций", "кальцій іонізов"], units: { "mmol/l": [0.3, 3] } },
  { id: "phos", aliases: ["фосфор", "fosfor", "phosphate", "phosphorus", "s-p", "s_p"], units: { "mmol/l": [0.1, 5] } },
  { id: "mg", aliases: ["магний", "магній", "horcik", "magnesium", "s-mg", "s_mg"], units: { "mmol/l": [0.1, 5] } },
  // Tumour markers named "CA …": not calcium ("S-CA 19-9").
  { id: "ca199", aliases: ["ca 19-9", "ca19-9", "ca 19.9"], units: { "ku/l": [0, 100000], "u/ml": [0, 100000] } },
  { id: "ca125", aliases: ["ca 125", "ca125", "ca-125"], units: { "ku/l": [0, 100000], "u/ml": [0, 100000] } },
  { id: "ca153", aliases: ["ca 15-3", "ca15-3", "ca 15.3"], units: { "ku/l": [0, 100000], "u/ml": [0, 100000] } },
  // Liver — Czech labs report enzymes in µkat/l (1 µkat/l ≈ 60 U/l)
  { id: "alt", aliases: ["алт", "alt", "аланинаминотрансфераза", "аланінамінотрансфераза", "alanin"], units: { "u/l": [1, 5000], "ukat/l": [0.02, 80] } },
  { id: "ast", aliases: ["аст", "ast", "аспартатаминотрансфераза", "аспартатамінотрансфераза", "aspartat"], units: { "u/l": [1, 5000], "ukat/l": [0.02, 80] } },
  { id: "ggt", aliases: ["ггт", "ggt", "gmt", "гамма-глутамил", "gama-glutamyl"], units: { "u/l": [1, 5000], "ukat/l": [0.02, 80] } },
  { id: "alp", aliases: ["щелочная фосфатаза", "лужна фосфатаза", "alp", "alkalicka fosfataza", "alkal.fosfataza", "alkal. fosfataza", "alkaline phosphatase"], units: { "u/l": [5, 5000], "ukat/l": [0.1, 80] } },
  { id: "ck", aliases: ["kreatinkinas", "kreatinkinaz", "креатинкиназ", "креатинкіназ", "creatine kinase", "ck"], units: { "u/l": [1, 100000], "ukat/l": [0.02, 2000] } },
  { id: "ld", aliases: ["laktatdehydrogen", "lactate dehydrogenase", "лдг", "ldh", "ld"], units: { "u/l": [10, 20000], "ukat/l": [0.2, 300] } },
  { id: "bili_total", aliases: ["билирубин общий", "білірубін загальний", "total bilirubin", "~билирубин", "~білірубін", "bilirubin celkovy", "~bilirubin", "s-bil", "s_bil"], units: { "umol/l": [1, 700], "mg/dl": [0.05, 40] } },
  { id: "bili_direct", aliases: ["прямой билирубин", "прямий білірубін", "direct bilirubin", "conjugated bilirubin", "bil.konjug", "bilirubin konjug", "bilirubin prim", "s-dbil", "s_dbil"], units: { "umol/l": [0, 500], "mg/dl": [0, 30] } },
  { id: "protein_total", aliases: ["общий белок", "загальний білок", "total protein", "celkova bilkovina", "celk. bilkovina", "celk.bilkovina", "s-cb", "s_cb"], units: { "g/l": [20, 150] } },
  // Serum albumin; "Albumin (MAU)" in urine and "albumin/kreatinin" (ACR) win by their longer aliases.
  { id: "albumin", aliases: ["~albumin", "~альбумин", "~альбумін", "s-alb", "s_alb"], units: { "g/l": [5, 70] } },
  { id: "ag_ratio", aliases: ["albumino-globulin", "albumin/globulin", "a/g koef", "альбумин-глобулинов", "альбумін-глобулінов"], units: { "1": [0.1, 5] } },
  // Iron, vitamins, inflammation
  { id: "transferrin", aliases: ["трансферрин", "трансферин", "transferin", "transferrin"], units: { "g/l": [0.5, 8] } },
  { id: "tsat", aliases: ["насыщение трансферрина", "насичення трансферину", "saturace transferinu", "saturace transf", "saturace fe", "transferrin saturation", "tsat"], units: { "%": [1, 100], "1": [0.01, 1] } },
  { id: "tibc", aliases: ["ожсс", "celkova vazebna kapacita", "celkova vaz.kap", "total iron binding", "tibc"], units: { "umol/l": [20, 150] } },
  { id: "uibc", aliases: ["лжсс", "volna vazebna kapacita", "uibc"], units: { "umol/l": [5, 120] } },
  { id: "stfr_index", aliases: ["stfr/log"], units: { "1": [0.1, 10] } },
  { id: "stfr", aliases: ["stfr", "растворимый рецептор трансферрина"], units: { "mg/l": [0.3, 20] } },
  { id: "ferritin", aliases: ["ферритин", "феритин", "ferritin", "s-fer", "s_fer"], units: { "ng/ml": [1, 10000], "ug/l": [1, 10000] } },
  { id: "iron", aliases: ["железо", "залізо", "iron", "zelezo", "fe"], units: { "umol/l": [1, 100] } },
  { id: "vitd", aliases: ["витамин d", "вітамін d", "vitamin d", "25-oh", "25(oh)", "kalcidiol", "vitamin d celk", "s-vitd", "s_vitd"], units: { "ng/ml": [1, 200], "nmol/l": [2, 500] } },
  { id: "b12", aliases: ["b12", "в12", "кобаламин", "кобаламін", "kobalamin"], units: { "pg/ml": [50, 3000], "pmol/l": [30, 2200] } },
  { id: "folate", aliases: ["фолиевая", "фолієва", "folat", "kyselina listova", "kys. listova", "kys.listova"], units: { "nmol/l": [1, 100], "ng/ml": [0.5, 50] } },
  { id: "rf", aliases: ["ревматоидный фактор", "ревматоїдний фактор", "rheumatoid factor", "revmat", "revm. faktor", "revm faktor"], units: { "ku/l": [0, 3000], "iu/ml": [0, 3000], "u/ml": [0, 3000] } },
  { id: "pdw", aliases: ["pdw"], units: { fl: [5, 30], "%": [5, 30], "1": [5, 30] } },
  { id: "mpv", aliases: ["mpv"], units: { fl: [5, 20] } },
  { id: "crp", aliases: ["срб", "с-реактивный", "с-реактивний", "c-reaktivni", "crp"], units: { "mg/l": [0, 500] } },
  { id: "ntprobnp", aliases: ["nt-probnp", "ntprobnp", "nt-pro bnp", "nt-pro-bnp"], units: { "ng/l": [1, 100000], "pg/ml": [1, 100000] } },
  { id: "ddimer", aliases: ["d-dimer", "d-димер", "д-димер", "d dimer"], units: { "mgfeu/l": [0, 100], "ugfeu/l": [0, 100000], "mg/l": [0, 100], "ug/l": [0, 100000] } },
  // Thyroid
  { id: "tsh", aliases: ["ттг", "tsh", "тиреотроп", "tyreotropin"], units: { "miu/l": [0.001, 200], "uiu/ml": [0.001, 200], "mu/l": [0.001, 200] } },
  { id: "ft4", aliases: ["т4 свободный", "т4 вільний", "free t4", "ft4", "volny t4", "t4-volny", "t4 volny", "thyrox. volny", "tyroxin volny"], units: { "pmol/l": [1, 150] } },
  { id: "ft3", aliases: ["т3 свободный", "т3 вільний", "free t3", "ft3", "volny t3"], units: { "pmol/l": [0.5, 50] } },
  { id: "atpo", aliases: ["анти-тпо", "ат-тпо", "anti-tpo", "atpo", "a-tpo"], units: { "u/ml": [0, 10000], "ku/l": [0, 10000] } },
  // Reproductive hormones (fertility work-ups)
  { id: "fsh", aliases: ["фсг", "fsh", "folitropin"], units: { "u/l": [0.01, 300], "miu/ml": [0.01, 300] } },
  { id: "lh", aliases: ["лг", "lh", "lutropin"], units: { "u/l": [0.01, 300], "miu/ml": [0.01, 300] } },
  { id: "e2", aliases: ["эстрадиол", "естрадіол", "estradiol", "oestradiol", "e2"], units: { "pmol/l": [10, 50000], "pg/ml": [3, 15000] } },
  { id: "prog", aliases: ["прогестерон", "progesteron"], units: { "nmol/l": [0.05, 1500], "ng/ml": [0.02, 500] } },
  { id: "amh", aliases: ["амг", "антимюллер", "amh", "anti-mullerian", "antimullerian"], units: { "pmol/l": [0.01, 200], "ng/ml": [0.01, 30] } },
  { id: "prl", aliases: ["пролактин", "prolaktin", "prolactin", "prl"], units: { "miu/l": [10, 20000], "ng/ml": [0.5, 1000], "ug/l": [0.5, 1000] } },
  { id: "testo", aliases: ["тестостерон", "testosteron"], units: { "nmol/l": [0.05, 60], "ng/ml": [0.01, 20] } },
  { id: "dheas", aliases: ["дгэа", "дгеа", "dhea-s", "dheas", "dhea"], units: { "umol/l": [0.1, 30] } },
  { id: "shbg", aliases: ["гспг", "shbg"], units: { "nmol/l": [1, 500] } },
  { id: "hcg", aliases: ["хгч", "hcg", "beta-hcg", "b-hcg"], units: { "u/l": [0, 500000], "miu/ml": [0, 500000] } },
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
  // "l/l" and "1/1" are a plain fraction, the same as "1" (haematocrit 0,36).
  if (u === "l/l" || u === "1/1") u = "1";
  // Czech result sheets cut the HbA1c unit at the column edge: "49 mmol/m" is mmol/mol.
  if (u === "mmol/m") u = "mmol/mol";
  // eGFR unit cut the same way: "ml/s/1,73" is "ml/s/1,73 m2".
  if (u === "ml/s/1,73" || u === "ml/s/1.73" || u === "ml/s/1.73m2") u = "ml/s/1,73m2";
  return u;
}

/**
 * Spellings differ by a few letters across languages and OCR: "гемоглобін" = "гемоглобин",
 * "Glukóza" = "glukoza". Diacritics are dropped, Ukrainian letters folded to Russian ones.
 */
function foldUkr(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[іїы]/g, "и").replace(/є/g, "е").replace(/ґ/g, "г").replace(/ё/g, "е");
}

/**
 * Longest matching alias wins. Aliases marked "~" are generic words ("cholesterol", "bilirubin")
 * that only count when nothing more specific matched: "HDL cholesterol" is HDL, not total cholesterol.
 */
export function findAnalyte(name: string, unit?: string | null): AnalyteInfo | null {
  // Urine tests ("U_Erytrocyty", "U-ERY") are not the blood analytes with the same name.
  if (/^\s*u[_-]/i.test(name)) return null;
  // Urine sediment counts: "Erytrocyty 10,0 elem./1µl", "12 počet/µl", "… /HPF", "… v zorném poli".
  if (unit && /elem|hpf|zorn|po[čc]et/i.test(unit)) return null;
  return matchAnalyte(name, false) ?? matchAnalyte(name, true);
}

function matchAnalyte(name: string, generic: boolean): AnalyteInfo | null {
  const n = foldUkr(name);
  let best: { a: AnalyteInfo; len: number } | null = null;
  for (const a of ANALYTES) {
    for (const rawAlias of a.aliases) {
      if (rawAlias.startsWith("~") !== generic) continue;
      const alias = foldUkr(rawAlias.replace(/^~/, ""));
      const token = alias.length <= 3 || /^[a-z]{1,2}[-_][a-z]/.test(alias);
      const hit = token ? new RegExp(`(^|[^\\p{L}])${escapeRe(alias)}([^\\p{L}]|$)`, "u").test(n) : n.includes(alias);
      if (hit && (!best || alias.length > best.len)) best = { a, len: alias.length };
    }
  }
  return best?.a ?? null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
