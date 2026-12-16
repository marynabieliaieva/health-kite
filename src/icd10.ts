/**
 * Official ICD-10 titles for the codes the documents print: Russian (МКБ-10, WHO Russian edition)
 * and Czech (MKN-10, ÚZIS). Only the title is added next to the printed code; the code itself is never guessed.
 * A code missing here falls back to its three-character category when that one is known.
 */
const ICD10: Record<string, { ru: string; cs: string }> = {
  "D12.5": { ru: "Доброкачественное новообразование сигмовидной кишки", cs: "Nezhoubný novotvar – esovitý tračník" },
  "D21.2": { ru: "Доброкачественное новообразование соединительной и других мягких тканей нижней конечности, включая тазобедренную область", cs: "Jiné nezhoubné novotvary pojivové a jiné měkké tkáně – dolní končetina včetně kyčle" },
  "D68.9": { ru: "Нарушение свёртываемости крови неуточнённое", cs: "Porucha koagulace NS" },
  "E07.9": { ru: "Болезнь щитовидной железы неуточнённая", cs: "Nemoc štítné žlázy NS" },
  "E11.9": { ru: "Сахарный диабет 2 типа (инсулиннезависимый) без осложнений", cs: "Diabetes mellitus 2. typu bez komplikací" },
  "E78.5": { ru: "Гиперлипидемия неуточнённая", cs: "Hyperlipidemie NS" },
  "E89.0": { ru: "Гипотиреоз, возникший после медицинских процедур", cs: "Hypotyreóza po léčebných výkonech" },
  "G62.8": { ru: "Другие уточнённые полиневропатии", cs: "Jiné určené polyneuropatie" },
  "H35.3": { ru: "Дегенерация макулы и заднего полюса", cs: "Degenerace makuly a zadního pólu" },
  "H60.9": { ru: "Наружный отит неуточнённый", cs: "Zánět zevního ucha NS" },
  "I48": { ru: "Фибрилляция и трепетание предсердий", cs: "Fibrilace a flutter síní" },
  "I48.0": { ru: "Пароксизмальная фибрилляция предсердий", cs: "Paroxysmální fibrilace síní" },
  "I48.1": { ru: "Персистирующая фибрилляция предсердий", cs: "Perzistující fibrilace síní" },
  "I48.2": { ru: "Хроническая (постоянная) фибрилляция предсердий", cs: "Chronická fibrilace síní" },
  "I48.9": { ru: "Фибрилляция и трепетание предсердий неуточнённые", cs: "Fibrilace síní a flutter síní NS" },
  "I50.9": { ru: "Сердечная недостаточность неуточнённая", cs: "Selhání srdce NS" },
  "I83.9": { ru: "Варикозное расширение вен нижних конечностей без язвы или воспаления", cs: "Varixy dolních končetin bez vředu nebo zánětu" },
  "J02.9": { ru: "Острый фарингит неуточнённый", cs: "Akutní faryngitida NS" },
  "J31.0": { ru: "Хронический ринит", cs: "Chronická rinitida" },
  "J31.1": { ru: "Хронический назофарингит", cs: "Chronická nazofaryngitida" },
  "J31.2": { ru: "Хронический фарингит", cs: "Chronická faryngitida" },
  "K30": { ru: "Функциональная диспепсия", cs: "Funkční dyspepsie" },
  "M25.5": { ru: "Боль в суставе", cs: "Bolest kloubu" },
  "M25.57": { ru: "Боль в суставе: область голеностопного сустава и стопы", cs: "Bolest kloubu: kotník a noha" },
  "N18.9": { ru: "Хроническая болезнь почки неуточнённая", cs: "Chronické onemocnění ledvin NS" },
  "N30.0": { ru: "Острый цистит", cs: "Akutní cystitida" },
  "N43.0": { ru: "Гидроцеле осумкованное", cs: "Opouzdřená hydrokéla" },
  "N97.8": { ru: "Женское бесплодие другого происхождения", cs: "Ženská neplodnost jiného původu" },
  "R42": { ru: "Головокружение и нарушение устойчивости", cs: "Závrať a vrávorání" },
  "Z01.7": { ru: "Лабораторное обследование", cs: "Laboratorní vyšetření" },
  "Z25.1": { ru: "Необходимость иммунизации против гриппа", cs: "Potřeba imunizace proti chřipce" },
  "Z96.1": { ru: "Наличие интраокулярной линзы (искусственный хрусталик)", cs: "Přítomnost nitroočních čočkových implantátů" },
};

/** "I509", "i50.9 " → "I50.9"; null when it does not look like an ICD-10 code. */
export function normalizeIcd(code: string | null | undefined): string | null {
  const m = /^([A-Z])\s*(\d{2})\.?(\d{0,2})$/.exec(String(code ?? "").toUpperCase().replace(/\s+/g, ""));
  return m ? `${m[1]}${m[2]}${m[3] ? `.${m[3]}` : ""}` : null;
}

/** Official title of the code (exact, else its parent: M25.57 → M25.5 → M25), or null. */
export function icdTitle(code: string | null | undefined, lang: "ru" | "cs" = "ru"): string | null {
  let c = normalizeIcd(code);
  while (c) {
    if (ICD10[c]) return ICD10[c][lang];
    c = c.includes(".") ? (c.length > 5 ? c.slice(0, -1) : c.split(".")[0]) : null;
  }
  return null;
}

/** Titles for the given codes, keyed by the normalized code: what a page needs to show next to each code. */
export function icdTitles(codes: Iterable<string | null | undefined>): Record<string, { ru: string; cs: string }> {
  const out: Record<string, { ru: string; cs: string }> = {};
  for (const code of codes) {
    const key = normalizeIcd(code);
    if (!key || out[key]) continue;
    const ru = icdTitle(key, "ru"), cs = icdTitle(key, "cs");
    if (ru && cs) out[key] = { ru, cs };
  }
  return out;
}

/**
 * Codes written inside a statement ("Vedlejší dg.: J311, J312, J029") that the catalog knows, normalized.
 * A code must stand on its own (not "ČR 2022"), and only known codes count, so a year or a number is never read as a code.
 */
export function icdCodesIn(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(/(?<![\p{L}\d])([A-Z])\s?(\d{2})(?:\.?(\d{1,2}))?(?![\p{L}\d])/gu)) {
    const code = normalizeIcd(`${m[1]}${m[2]}${m[3] ? `.${m[3]}` : ""}`);
    if (code && ICD10[code] && !out.includes(code)) out.push(code);
  }
  return out;
}

/** The field code first, then the codes the text names; each once. */
export function lineCodes(icd10: string | null | undefined, text: string | null | undefined): string[] {
  const own = normalizeIcd(icd10);
  return [...new Set([...(own ? [own] : []), ...icdCodesIn(text)])];
}
