// Review page: every value next to the strip of the photo it came from.
// Nothing counts as final until a person ticks it.
import sharp from "sharp";
import type { Bbox, PipelineResult, VerifiedRow } from "./types.js";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function rowCrop(row: VerifiedRow, pages: Buffer[]): Promise<string | null> {
  const bbox = row.evidence[0]?.bbox ?? row.rowBox;
  const page = pages[row.page - 1];
  return bbox && page ? stripCrop(page, bbox, row.cropSpan) : null;
}

/** Whole-width strip of the page around `bbox`, with the box outlined, as a data URL. */
export async function stripCrop(page: Buffer, bbox: Bbox, span?: Bbox): Promise<string | null> {
  const tok = { bbox };
  const meta = await sharp(page).metadata();
  const W = meta.width ?? 0;
  const H = meta.height ?? 0;
  const h = tok.bbox.y1 - tok.bbox.y0;
  const pad = Math.min(h * 1.2, 40);
  const top = Math.max(0, Math.floor(Math.min(tok.bbox.y0, span?.y0 ?? Infinity) - pad));
  const bottom = Math.min(H, Math.ceil(Math.max(tok.bbox.y1, span?.y1 ?? -Infinity) + pad));
  if (bottom <= top || W === 0) return null;
  // Whole-width strip, so the name, value and norm are all visible; the value is boxed.
  const sh = bottom - top;
  const r = (n: number) => Math.round(n);
  const boxed = await sharp(await sharp(page).extract({ left: 0, top, width: W, height: sh }).toBuffer())
    .composite([
      {
        input: Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${sh}"><rect x="${r(tok.bbox.x0 - 4)}" y="${r(tok.bbox.y0 - top - 3)}" width="${r(tok.bbox.x1 - tok.bbox.x0 + 8)}" height="${r(h + 6)}" fill="none" stroke="#e8590c" stroke-width="3"/></svg>`,
        ),
      },
    ])
    .png()
    .toBuffer();
  const strip = await sharp(boxed).resize({ width: Math.min(900, W) }).png().toBuffer();
  return `data:image/png;base64,${strip.toString("base64")}`;
}

