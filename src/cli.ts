#!/usr/bin/env node
// Usage: npx tsx src/cli.ts <file.pdf | page1.jpg [page2.jpg ...]> [--out dir] [--passes 2] [--force] [--type lab|conclusion|imaging]
import { mkdir, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { processDocument, QualityError, UnsupportedDocumentError, type PipelineOptions } from "./pipeline.js";
import { renderReport } from "./report.js";
import { renderConclusionReport } from "./report-conclusion.js";
import { loadExtraction } from "./file-extraction.js";

const TYPES: Record<string, PipelineOptions["docType"]> = {
  lab: "lab_results",
  conclusion: "doctor_conclusion",
  imaging: "imaging_report",
};
const USAGE =
  "Использование: health-kite <документ.pdf | стр1.jpg [стр2.jpg ...]> [--out папка] [--passes 2] [--force] [--type lab|conclusion|imaging] [--extraction чтение.json]";

const args = process.argv.slice(2);
const files: string[] = [];
let out = "out";
let passes = 2;
let force = false;
let docType: PipelineOptions["docType"];
let extractionFile: string | undefined;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--out") out = args[++i];
  else if (a === "--passes") passes = Number(args[++i]);
  else if (a === "--force") force = true;
  else if (a === "--type") {
    docType = TYPES[args[++i]];
    if (!docType) {
      console.error(USAGE);
      process.exit(2);
    }
  } else if (a === "--extraction") extractionFile = args[++i];
  else files.push(a);
}
if (files.length === 0) {
  console.error(USAGE);
  process.exit(2);
}

try {
  const fromFile = extractionFile ? await loadExtraction(extractionFile, docType) : {};
  const result = await processDocument(files, { passes, force, docType, ...fromFile });
  await mkdir(out, { recursive: true });
  const stem = basename(files[0], extname(files[0]));
  const { pageImages, ...json } = result;
  await writeFile(join(out, `${stem}.json`), JSON.stringify(json, null, 2));
  console.log(`Тип документа: ${result.classification?.doc_type} (${result.classification?.reason})`);

  if (result.kind === "lab") {
    await writeFile(join(out, `${stem}.html`), await renderReport(result));
    const review = result.rows.filter((r) => r.status !== "confirmed");
    console.log(`Строк: ${result.rows.length}; подтверждено автоматически: ${result.rows.length - review.length}; на проверку: ${review.length}`);
    for (const r of review) {
      const why = r.checks.filter((c) => c.level !== "ok").map((c) => c.message).join("; ");
      console.log(`  ? ${r.analyte}: ${r.value_text} ${r.unit ?? ""} — ${why}`);
    }
  } else {
    await writeFile(join(out, `${stem}.html`), await renderConclusionReport(result));
    const review = result.items.filter((r) => r.status !== "confirmed");
    console.log(`Пунктов: ${result.items.length}; подтверждено автоматически: ${result.items.length - review.length}; на проверку: ${review.length}`);
    for (const r of review) {
      const why = r.checks.filter((c) => c.level !== "ok").map((c) => c.message).join("; ");
      console.log(`  ? [${r.section}] «${r.quote.slice(0, 80)}» — ${why}`);
    }
  }
  console.log(`Отчёт: ${join(out, `${stem}.html`)}`);
} catch (e) {
  if (e instanceof QualityError) {
    console.error("Фото не прошло проверку качества:\n" + e.message + "\n(Запустите с --force, чтобы обработать всё равно.)");
    process.exit(3);
  }
  if (e instanceof UnsupportedDocumentError) {
    console.error(e.message);
    process.exit(4);
  }
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
