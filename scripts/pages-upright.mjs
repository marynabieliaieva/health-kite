// Upright page copies of a patient's photos, with even lighting (removes the shadow of a paper fold,
// which otherwise blinds Tesseract on the lower half of the page).
// Usage: node scripts/pages-upright.mjs <photos folder> data/<n>/pages.txt data/<n>/pages
// pages.txt lines: <doc>.p<N>|<unique part of the photo file name>|<rotation clockwise: 0/90/180/270>
import sharp from "sharp";
import { readFileSync, readdirSync } from "node:fs";
const [src, list, dst] = process.argv.slice(2);
const files = readdirSync(src);
for (const line of readFileSync(list, "utf8").trim().split(/\r?\n/)) {
  const [name, id, rot] = line.split("|");
  const f = files.find(x => x.includes(id));
  const up = await sharp(`${src}/${f}`).rotate(Number(rot)).removeAlpha().toBuffer();
  const { data, info } = await sharp(up).raw().toBuffer({ resolveWithObject: true });
  const bg = await sharp(up).greyscale().blur(30).raw().toBuffer();
  const out = Buffer.alloc(data.length);
  const c = info.channels;
  for (let i = 0; i < bg.length; i++) {
    const b = Math.max(bg[i], 40);
    for (let k = 0; k < c; k++) out[i * c + k] = Math.min(255, Math.round((data[i * c + k] / b) * 245));
  }
  await sharp(out, { raw: info }).jpeg({ quality: 95 }).toFile(`${dst}/${name}.jpg`);
  console.log(name);
}
