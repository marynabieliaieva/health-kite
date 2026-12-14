#!/usr/bin/env node
// Database commands. Usage: npm run db -- <command> [...]
//   import <confirmed.json ...> [--patient ID] [--date ДД.ММ.ГГГГ] [--force]
//   patients | docs | overview | series <показатель> | delete <docId>
//   common: [--db путь] (default data/health-kite.db), [--patient ID] (default: the only patient)
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { ANALYTES, findAnalyte } from "./analytes.js";
import { DRUGS } from "./medications.js";
import { renderDashboard, type DashboardData } from "./dashboard.js";
import { buildReviewInput, createClaudeReviewer, verifyReview, type VerifiedReview } from "./review.js";
import { createClaudeResearchModels, findResearch, PubMed, type ResearchResult } from "./research.js";
import { ImportError, openStore, parseDocDate, type Store } from "./store.js";

const USAGE = `Команды (npm run db -- ...):
  import <confirmed.json ...> [--patient ID] [--date ДД.ММ.ГГГГ] [--force]   добавить подтверждённые данные
  import-auto <out/документ.json ...> [...]                            предпросмотр: добавить только прошедшее все автопроверки, без проверки человеком
  patients                                                            список пациентов
  profile    [--sex female|male] [--insurance 1234]                   пол и 4 последние цифры страховки (в сводке вместо имени)
  flag       [find <показатель> | <№ значения> low|high | <№ значения> --remove]   отметить анализ пониженным/повышенным вручную, когда в документе нет нормы
  hide       [anamnesis|diagnosis|complaint <текст>] [--remove]          скрыть из блока «Анамнез»/«Диагнозы»/«Жалобы» строки с этим текстом (документ не меняется)
  daily      [<препарат>] [--from ДД.ММ.ГГГГ] [--remove]                   препарат каждый день с даты (записи «obden» позже не показываются у графиков)
  height     [<см>] [--from 2025|ГГГГ-ММ-ДД] [--remove] [--clear]    рост по периодам (вместо напечатанного; по нему ИМТ)
  panel      [<группа> alert|attention|ok] [--remove]                цвет группы в «Состояние здоровья» (красный / жёлтый / зелёный) вручную
  complaint  [add <текст> | remove <№>]                                жалобы со слов пациента (первым блоком в «Жалобы»)
  intake     [<препарат> [<доза>]] [--stopped] [--note текст] [--history текст] [--remove]   как реально принимает (вместо схемы из документа) или не принимает; --history — пометка только для «Истории приема препаратов»
  docs       [--patient ID]                                           документы пациента
  overview   [--patient ID]                                           все показатели, диагнозы, препараты
  series <показатель> [--patient ID]                                  динамика одного показателя (hgb, glucose, "Гемоглобин"...)
  dashboard  [--patient ID] [--out out/dashboard.html]                страница с графиками и хронологией
  review     [--patient ID]                                           общий обзор от Claude (нужен вход в Anthropic) → в базу и в сводку
  research   [--patient ID]                                           свежие исследования из PubMed по проблемам пациента (≤ 10) → в сводку
  translations <файл.json> [--lang ru]                                 переводы цитат (цитата → текст) для блоков «Анамнез» и «Диагнозы»
  delete <docId>                                                      удалить документ из базы
Общее: --db <путь к базе> (по умолчанию data/health-kite.db)`;

const args = process.argv.slice(2);
const flags: Record<string, string | boolean> = {};
const pos: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--force" || a === "--remove" || a === "--clear" || a === "--stopped") flags[a.slice(2)] = true;
  else if (a.startsWith("--")) flags[a.slice(2)] = args[++i];
  else pos.push(a);
}
const [cmd, ...rest] = pos;
const dbPath = (flags.db as string) ?? "data/health-kite.db";

function patientId(store: Store): number {
  if (flags.patient !== undefined) return Number(flags.patient);
  const all = store.listPatients();
  if (all.length === 1) return all[0].id;
  if (all.length === 0) throw new ImportError("В базе пока нет пациентов. Сначала: npm run db -- import confirmed.json");
  throw new ImportError(`В базе несколько пациентов — укажите --patient ID:\n${all.map((p) => `  ${p.id}: ${p.full_name}`).join("\n")}`);
}

function dashboardWithReview(store: Store, pid: number): DashboardData {
  store.reindex(); // apply catalog improvements to already confirmed values
  const { hash, data } = buildReviewInput(store, pid);
  const r = store.latestReview<VerifiedReview>(pid);
  data.review = r ? { ...r, stale: r.data_hash !== hash } : null;
  const rs = store.latestResearch<ResearchResult>(pid);
  data.research = rs ? { ...rs, stale: rs.data_hash !== hash } : null;
  return data;
}

