// Agentic second look: every doubtful row is cut out of the page, enlarged and read again
// on its own. The result is extra evidence and a suggestion for the person reviewing —
// it never confirms or changes a value by itself.
import sharp from "sharp";
import type { RowReader } from "./extract.js";
import { parseLabNumber } from "./numbers.js";
import { groundRow } from "./verify.js";
import type { Bbox, Evidence, VerifiedRow } from "./types.js";

/** Full-width strip around the row with a couple of neighbouring rows for context, enlarged. */
export async function cropRow(page: Buffer, box: Bbox): Promise<Buffer> {
  const meta = await sharp(page).metadata();
  const W = meta.width ?? 0;
  const H = meta.height ?? 0;
  const h = Math.max(box.y1 - box.y0, 10);
  const top = Math.max(0, Math.floor(box.y0 - h * 2));
  const bottom = Math.min(H, Math.ceil(box.y1 + h * 2));
  return sharp(page)
    .extract({ left: 0, top, width: W, height: Math.max(1, bottom - top) })
    .resize({ width: Math.max(W, 2000) })
    .png()
    .toBuffer();
}

const canon = (v: string) => parseLabNumber(v)?.canonical ?? v.trim();

export async function rereadDoubtful(
  rows: VerifiedRow[],
  pages: Buffer[],
  evidence: Evidence,
  reader: RowReader,
): Promise<void> {
  const targets = rows.filter((r) => r.status !== "confirmed" && r.rowBox && pages[r.page - 1]);
  await Promise.all(
    targets.map(async (r) => {
      const crop = await cropRow(pages[r.page - 1], r.rowBox!);
      const res = await reader(crop, r.analyte);
      if (!res.found || !res.legible || !res.value_text.trim()) {
        r.checks.push({ id: "reread-failed", level: "warn", message: "Увеличенный фрагмент тоже не удалось уверенно прочитать" });
        return;
      }
      if (canon(res.value_text) === canon(r.value_text)) {
        r.checks.push({ id: "reread-same", level: "ok", message: "Перечитывание по увеличенному фрагменту дало то же значение" });
        return;
      }
      r.suggested_value = res.value_text;
      const g = groundRow(
        { analyte: r.analyte, value_text: res.value_text, unit: r.unit, ref_text: r.ref_text, flag_printed: r.flag_printed, legible: true, page: r.page },
        evidence,
      );
      const inOcr = g.checks.some((c) => c.id === "grounded");
      r.checks.push({
        id: "reread-differs",
        level: "error",
        message: `По увеличенному фрагменту значение «${res.value_text}», а не «${r.value_text}»${inOcr ? " — и именно это число OCR видит в этой строке" : ""}`,
      });
    }),
  );
}