export async function renderReport(result: PipelineResult): Promise<string> {
  const crops = await Promise.all(result.rows.map((r) => rowCrop(r, result.pageImages)));
  const counts = {
    confirmed: result.rows.filter((r) => r.status === "confirmed").length,
    review: result.rows.filter((r) => r.status !== "confirmed").length,
  };
  const rowsHtml = result.rows
    .map((r, i) => {
      const issues = r.checks
        .filter((c) => c.level !== "ok")
        .map((c) => `<li class="${c.level}">${esc(c.message)}</li>`)
        .join("");
      const oks = r.checks
        .filter((c) => c.level === "ok")
        .map((c) => esc(c.message))
        .join(" · ");
      return `<tr class="${r.status}">
  <td><input type="checkbox" data-i="${i}" ${r.status === "confirmed" ? "checked" : ""}></td>
  <td>${esc(r.analyte)}</td>
  <td class="val"><input class="edit" data-i="${i}" value="${esc(r.value_text)}">${
    r.suggested_value
      ? `<div class="sugg">по увеличенному фрагменту: <b>${esc(r.suggested_value)}</b>
         <button type="button" onclick="document.querySelector('input.edit[data-i=&quot;${i}&quot;]').value=${esc(JSON.stringify(r.suggested_value))}">взять</button></div>`
      : ""
  }</td>
  <td>${esc(r.unit)}</td>
  <td>${esc(r.ref_text)}</td>
  <td>${r.flag_printed === "high" ? "↑" : r.flag_printed === "low" ? "↓" : ""}</td>
  <td>${issues ? `<ul>${issues}</ul>` : ""}<div class="oks">${oks}</div>
      ${crops[i] ? `${r.rowBoxEstimated ? `<div class="oks">⚠ место строки определено примерно (OCR её не прочитал) — сверьте с фото</div>` : ""}<img src="${crops[i]}" alt="фрагмент фото">` : ""}</td>
</tr>`;
    })
    .join("\n");

  const docChecks = result.documentChecks.map((c) => `<li class="${c.level}">${esc(c.message)}</li>`).join("");
  const data = result.rows.map(({ evidence, checks, rowBox, rowBoxEstimated, cropSpan, ...rest }) => rest);

  return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>health-kite — проверка анализа</title>
<style>
 body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#222}
 h1{font-size:20px;margin:0 0 4px} .meta{color:#666;margin-bottom:16px}
 table{border-collapse:collapse;width:100%} td,th{border-bottom:1px solid #ddd;padding:6px 8px;vertical-align:top;text-align:left}
 tr.confirmed{background:#f1faf3} tr.needs_review{background:#fff6e6} tr.rejected{background:#fdecec}
 .val input{width:7em;font:inherit;font-weight:600} .sugg{font-size:12px;color:#5f3dc4;margin-top:4px} .sugg button{padding:1px 6px;font-size:12px}
 li.error{color:#c92a2a} li.warn{color:#a35a00} ul{margin:0;padding-left:18px} .oks{color:#2b8a3e;font-size:12px}
 img{display:block;max-width:900px;margin-top:6px;border:1px solid #ccc}
 .bar{position:sticky;top:0;background:#fff;padding:8px 0;border-bottom:1px solid #ddd;margin-bottom:8px}
 button{font:inherit;padding:6px 12px}
</style></head><body>
<h1>Проверка распознанного анализа</h1>
<div class="meta">${esc(result.file)} · источник: ${result.source === "pdf-text" ? "текст PDF (без распознавания)" : "фото + OCR"}
 · пациент: ${esc(result.patient_name ?? "—")}${result.birth_date ? ` (${esc(result.birth_date)})` : ""}
 · лаборатория: ${esc(result.lab_name ?? "—")} · дата: ${esc(result.sample_date ?? "—")}<br>
 Подтверждено автоматически: <b>${counts.confirmed}</b> · требуют проверки: <b>${counts.review}</b></div>
${docChecks ? `<ul>${docChecks}</ul>` : ""}
${result.notes.length ? `<p><b>Заметки модели:</b> ${result.notes.map(esc).join("; ")}</p>` : ""}
<div class="bar">Сверьте жёлтые строки с фрагментом фото, исправьте число при необходимости и отметьте галочкой.
 <button id="save">Сохранить подтверждённые (JSON)</button></div>
<table><thead><tr><th>✓</th><th>Показатель</th><th>Значение</th><th>Ед.</th><th>Норма</th><th>Отм.</th><th>Проверки и фрагмент</th></tr></thead>
<tbody>${rowsHtml}</tbody></table>
<script>
const rows = ${JSON.stringify(data).replace(/</g, "\\u003c")};
const meta = ${JSON.stringify({ file: result.file, patient_name: result.patient_name, birth_date: result.birth_date, lab_name: result.lab_name, sample_date: result.sample_date }).replace(/</g, "\\u003c")};
document.getElementById("save").onclick = () => {
  const out = [];
  document.querySelectorAll("input[type=checkbox]").forEach(cb => {
    if (!cb.checked) return;
    const i = +cb.dataset.i;
    const edited = document.querySelector('input.edit[data-i="' + i + '"]').value.trim();
    const changed = edited !== rows[i].value_text;
    const num = Number(edited.replace(/^[<>]=?/, "").replace(",", "."));
    out.push({ ...rows[i], value_text: edited, value: changed ? (Number.isFinite(num) ? num : null) : rows[i].value,
      edited_by_user: changed, confirmed_by_user: true });
  });
  const payload = { ...meta, confirmed_at: new Date().toISOString(), rows: out };
  // Inside the health-kite app the page saves straight into the database; opened as a plain file it downloads JSON.
  if (window.HEALTH_KITE_SAVE) { window.HEALTH_KITE_SAVE(payload); return; }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "confirmed.json"; a.click();
};
</script></body></html>`;
}
