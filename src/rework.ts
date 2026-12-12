#!/usr/bin/env node
// The rework queue: rows a person sent back from the app for another reading.
//   npm run rework                 list what is waiting (document, rows, comment, original file)
//   npm run rework -- --done <id>  mark a document as reworked (after its reading was corrected and re-run):
//                                  it returns to "Проверить" in the app with the person's ticks restored
import { readFileSync, writeFileSync } from "node:fs";
import type { State } from "./app.js";

const statePath = process.argv.includes("--state") ? process.argv[process.argv.indexOf("--state") + 1] : "data/review-state.json";
const state: State = JSON.parse(readFileSync(statePath, "utf8"));
const doneIdx = process.argv.indexOf("--done");

if (doneIdx >= 0) {
  const id = process.argv[doneIdx + 1];
  const r = state.rework?.[id];
  if (!r) {
    console.error(`В очереди нет документа ${id}`);
    process.exit(1);
  }
  r.status = "done";
  r.doneAt = new Date().toISOString();
  const noteIdx = process.argv.indexOf("--note");
  if (noteIdx >= 0) r.note = process.argv[noteIdx + 1];
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  console.log(`${id}: доработан, вернётся в «Проверить»`);
} else {
  const queued = Object.entries(state.rework ?? {}).filter(([, r]) => r.status === "queued");
  if (!queued.length) console.log("Очередь доработки пуста.");
  for (const [id, r] of queued) {
    console.log(`\n=== ${id}  (${r.at.slice(0, 16).replace("T", " ")})`);
    if (r.comment) console.log(`Комментарий: ${r.comment}`);
    for (const x of r.items) console.log(`  #${x.index}: ${x.label}  [значение: ${x.value}]`);
  }
}
