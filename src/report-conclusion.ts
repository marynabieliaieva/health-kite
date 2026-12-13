// Review page for doctor's conclusions and imaging reports: every statement as a quote,
// with its place in the original and the result of the checks.
import { esc, stripCrop } from "./report.js";
import { icdTitle, lineCodes } from "./icd10.js";
import type { ConclusionResult, ConclusionSection } from "./types.js";

const SECTION_TITLES: Record<ConclusionSection, string> = {
  complaint: "Жалобы",
  anamnesis: "Анамнез",
  finding: "Данные осмотра / исследования",
  diagnosis: "Диагнозы",
  medication: "Назначенные препараты",
  recommendation: "Рекомендации",
  conclusion: "Заключение",
};

export async function renderConclusionReport(result: ConclusionResult): Promise<string> {
  const crops = await Promise.all(
    result.items.map((it) => (it.box && result.pageImages[it.page - 1] ? stripCrop(result.pageImages[it.page - 1], it.box) : null)),
  );
  const order = Object.keys(SECTION_TITLES) as ConclusionSection[];
  const sections = order
    .map((sec) => {
      const idx = result.items.map((it, i) => (it.section === sec ? i : -1)).filter((i) => i >= 0);
      if (idx.length === 0) return "";
      const rows = idx
        .map((i) => {
          const it = result.items[i];
          const issues = it.checks.filter((c) => c.level !== "ok").map((c) => `<li class="${c.level}">${esc(c.message)}</li>`).join("");
          const oks = it.checks.filter((c) => c.level === "ok").map((c) => esc(c.message)).join(" · ");
          const extra = [
            lineCodes(it.icd10, it.quote).length ? `МКБ-10: ${lineCodes(it.icd10, it.quote).map((c) => `<b>${esc(c)}</b> — ${esc(icdTitle(c))}`).join("; ")}` : it.icd10 ? `МКБ-10: <b>${esc(it.icd10)}</b>` : "",
            it.drug ? `препарат: <b>${esc(it.drug)}</b>` : "",
            it.dose ? `доза: <b>${esc(it.dose)}</b>` : "",
          ]
            .filter(Boolean)
            .join(" · ");
          return `<div class="item ${it.status}">
  <label><input type="checkbox" data-i="${i}" ${it.status === "confirmed" ? "checked" : ""}>
  <span class="q">«<span class="edit" contenteditable="true" data-i="${i}">${esc(it.quote)}</span>»</span></label>
  ${extra ? `<div class="extra">${extra}</div>` : ""}
  ${issues ? `<ul>${issues}</ul>` : ""}<div class="oks">${oks}</div>
  ${crops[i] ? `<img src="${crops[i]}" alt="фрагмент оригинала">` : ""}
</div>`;
        })
        .join("\n");
      return `<h2>${SECTION_TITLES[sec]}</h2>${rows}`;
    })
    .join("\n");

  const counts = {
    confirmed: result.items.filter((i) => i.status === "confirmed").length,
    review: result.items.filter((i) => i.status !== "confirmed").length,
  };
  const kind = result.classification.doc_type === "imaging_report" ? "Протокол исследования" : "Заключение врача";
  const docChecks = result.documentChecks.map((c) => `<li class="${c.level}">${esc(c.message)}</li>`).join("");
  const data = result.items.map(({ checks, box, ...rest }) => rest);
  const meta = {
    file: result.file,
    doc_type: result.classification.doc_type,
    patient_name: result.patient_name,
    birth_date: result.birth_date,
    document_date: result.document_date,
    institution: result.institution,
    doctor_specialty: result.doctor_specialty,
    doctor_name: result.doctor_name,
    study_type: result.study_type,
  };
  const safe = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>health-kite — ${kind}</title>
<style>
 body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#222;max-width:1000px}
 h1{font-size:20px;margin:0 0 4px} h2{font-size:16px;margin:20px 0 6px;border-bottom:1px solid #ddd}
 .meta{color:#555;margin-bottom:12px}
 .item{padding:8px 10px;margin:6px 0;border-radius:6px} .item.confirmed{background:#f1faf3} .item.needs_review{background:#fff6e6}
 .q{font-size:15px} .edit{outline:1px dashed transparent} .edit:focus{outline-color:#999}
 .extra{font-size:13px;color:#333;margin-top:2px}
 li.error{color:#c92a2a} li.warn{color:#a35a00} ul{margin:2px 0;padding-left:18px} .oks{color:#2b8a3e;font-size:12px}
 img{display:block;max-width:900px;margin-top:6px;border:1px solid #ccc}
 .bar{position:sticky;top:0;background:#fff;padding:8px 0;border-bottom:1px solid #ddd} button{font:inherit;padding:6px 12px}
</style></head><body>
<h1>${kind}${result.study_type ? `: ${esc(result.study_type)}` : ""}</h1>
<div class="meta">${esc(result.file)} · источник: ${result.source === "pdf-text" ? "текст PDF" : "фото + OCR"}<br>
 пациент: ${esc(result.patient_name ?? "—")}${result.birth_date ? ` (${esc(result.birth_date)})` : ""}
 · дата: ${esc(result.document_date ?? "—")} · ${esc(result.doctor_specialty ?? "")} ${esc(result.doctor_name ?? "")}
 · ${esc(result.institution ?? "")}<br>
 Подтверждено автоматически: <b>${counts.confirmed}</b> · требуют проверки: <b>${counts.review}</b></div>
${docChecks ? `<ul>${docChecks}</ul>` : ""}
${result.notes.length ? `<p><b>Не удалось прочитать:</b> ${result.notes.map(esc).join("; ")}</p>` : ""}
<div class="bar">Каждый пункт — дословная цитата из документа. Сверьте жёлтые с фрагментом, поправьте текст при необходимости и отметьте галочкой.
 <button id="save">Сохранить подтверждённые (JSON)</button></div>
${sections}
<script>
const items = ${safe(data)};
const meta = ${safe(meta)};
document.getElementById("save").onclick = () => {
  const out = [];
  document.querySelectorAll("input[type=checkbox]").forEach(cb => {
    if (!cb.checked) return;
    const i = +cb.dataset.i;
    const edited = document.querySelector('.edit[data-i="' + i + '"]').innerText.trim();
    out.push({ ...items[i], quote: edited, edited_by_user: edited !== items[i].quote, confirmed_by_user: true });
  });
  const payload = { ...meta, confirmed_at: new Date().toISOString(), items: out };
  // Inside the health-kite app the page saves straight into the database; opened as a plain file it downloads JSON.
  if (window.HEALTH_KITE_SAVE) { window.HEALTH_KITE_SAVE(payload); return; }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "confirmed.json"; a.click();
};
</script></body></html>`;
}
