// Accuracy measurement on real forms.
// eval/cases/<case>/  — the document (one .pdf, or page photos sorted by name) + expected.json:
//   [{ "analyte": "Гемоглобин", "value_text": "135" }, ...]   (typed by hand from the paper form)
// Usage: npm run eval [-- --passes 2]
// The key number is "wrong but auto-confirmed": it must be 0.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { findAnalyte } from "../src/analytes.js";
import { parseLabNumber } from "../src/numbers.js";
import { processDocument } from "../src/pipeline.js";

interface Expected {
  analyte: string;
  value_text: string;
}

const passesArg = process.argv.indexOf("--passes");
const passes = passesArg > 0 ? Number(process.argv[passesArg + 1]) : 2;
const root = join(import.meta.dirname, "cases");
const canon = (v: string) => parseLabNumber(v)?.canonical ?? v.trim().toLowerCase();
const key = (name: string) => findAnalyte(name)?.id ?? name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

const total = { expected: 0, okConfirmed: 0, okReview: 0, wrongConfirmed: 0, wrongReview: 0, missed: 0, extra: 0 };

for (const c of (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory())) {
  const dir = join(root, c.name);
  const names = (await readdir(dir)).filter((f) => f !== "expected.json").sort();
  const expected: Expected[] = JSON.parse(await readFile(join(dir, "expected.json"), "utf8"));
  const result = await processDocument(names.map((f) => join(dir, f)), { passes, force: true, docType: "lab_results" });
  if (result.kind !== "lab") throw new Error("ожидался анализ");
  const got = new Map(result.rows.map((r) => [key(r.analyte), r]));
  const t = { okConfirmed: 0, okReview: 0, wrongConfirmed: 0, wrongReview: 0, missed: 0 };
  for (const e of expected) {
    const r = got.get(key(e.analyte));
    got.delete(key(e.analyte));
    if (!r) { t.missed++; continue; }
    const ok = canon(r.value_text) === canon(e.value_text);
    const confirmed = r.status === "confirmed";
    if (ok && confirmed) t.okConfirmed++;
    else if (ok) t.okReview++;
    else if (confirmed) { t.wrongConfirmed++; console.log(`  !! ${c.name}: ${e.analyte} ожидалось ${e.value_text}, подтверждено ${r.value_text}`); }
    else t.wrongReview++;
  }
  total.expected += expected.length;
  total.extra += got.size;
  for (const k of Object.keys(t) as (keyof typeof t)[]) total[k] += t[k];
  console.log(`${c.name}: ${JSON.stringify(t)}${got.size ? `, лишних строк: ${got.size}` : ""}`);
}

const pct = (n: number) => (total.expected ? ((100 * n) / total.expected).toFixed(1) + "%" : "-");
console.log("\nИтого строк:", total.expected);
console.log("  верно и подтверждено автоматически:", total.okConfirmed, pct(total.okConfirmed));
console.log("  верно, но отправлено на проверку:   ", total.okReview, pct(total.okReview));
console.log("  НЕВЕРНО и подтверждено (опасно):    ", total.wrongConfirmed, pct(total.wrongConfirmed));
console.log("  неверно, но поймано проверками:     ", total.wrongReview, pct(total.wrongReview));
console.log("  пропущено:", total.missed, " лишних:", total.extra);