const fmtRange = (lo: number | null, hi: number | null) =>
  lo !== null && hi !== null ? `${lo}–${hi}` : hi !== null ? `< ${hi}` : lo !== null ? `> ${lo}` : "";

async function main(): Promise<void> {
  if (!cmd) {
    console.log(USAGE);
    process.exit(2);
  }
  await mkdir(dirname(dbPath), { recursive: true });
  const store = openStore(dbPath);
  try {
    switch (cmd) {
      case "import": {
        if (rest.length === 0) throw new ImportError("Укажите файл(ы) confirmed.json");
        for (const file of rest) {
          const data = JSON.parse(await readFile(file, "utf8"));
          const r = store.importConfirmed(data, {
            patientId: flags.patient !== undefined ? Number(flags.patient) : undefined,
            date: flags.date as string | undefined,
            force: !!flags.force,
          });
          const p = store.getPatient(r.patientId)!;
          console.log(`✓ ${file}: ${r.docType}, ${r.docDate}, записей: ${r.count} → пациент ${p.id}: ${p.full_name}${r.createdPatient ? " (новый)" : ""}, документ ${r.documentId}`);
        }
        break;
      }
      case "import-auto": {
        // Preview without the human check: only rows/items that passed EVERY automatic check
        // (status "confirmed" in the reading result out/<doc>.json). Marked as not confirmed by a person.
        if (rest.length === 0) throw new ImportError("Укажите файл(ы) результата распознавания out/<документ>.json");
        for (const file of rest) {
          const r = JSON.parse(await readFile(file, "utf8"));
          const opts = { patientId: flags.patient !== undefined ? Number(flags.patient) : undefined, date: flags.date as string | undefined, force: !!flags.force };
          const base = { file: r.file, patient_name: r.patient_name, birth_date: r.birth_date, confirmed_at: null };
          const total = (r.rows ?? r.items ?? []).length;
          let res;
          if (r.kind === "lab") {
            const rows = r.rows.filter((x: { status: string }) => x.status === "confirmed");
            if (!rows.length) { console.log(`– ${file}: нет строк, прошедших все проверки (из ${total})`); continue; }
            res = store.importConfirmed({ ...base, lab_name: r.lab_name, sample_date: r.sample_date, rows }, opts);
          } else {
            const items = r.items.filter((x: { status: string }) => x.status === "confirmed");
            if (!items.length) { console.log(`– ${file}: нет пунктов, прошедших все проверки (из ${total})`); continue; }
            res = store.importConfirmed({ ...base, doc_type: r.classification.doc_type, document_date: r.document_date, institution: r.institution,
              doctor_specialty: r.doctor_specialty, doctor_name: r.doctor_name, study_type: r.study_type, items }, opts);
          }
          console.log(`✓ ${file}: ${res.docType}, ${res.docDate}, добавлено ${res.count} из ${total} (без проверки человеком)`);
        }
        break;
      }
      case "patients":
        for (const p of store.listPatients()) console.log(`${p.id}: ${p.full_name}${p.birth_date ? ` (${p.birth_date})` : ""}`);
        break;
      case "docs":
        for (const d of store.listDocuments(patientId(store))) {
          console.log(`${d.id}\t${d.doc_date}\t${d.doc_type}\t${d.study_type ?? d.doctor_specialty ?? d.institution ?? ""}\t(${d.count})`);
        }
        break;
      case "overview": {
        const pid = patientId(store);
        console.log("Показатели (последнее значение):");
        for (const a of store.analytesOverview(pid)) {
          console.log(
            `  ${a.out_of_range ? "!" : " "} ${a.analyte.padEnd(28)} ${a.last_value_text.padStart(8)} ${(a.unit_norm ?? "").padEnd(9)} норма ${fmtRange(a.last_ref_low, a.last_ref_high).padEnd(12)} ${a.last_date}  (измерений: ${a.count})`,
          );
        }
        const dx = store.items(pid, ["diagnosis", "conclusion"]);
        if (dx.length) {
          console.log("\nДиагнозы и заключения:");
          for (const i of dx) console.log(`  ${i.doc_date}  ${i.doctor_specialty ?? i.study_type ?? ""}: «${i.quote}»${i.icd10 ? ` [${i.icd10}]` : ""}`);
        }
        const meds = store.items(pid, ["medication"]);
        if (meds.length) {
          console.log("\nНазначенные препараты:");
          for (const i of meds) console.log(`  ${i.doc_date}  ${i.drug ?? ""} ${i.dose ?? ""} — «${i.quote}»`);
        }
        break;
      }
      case "series": {
        const q = rest.join(" ");
        if (!q) throw new ImportError(`Укажите показатель, например: series hgb. Известные: ${ANALYTES.map((a) => a.id).join(", ")}`);
        const id = ANALYTES.some((a) => a.id === q) ? q : findAnalyte(q)?.id;
        if (!id) throw new ImportError(`Не знаю показатель «${q}»`);
        const pts = store.series(patientId(store), id);
        if (pts.length === 0) console.log("Нет измерений");
        for (const p of pts) {
          const out = p.value !== null && ((p.ref_high !== null && p.value > p.ref_high) || (p.ref_low !== null && p.value < p.ref_low));
          console.log(`${out ? "!" : " "} ${p.doc_date}  ${p.value_text.padStart(8)} ${p.unit ?? ""}  норма ${fmtRange(p.ref_low, p.ref_high)}`);
        }
        const units = new Set(pts.map((p) => p.unit_norm));
        if (units.size > 1) console.log(`Внимание: разные единицы (${[...units].join(", ")}) — значения нельзя сравнивать напрямую.`);
        break;
      }
      case "profile": {
        // What the overview shows instead of the name: npm run db -- profile --sex female --insurance 1111
        const pid = patientId(store);
        const sex = flags.sex as string | undefined;
        const ins = flags.insurance as string | undefined;
        if (sex !== undefined && sex !== "female" && sex !== "male") throw new ImportError("--sex: female или male");
        if (ins !== undefined && !/^\d{4}$/.test(ins)) throw new ImportError("--insurance: ровно 4 последние цифры страховки");
        if (sex !== undefined || ins !== undefined) store.setProfile(pid, { sex: sex as "female" | "male" | undefined, insurance_last4: ins });
        const p = store.getProfile(pid);
        console.log(`Пациент ${pid}: пол ${p.sex === "female" ? "женский" : p.sex === "male" ? "мужской" : "не указан"}, страховка …${p.insurance_last4 ?? "не указана"}`);
        break;
      }
      case "height": {
        // npm run db -- height 187 (from the start)   |   height 186 --from 2025   |   height --remove --from 2025   |   height --clear
        const pid = patientId(store);
        if (flags.clear !== undefined) store.clearHeights(pid);
        else if (rest[0] !== undefined || flags.remove !== undefined) {
          const raw = (flags.from as string | undefined) ?? "0000-01-01";
          const from = /^\d{4}$/.test(raw) ? `${raw}-01-01` : /^\d{4}-\d{2}$/.test(raw) ? `${raw}-01` : /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : parseDocDate(raw);
          if (!from) throw new ImportError("--from: год (2025), ГГГГ-ММ-ДД или ДД.ММ.ГГГГ");
          if (flags.remove !== undefined) store.setHeight(pid, from, null);
          else {
            const cm = Number(String(rest[0]).replace(",", "."));
            if (!(cm >= 50 && cm <= 250)) throw new ImportError("Рост в сантиметрах, например: height 187");
            store.setHeight(pid, from, cm);
          }
        }
        const hs = store.heights(pid);
        if (!hs.length) console.log(`Пациент ${pid}: рост не задан — берётся из осмотров`);
        else for (const [n, h] of hs.entries())
          console.log(`  ${h.cm} см  ${n > 0 ? `с ${h.from}` : hs[1] ? `до ${hs[1].from}` : "всё время"}`);
        break;
      }
      case "panel": {
        // npm run db -- panel glucose attention   |   panel glucose --remove   |   panel (list)
        const pid = patientId(store);
        const { PANELS } = await import("./panels.js");
        if (rest[0] !== undefined) {
          const p = PANELS.find((x) => x.id === rest[0]);
          if (!p) throw new ImportError(`Группа: ${PANELS.map((x) => x.id).join(", ")}`);
          if (flags.remove !== undefined) store.setPanelStatus(pid, p.id, null);
          else {
            const st = rest[1];
            if (st !== "alert" && st !== "attention" && st !== "ok") throw new ImportError("Цвет: alert (красный «внимание»), attention (жёлтый «есть отклонения»), ok (зелёный «в норме»)");
            store.setPanelStatus(pid, p.id, st);
          }
        }
        const all = Object.entries(store.panelStatus(pid));
        if (!all.length) console.log(`Пациент ${pid}: цвета групп считаются по анализам`);
        else for (const [k, v] of all) console.log(`  ${k}: ${v}`);
        break;
      }
      case "complaint": {
        // npm run db -- complaint add "боль в спине …"   |   complaint remove 3   |   complaint (list)
        const pid = patientId(store);
        if (rest[0] === "add") store.addOwnComplaint(pid, rest.slice(1).join(" "));
        else if (rest[0] === "remove") {
          if (!store.removeOwnComplaint(pid, Number(rest[1]))) throw new ImportError(`Жалобы № ${rest[1]} нет — список: npm run db -- complaint`);
        } else if (rest[0] !== undefined) throw new ImportError("complaint add <текст> | complaint remove <№> | complaint");
        const all = store.ownComplaints(pid);
        if (!all.length) console.log(`Пациент ${pid}: жалоб со слов пациента нет`);
        else for (const c of all) console.log(`  № ${c.id} (${c.date}): ${c.text}`);
        break;
      }
      case "intake": {
        // npm run db -- intake Pregabalin "75mg 0-0-1"   |   intake Magnosolv --stopped --note "не принимает"   |   intake Pregabalin --remove   |   intake (list)
        const pid = patientId(store);
        if (rest[0] !== undefined) {
          const drug = rest[0];
          if (flags.remove !== undefined) store.setActualIntake(pid, drug, null);
          else {
            const dose = rest.slice(1).join(" ").trim() || null;
            const note = typeof flags.note === "string" ? flags.note.trim() || null : null;
            // only the name: taken, dose not written (intake Guttalax)
            const history_note = typeof flags.history === "string" ? flags.history.trim() || null : undefined;
            store.setActualIntake(pid, drug, { dose, not_taking: !!flags.stopped, note, history_note });
          }
        }
        const all = store.actualIntake(pid);
        if (!all.length) console.log(`Пациент ${pid}: реальный приём не отмечен — показывается схема из документов`);
        else for (const a of all) console.log(`  ${a.drug}: ${a.not_taking ? "не принимает" : a.dose ?? "принимает (доза не указана)"}${a.note ? ` — ${a.note}` : ""}${a.history_note ? ` [история: ${a.history_note}]` : ""}`);
        break;
      }
      case "flag": {
        // npm run db -- flag find TSH   |   flag 78 low   |   flag 78 --remove   |   flag (list)
        const pid = patientId(store);
        const show = (rows: ReturnType<Store["labValuesForFlag"]>) => rows.forEach((r) => console.log(`  № ${r.id}  ${r.doc_date}  ${r.analyte} = ${r.value_text}${r.unit ? " " + r.unit : ""}${r.ref_text ? ` (норма ${r.ref_text})` : " (нормы нет)"}${r.flag_by_hand ? ` — вручную: ${r.flag_by_hand === "low" ? "понижено" : "повышено"}` : ""}`));
        if (rest[0] === "find") { show(store.labValuesForFlag(pid, rest.slice(1).join(" "))); break; }
        if (rest[0] !== undefined) {
          const id = Number(rest[0]);
          const f = flags.remove !== undefined ? null : rest[1];
          if (f !== null && f !== "low" && f !== "high") throw new ImportError("flag <№ значения> low|high   или   flag <№ значения> --remove");
          if (!store.setLabFlag(pid, id, f)) throw new ImportError(`Значения № ${rest[0]} у этого пациента нет — найдите: npm run db -- flag find <показатель>`);
        }
        const all = store.labValuesForFlag(pid);
        if (all.length) { console.log("Отмечено вручную:"); show(all); } else console.log("Отметок вручную нет");
        break;
      }
      case "hide": {
        // npm run db -- hide anamnesis "Ci hepatis"   |   hide anamnesis "Ci hepatis" --remove   |   hide (list)
        const pid = patientId(store);
        if (rest[0] !== undefined) {
          const section = rest[0];
          if (section !== "anamnesis" && section !== "diagnosis" && section !== "complaint") throw new ImportError("Раздел: anamnesis, diagnosis или complaint");
          const text = rest.slice(1).join(" ").trim();
          if (!text) throw new ImportError("Укажите текст строки, например: hide anamnesis \"Ci hepatis\"");
          const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
          const quotes = [...new Set(store.items(pid, [section]).map((i) => i.quote).filter((q) => fold(q).includes(fold(text))))];
          if (!quotes.length) throw new ImportError(`В разделе ${section} нет строк с текстом «${text}»`);
          for (const q of quotes) store.setHistoryHidden(pid, section, q, flags.remove === undefined);
          console.log(`${flags.remove === undefined ? "Скрыто" : "Снова показано"}: ${quotes.map((q) => `«${q}»`).join(", ")}`);
        }
        const all = store.hiddenHistory(pid);
        console.log(all.length ? `Скрыто из блоков «Анамнез»/«Диагнозы»/«Жалобы»:\n${all.map((h) => `  ${h.section}: «${h.quote}»`).join("\n")}` : "Скрытых строк нет");
        break;
      }
      case "daily": {
        // npm run db -- daily statin --from 06.05.2024   |   daily statin --remove   |   daily (list)
        const pid = patientId(store);
        if (rest[0] !== undefined) {
          const drug = DRUGS.find((d) => d.id === rest[0]);
          if (!drug) throw new ImportError(`Нет такого препарата в каталоге: ${rest[0]} (есть: ${DRUGS.map((d) => d.id).join(", ")})`);
          if (flags.remove !== undefined) store.setDailyFrom(pid, drug.id, null);
          else {
            const raw = flags.from as string | undefined;
            const from = raw && (/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : parseDocDate(raw));
            if (!from) throw new ImportError("--from: ГГГГ-ММ-ДД или ДД.ММ.ГГГГ");
            store.setDailyFrom(pid, drug.id, from);
          }
        }
        const all = Object.entries(store.dailyFrom(pid));
        if (!all.length) console.log(`Пациент ${pid}: ручных схем «каждый день» нет`);
        else for (const [d, f] of all) console.log(`  ${d}: каждый день с ${f} — записи «obden» после этой даты не показываются у графиков`);
        break;
      }
      case "dashboard": {
        const pid = patientId(store);
        const file = (flags.out as string) ?? "out/dashboard.html";
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, renderDashboard(dashboardWithReview(store, pid)));
        console.log(`Сводка: ${file}`);
        break;
      }
      case "review": {
        const pid = patientId(store);
        const { input, hash } = buildReviewInput(store, pid);
        if (input.series.length === 0 && input.documents.length === 0) throw new ImportError("В базе нет данных для обзора");
        console.log(`Отправляю Claude подтверждённые данные (без имени): показателей ${input.series.length}, заключений ${input.documents.length}…`);
        const review = verifyReview(await createClaudeReviewer()(input), input, hash);
        store.saveReview(pid, review);
        console.log();
        console.log(review.summary);
        console.log();
        for (const f of review.findings) {
          const mark = f.status === "verified" ? "✓" : f.status === "check" ? "⚠" : "✕";
          console.log(`${mark} [${f.severity}] ${f.title}`);
          for (const c of f.checks.filter((c) => c.level !== "ok")) console.log(`    ${c.message}`);
        }
        const file = (flags.out as string) ?? "out/dashboard.html";
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, renderDashboard(dashboardWithReview(store, pid)));
        console.log();
        console.log(`Обзор сохранён в базе и добавлен в сводку: ${file}`);
        break;
      }
      case "research": {
        const pid = patientId(store);
        const { input, hash } = buildReviewInput(store, pid);
        if (input.series.length === 0 && input.documents.length === 0) throw new ImportError("В базе нет данных");
        console.log("Определяю проблемы по подтверждённым данным (без имени) и ищу в PubMed…");
        const result = await findResearch(input, hash, { ...createClaudeResearchModels(), pubmed: new PubMed() });
        store.saveResearch(pid, result);
        for (const p of result.problems) console.log(`  проблема: ${p.label}  [PubMed: ${p.query}]`);
        for (const s of result.studies) console.log(`• ${s.title} (${s.journal}, ${s.year})\n  ${s.url}`);
        for (const n of result.notes) console.log(`  ${n}`);
        const file = (flags.out as string) ?? "out/dashboard.html";
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, renderDashboard(dashboardWithReview(store, pid)));
        console.log(`Найдено исследований: ${result.studies.length}. Сводка: ${file}`);
        break;
      }
      case "translations": {
        const map = JSON.parse(await readFile(rest[0], "utf8")) as Record<string, string>;
        console.log(`Переводов сохранено: ${store.setTranslations((flags.lang as string) ?? "ru", map)}`);
        break;
      }
      case "delete": {
        const ok = store.deleteDocument(Number(rest[0]));
        console.log(ok ? `Документ ${rest[0]} удалён` : `Документа ${rest[0]} нет`);
        break;
      }
      default:
        console.log(USAGE);
        process.exit(2);
    }
  } finally {
    store.close();
  }
}

main().catch((e) => {
  console.error(e instanceof ImportError ? e.message : e instanceof Error ? e.message : e);
  process.exit(1);
});
