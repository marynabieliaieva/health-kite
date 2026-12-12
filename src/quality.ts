// Photo quality gate: reject photos on which digits cannot be read reliably,
// and prepare a clean image for OCR.
import sharp from "sharp";
import type { QualityReport } from "./types.js";

export const QUALITY_LIMITS = {
  minShortSide: 1000, // px; a phone photo of A4 is usually 3000+
  minSharpness: 12, // stdev of Laplacian on a 1200px-wide greyscale copy
  minBrightness: 70,
  maxBrightness: 250,
  maxGlareRatio: 0.02, // share of fully blown-out pixels
};

export async function checkQuality(input: Buffer): Promise<QualityReport> {
  const base = sharp(input).rotate(); // apply EXIF orientation
  const meta = await base.metadata();
  const width = meta.autoOrient?.width ?? meta.width ?? 0;
  const height = meta.autoOrient?.height ?? meta.height ?? 0;

  const grey = sharp(await base.clone().greyscale().resize({ width: 1200, withoutEnlargement: false }).toBuffer());
  const lap = await grey
    .clone()
    .convolve({ width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0], offset: 128 })
    .stats();
  const sharpness = lap.channels[0].stdev;

  const greyStats = await grey.clone().stats();
  const brightness = greyStats.channels[0].mean;

  const { data, info } = await grey.clone().raw().toBuffer({ resolveWithObject: true });
  const glareRatio = glareShare(data, info.width, info.height);

  const L = QUALITY_LIMITS;
  const problems: string[] = [];
  if (Math.min(width, height) < L.minShortSide)
    problems.push(`Слишком маленькое разрешение (${width}×${height}). Нужно минимум ${L.minShortSide} px по короткой стороне.`);
  if (sharpness < L.minSharpness) problems.push("Фото размыто. Переснимите, держа телефон неподвижно, с фокусом на тексте.");
  if (brightness < L.minBrightness) problems.push("Слишком темно. Снимайте при хорошем освещении.");
  if (brightness > L.maxBrightness) problems.push("Фото пересвечено.");
  if (glareRatio > L.maxGlareRatio) problems.push("Есть блики. Уберите вспышку или измените угол.");

  return { ok: problems.length === 0, width, height, sharpness, brightness, glareRatio, problems };
}

/**
 * Glare = large blown-out patches noticeably brighter than the paper itself.
 * Measured on 20×20 px block averages, so thin bright halos around letters do not count,
 * and skipped when the paper is already white (scans), where bright ≠ glare.
 */
export function glareShare(data: Uint8Array | Buffer, width: number, height: number, block = 20): number {
  const means: number[] = [];
  for (let by = 0; by + block <= height; by += block) {
    for (let bx = 0; bx + block <= width; bx += block) {
      let s = 0;
      for (let y = by; y < by + block; y++) for (let x = bx; x < bx + block; x++) s += data[y * width + x];
      means.push(s / (block * block));
    }
  }
  if (means.length === 0) return 0;
  const paper = [...means].sort((a, b) => a - b)[Math.floor(means.length / 2)];
  if (paper >= 240) return 0;
  return means.filter((m) => m >= 250 && m - paper >= 15).length / means.length;
}

export type OcrVariant = "red" | "grey";

/**
 * Single-channel copy of the (already rotated) page image for OCR, upscaled when small.
 * `scale` maps OCR pixel coordinates back to the page image. Two variants:
 *  - "red": pink and yellow highlighter marks (people mark values on paper forms) turn almost white,
 *    black print stays black — 13 of 14 values read on a highlighted form instead of 4;
 *  - "grey": plain luminance, which reads some unmarked scans a little better.
 * No contrast stretching: it broke thin light print on scans.
 */
export async function prepareForOcr(page: Buffer, variant: OcrVariant = "red"): Promise<{ image: Buffer; scale: number }> {
  const meta = await sharp(page).metadata();
  const w = meta.width ?? 0;
  const target = w > 0 && w < 2500 ? 2500 : w;
  const flat = sharp(page).flatten({ background: "#ffffff" });
  const pipeline = variant === "red" ? flat.extractChannel("red") : flat.greyscale();
  if (target !== w) pipeline.resize({ width: target });
  return { image: await pipeline.png().toBuffer(), scale: w > 0 ? w / target : 1 };
}

/** EXIF-rotated colour copy, limited in size, for the vision model and report crops. */
export async function prepareForModel(input: Buffer): Promise<Buffer> {
  return sharp(input).rotate().resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true }).png().toBuffer();
}
