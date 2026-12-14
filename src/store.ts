// Local storage of CONFIRMED data only: one SQLite file on the user's computer, no server.
// Input is the confirmed.json saved from a review report; nothing unconfirmed gets in.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { findAnalyte, normalizeUnit } from "./analytes.js";
import { parseLabNumber, parseRange } from "./numbers.js";
import { checkSamePatient } from "./verify.js";

const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS patients (
  id          INTEGER PRIMARY KEY,
  full_name   TEXT NOT NULL,
  birth_date  TEXT,
  created_at  TEXT NOT NULL
);

-- What the overview may show instead of the name: sex and the last 4 digits of the insurance number.
CREATE TABLE IF NOT EXISTS patient_profile (
  patient_id      INTEGER PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  sex             TEXT CHECK (sex IN ('female', 'male')),
  insurance_last4 TEXT CHECK (insurance_last4 GLOB '[0-9][0-9][0-9][0-9]')
);

-- Height set by hand, by period: valid from from_date until the next entry (the earliest also covers older dates).
-- It wins over the height printed in the examinations; BMI is computed from it.
CREATE TABLE IF NOT EXISTS patient_height (
  patient_id  INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  from_date   TEXT NOT NULL,              -- ISO yyyy-mm-dd
  height_cm   REAL NOT NULL CHECK (height_cm BETWEEN 50 AND 250),
  PRIMARY KEY (patient_id, from_date)
);

-- A drug taken every day from from_date, set by hand when the documents disagree: a list still copied with
-- "obden" (every other day) after that date is not shown in «Препараты и показатели» (the documents stay as they are).
-- How the patient REALLY takes a drug, set by hand (the documents stay as they are): another dose
-- ("Pregabalin 75mg 0-0-1" while the list says 2-0-3) or not taking it at all (Magnosolv). Used by «Принимает сейчас».
CREATE TABLE IF NOT EXISTS med_actual (
  patient_id  INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  drug_key    TEXT NOT NULL,              -- first word of the name, lower case, no accents ("pregabalin")
  drug        TEXT NOT NULL,              -- as typed
  dose        TEXT,                       -- real dose / scheme; NULL when only not_taking or a note
  not_taking  INTEGER NOT NULL DEFAULT 0,
  note        TEXT,
  history_note TEXT,                      -- shown only in «История приема препаратов» (why a dose did not suit…), not in the scheme
  PRIMARY KEY (patient_id, drug_key)
);

-- The colour of a health group in «Состояние здоровья» set by hand for the patient (the findings stay as computed).
CREATE TABLE IF NOT EXISTS panel_status (
  patient_id  INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  panel       TEXT NOT NULL,              -- group id from panels.ts (glucose, lipids, ...)
  status      TEXT NOT NULL CHECK (status IN ('alert','attention','ok')),
  PRIMARY KEY (patient_id, panel)
);

-- Complaints in the patient's own words, written by hand (not from a document): shown first in «Жалобы».
CREATE TABLE IF NOT EXISTS patient_complaints (
  id          INTEGER PRIMARY KEY,
  patient_id  INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  written_at  TEXT NOT NULL               -- ISO yyyy-mm-dd
);

CREATE TABLE IF NOT EXISTS med_daily_from (
  patient_id  INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  drug_id     TEXT NOT NULL,              -- catalog id from medications.ts (statin, ...)
  from_date   TEXT NOT NULL,              -- ISO yyyy-mm-dd
  PRIMARY KEY (patient_id, drug_id)
);

-- A line of the «Анамнез» / «Диагнозы» / «Жалобы» blocks hidden by hand (e.g. a diagnosis later disproved by another doctor).
-- Matched by the exact quote; the document itself and its timeline entry stay as they are.
CREATE TABLE IF NOT EXISTS history_hidden (
  patient_id  INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  section     TEXT NOT NULL CHECK (section IN ('anamnesis','diagnosis','complaint')),
  quote       TEXT NOT NULL,
  PRIMARY KEY (patient_id, section, quote)
);

CREATE TABLE IF NOT EXISTS documents (
  id               INTEGER PRIMARY KEY,
  patient_id       INTEGER NOT NULL REFERENCES patients(id),
  doc_type         TEXT NOT NULL CHECK (doc_type IN ('lab_results','doctor_conclusion','imaging_report')),
  doc_date         TEXT NOT NULL,          -- ISO yyyy-mm-dd
  doc_date_raw     TEXT,                   -- as printed
  source_file      TEXT,
  institution      TEXT,
  doctor_specialty TEXT,
  doctor_name      TEXT,
  study_type       TEXT,
  content_hash     TEXT NOT NULL UNIQUE,   -- the same document is never imported twice
  confirmed_at     TEXT,
  imported_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS documents_patient_date ON documents(patient_id, doc_date);

CREATE TABLE IF NOT EXISTS lab_values (
  id             INTEGER PRIMARY KEY,
  document_id    INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  analyte        TEXT NOT NULL,            -- as printed
  analyte_id     TEXT,                     -- catalog id (hgb, glucose, ...), NULL if unknown
  value          REAL,
  value_text     TEXT NOT NULL,            -- as printed / as corrected by the user
  comparator     TEXT,
  unit           TEXT,
  unit_norm      TEXT,
  ref_text       TEXT,
  ref_low        REAL,
  ref_high       REAL,
  flag           TEXT,
  edited_by_user INTEGER NOT NULL DEFAULT 0,
  -- out of range set by hand when the document prints no norm (the value itself is not changed)
  flag_by_hand   TEXT CHECK (flag_by_hand IN ('low','high'))
);
CREATE INDEX IF NOT EXISTS lab_values_analyte ON lab_values(analyte_id);

CREATE TABLE IF NOT EXISTS conclusion_items (
  id             INTEGER PRIMARY KEY,
  document_id    INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  section        TEXT NOT NULL,
  quote          TEXT NOT NULL,
  icd10          TEXT,
  drug           TEXT,
  dose           TEXT,
  page           INTEGER,
  edited_by_user INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS conclusion_items_section ON conclusion_items(section);

CREATE TABLE IF NOT EXISTS reviews (
  id          INTEGER PRIMARY KEY,
  patient_id  INTEGER NOT NULL REFERENCES patients(id),
  created_at  TEXT NOT NULL,
  model       TEXT NOT NULL,
  data_hash   TEXT NOT NULL,              -- which data the review was written for
  body        TEXT NOT NULL               -- verified review, JSON
);

CREATE TABLE IF NOT EXISTS research (
  id          INTEGER PRIMARY KEY,
  patient_id  INTEGER NOT NULL REFERENCES patients(id),
  created_at  TEXT NOT NULL,
  data_hash   TEXT NOT NULL,
  body        TEXT NOT NULL               -- studies found on PubMed, JSON
);

-- Russian text for quotes written in another language (the quote itself stays the source of truth)
CREATE TABLE IF NOT EXISTS translations (
  lang        TEXT NOT NULL,
  quote       TEXT NOT NULL,
  text        TEXT NOT NULL,
  PRIMARY KEY (lang, quote)
);
`;

// ---------- input: confirmed.json from the review reports ----------

const LabFile = z.object({
  file: z.string().nullish(),
  patient_name: z.string().nullish(),
  birth_date: z.string().nullish(),
  lab_name: z.string().nullish(),
  sample_date: z.string().nullish(),
  confirmed_at: z.string().nullish(),
  rows: z.array(
    z.object({
      analyte: z.string(),
      value_text: z.string(),
      unit: z.string().nullish(),
      ref_text: z.string().nullish(),
      flag_printed: z.string().nullish(),
      edited_by_user: z.boolean().optional(),
    }),
  ),
});

const ConclusionFile = z.object({
  file: z.string().nullish(),
  doc_type: z.enum(["doctor_conclusion", "imaging_report"]),
  patient_name: z.string().nullish(),
  birth_date: z.string().nullish(),
  document_date: z.string().nullish(),
  institution: z.string().nullish(),
  doctor_specialty: z.string().nullish(),
  doctor_name: z.string().nullish(),
  study_type: z.string().nullish(),
  confirmed_at: z.string().nullish(),
  items: z.array(
    z.object({
      section: z.string(),
      quote: z.string(),
      icd10: z.string().nullish(),
      drug: z.string().nullish(),
      dose: z.string().nullish(),
      page: z.number().nullish(),
      edited_by_user: z.boolean().optional(),
    }),
  ),
});

export class ImportError extends Error {}

/** "12.11.2026", "12/11/2026", "2026-11-12", "12.11.26" → "2026-11-12". Day first, as on forms here. */
export function parseDocDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return valid(+iso[1], +iso[2], +iso[3]);
  const dmy = /(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/.exec(raw);
  if (dmy) {
    let y = +dmy[3];
    if (y < 100) y += 2000;
    return valid(y, +dmy[2], +dmy[1]);
  }
  return null;
}

function valid(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

export interface ImportOptions {
  /** Attach to this patient instead of matching by name. */
  patientId?: number;
  /** Document date when it is missing or unreadable in the file (yyyy-mm-dd or dd.mm.yyyy). */
  date?: string;
  /** Import even if the name/birth date on the document differs from the chosen patient. */
  force?: boolean;
}

export interface ImportResult {
  documentId: number;
  patientId: number;
  createdPatient: boolean;
  docType: string;
  docDate: string;
  count: number;
}

// ---------- the store ----------

export interface Patient {
  id: number;
  full_name: string;
  birth_date: string | null;
}

export interface SeriesPoint {
  doc_date: string;
  value: number | null;
  value_text: string;
  comparator: string | null;
  unit: string | null;
  unit_norm: string | null;
  ref_low: number | null;
  ref_high: number | null;
  flag: string | null;
  /** Out of range set by hand (the document prints no norm). */
  flag_by_hand?: "low" | "high" | null;
  document_id: number;
}

export interface AnalyteSummary {
  analyte_id: string | null;
  analyte: string;
  unit_norm: string | null;
  count: number;
  first_date: string;
  last_date: string;
  last_value: number | null;
  last_value_text: string;
  last_ref_low: number | null;
  last_ref_high: number | null;
  /** Last value outside its printed reference range. */
  out_of_range: boolean;
}

export interface ItemRow {
  doc_date: string;
  doc_type: string;
  doctor_specialty: string | null;
  doctor_name: string | null;
  institution: string | null;
  study_type: string | null;
  section: string;
  quote: string;
  icd10: string | null;
  drug: string | null;
  dose: string | null;
  document_id: number;
}

/** How a drug is really taken, set by hand (table med_actual). */
export interface ActualIntake { key: string; drug: string; dose: string | null; not_taking: boolean; note: string | null; history_note?: string | null }

/** "Pregabalin", "Maysiglu/sitagliptin", "Calcium (vápník)" → the first word, lower case, no accents: the same key as the dashboard's drugKey. */
export const intakeKey = (d: string) => d.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().split(/[\s/(,]+/)[0] ?? "";

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
    this.widenHistoryHidden();
    if (!(this.db.prepare("PRAGMA table_info(lab_values)").all() as { name: string }[]).some((c) => c.name === "flag_by_hand")) this.db.exec("ALTER TABLE lab_values ADD COLUMN flag_by_hand TEXT CHECK (flag_by_hand IN ('low','high'))");
    if (!(this.db.prepare("PRAGMA table_info(med_actual)").all() as { name: string }[]).some((c) => c.name === "history_note")) this.db.exec("ALTER TABLE med_actual ADD COLUMN history_note TEXT");
    const v = this.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
    if (!v) this.db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
    else if (Number(v.value) > SCHEMA_VERSION) throw new Error("База создана более новой версией программы");
  }

  /** Bases made before complaints could be hidden have a narrower CHECK on history_hidden: rebuild that table, keeping its rows. */
  private widenHistoryHidden(): void {
    const t = this.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'history_hidden'").get() as { sql: string } | undefined;
    if (!t || t.sql.includes("'complaint'")) return;
    this.tx(() => {
      this.db.exec("ALTER TABLE history_hidden RENAME TO history_hidden_old");
      this.db.exec(SCHEMA);
      this.db.exec("INSERT INTO history_hidden(patient_id, section, quote) SELECT patient_id, section, quote FROM history_hidden_old; DROP TABLE history_hidden_old;");
    });
  }

  close(): void {
    this.db.close();
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  // ----- patients -----

  listPatients(): Patient[] {
    return this.db.prepare("SELECT id, full_name, birth_date FROM patients ORDER BY id").all() as unknown as Patient[];
  }

  getPatient(id: number): Patient | null {
    return (this.db.prepare("SELECT id, full_name, birth_date FROM patients WHERE id = ?").get(id) as unknown as Patient) ?? null;
  }

  getProfile(patientId: number): { sex: "female" | "male" | null; insurance_last4: string | null } {
    const r = this.db.prepare("SELECT sex, insurance_last4 FROM patient_profile WHERE patient_id = ?").get(patientId) as
      | { sex: "female" | "male" | null; insurance_last4: string | null }
      | undefined;
    return { sex: r?.sex ?? null, insurance_last4: r?.insurance_last4 ?? null };
  }

  setProfile(patientId: number, p: { sex?: "female" | "male" | null; insurance_last4?: string | null }): void {
    const cur = this.getProfile(patientId);
    this.db.prepare("INSERT OR REPLACE INTO patient_profile(patient_id, sex, insurance_last4) VALUES (?, ?, ?)")
      .run(patientId, p.sex !== undefined ? p.sex : cur.sex, p.insurance_last4 !== undefined ? p.insurance_last4 : cur.insurance_last4);
  }

  /** Heights set by hand, oldest period first. */
  heights(patientId: number): { from: string; cm: number }[] {
    return this.db.prepare("SELECT from_date AS \"from\", height_cm AS cm FROM patient_height WHERE patient_id = ? ORDER BY from_date")
      .all(patientId) as unknown as { from: string; cm: number }[];
  }

  /** Set the height from a date on (an entry with the same date is replaced); cm null removes that entry. */
  setHeight(patientId: number, from: string, cm: number | null): void {
    if (cm === null) this.db.prepare("DELETE FROM patient_height WHERE patient_id = ? AND from_date = ?").run(patientId, from);
    else this.db.prepare("INSERT OR REPLACE INTO patient_height(patient_id, from_date, height_cm) VALUES (?, ?, ?)").run(patientId, from, cm);
  }

  /** Drugs set by hand as taken every day from a date: drug id → ISO date. */
  dailyFrom(patientId: number): Record<string, string> {
    const rows = this.db.prepare("SELECT drug_id, from_date FROM med_daily_from WHERE patient_id = ?").all(patientId) as { drug_id: string; from_date: string }[];
    return Object.fromEntries(rows.map((r) => [r.drug_id, r.from_date]));
  }

  /** Set (or with from null remove) the date from which a drug is taken every day. */
  setDailyFrom(patientId: number, drugId: string, from: string | null): void {
    if (from === null) this.db.prepare("DELETE FROM med_daily_from WHERE patient_id = ? AND drug_id = ?").run(patientId, drugId);
    else this.db.prepare("INSERT OR REPLACE INTO med_daily_from(patient_id, drug_id, from_date) VALUES (?, ?, ?)").run(patientId, drugId, from);
  }

  /** Colours of health groups set by hand: group id → alert | attention | ok. */
  panelStatus(patientId: number): Record<string, string> {
    const rows = this.db.prepare("SELECT panel, status FROM panel_status WHERE patient_id = ?").all(patientId) as { panel: string; status: string }[];
    return Object.fromEntries(rows.map((r) => [r.panel, r.status]));
  }

  /** Set (or with null remove) the colour of a health group for the patient. */
  setPanelStatus(patientId: number, panel: string, status: "alert" | "attention" | "ok" | null): void {
    if (status === null) this.db.prepare("DELETE FROM panel_status WHERE patient_id = ? AND panel = ?").run(patientId, panel);
    else this.db.prepare("INSERT OR REPLACE INTO panel_status(patient_id, panel, status) VALUES (?, ?, ?)").run(patientId, panel, status);
  }

  /** Complaints in the patient's own words, in the order written. */
  ownComplaints(patientId: number): { id: number; text: string; date: string }[] {
    return this.db.prepare("SELECT id, text, written_at AS date FROM patient_complaints WHERE patient_id = ? ORDER BY id")
      .all(patientId) as unknown as { id: number; text: string; date: string }[];
  }

  addOwnComplaint(patientId: number, text: string, date = new Date().toISOString().slice(0, 10)): number {
    const t = text.trim();
    if (!t) throw new ImportError("Пустая жалоба");
    return Number(this.db.prepare("INSERT INTO patient_complaints(patient_id, text, written_at) VALUES (?, ?, ?)").run(patientId, t, date).lastInsertRowid);
  }

  removeOwnComplaint(patientId: number, id: number): boolean {
    return this.db.prepare("DELETE FROM patient_complaints WHERE patient_id = ? AND id = ?").run(patientId, id).changes > 0;
  }

  /** Mark one lab value of the patient as low / high by hand (null removes the mark). False when there is no such value. */
  setLabFlag(patientId: number, valueId: number, flag: "low" | "high" | null): boolean {
    const r = this.db.prepare("UPDATE lab_values SET flag_by_hand = ? WHERE id = ? AND document_id IN (SELECT id FROM documents WHERE patient_id = ?)").run(flag, valueId, patientId);
    return Number(r.changes) > 0;
  }

  /** Lab values of the patient with a mark set by hand, or (with a text) the values whose analyte name contains it. */
  labValuesForFlag(patientId: number, text?: string): { id: number; doc_date: string; analyte: string; value_text: string; unit: string | null; ref_text: string | null; flag_by_hand: string | null }[] {
    const rows = this.db.prepare(
      `SELECT v.id, d.doc_date, v.analyte, v.value_text, v.unit, v.ref_text, v.flag_by_hand FROM lab_values v JOIN documents d ON d.id = v.document_id
       WHERE d.patient_id = ? ORDER BY d.doc_date, v.id`).all(patientId) as { id: number; doc_date: string; analyte: string; value_text: string; unit: string | null; ref_text: string | null; flag_by_hand: string | null }[];
    const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    return text ? rows.filter((r) => fold(r.analyte).includes(fold(text))) : rows.filter((r) => r.flag_by_hand);
  }

  /** How the patient really takes drugs, set by hand. */
  actualIntake(patientId: number): ActualIntake[] {
    const rows = this.db.prepare("SELECT drug_key, drug, dose, not_taking, note, history_note FROM med_actual WHERE patient_id = ? ORDER BY drug_key")
      .all(patientId) as { drug_key: string; drug: string; dose: string | null; not_taking: number; note: string | null; history_note: string | null }[];
    return rows.map((r) => ({ key: r.drug_key, drug: r.drug, dose: r.dose, not_taking: !!r.not_taking, note: r.note, history_note: r.history_note }));
  }

  /** Set how a drug is really taken; null removes the mark. history_note: only for the drug history (left out: kept as it was). */
  setActualIntake(patientId: number, drug: string, v: { dose: string | null; not_taking: boolean; note: string | null; history_note?: string | null } | null): void {
    const key = intakeKey(drug);
    if (!key) throw new ImportError("Укажите название препарата");
    if (v === null) this.db.prepare("DELETE FROM med_actual WHERE patient_id = ? AND drug_key = ?").run(patientId, key);
    else {
      const kept = v.history_note !== undefined ? v.history_note
        : ((this.db.prepare("SELECT history_note FROM med_actual WHERE patient_id = ? AND drug_key = ?").get(patientId, key) as { history_note: string | null } | undefined)?.history_note ?? null);
      this.db.prepare("INSERT OR REPLACE INTO med_actual(patient_id, drug_key, drug, dose, not_taking, note, history_note) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(patientId, key, drug.trim(), v.dose, v.not_taking ? 1 : 0, v.note, kept);
    }
  }

  /** Lines hidden by hand from the «Анамнез» / «Диагнозы» / «Жалобы» blocks. */
  hiddenHistory(patientId: number): { section: string; quote: string }[] {
    return this.db.prepare("SELECT section, quote FROM history_hidden WHERE patient_id = ? ORDER BY section, quote")
      .all(patientId) as unknown as { section: string; quote: string }[];
  }

  /** Hide (or show again) one line of the «Анамнез» (section anamnesis), «Диагнозы» (diagnosis) or «Жалобы» (complaint) block. */
  setHistoryHidden(patientId: number, section: "anamnesis" | "diagnosis" | "complaint", quote: string, hidden: boolean): void {
    if (!hidden) this.db.prepare("DELETE FROM history_hidden WHERE patient_id = ? AND section = ? AND quote = ?").run(patientId, section, quote);
    else this.db.prepare("INSERT OR IGNORE INTO history_hidden(patient_id, section, quote) VALUES (?, ?, ?)").run(patientId, section, quote);
  }

  clearHeights(patientId: number): void {
    this.db.prepare("DELETE FROM patient_height WHERE patient_id = ?").run(patientId);
  }

  private resolvePatient(name: string | null, birth: string | null, opts: ImportOptions): { id: number; created: boolean } {
    const doc = { file: "документ", patient_name: name, birth_date: birth };
    if (opts.patientId !== undefined) {
      const p = this.getPatient(opts.patientId);
      if (!p) throw new ImportError(`Пациента с id ${opts.patientId} нет в базе`);
      const problems = checkSamePatient([{ file: "база", patient_name: p.full_name, birth_date: p.birth_date }, doc]).filter((c) => c.level === "error");
      if (problems.length > 0 && !opts.force) {
        throw new ImportError(`${problems.map((c) => c.message).join("; ")}. Если это точно тот же человек, добавьте --force.`);
      }
      return { id: p.id, created: false };
    }
    if (!name) {
      throw new ImportError("В документе нет имени пациента. Укажите пациента явно: --patient <id> (список: npm run db -- patients).");
    }
    const matches = this.listPatients().filter(
      (p) => checkSamePatient([{ file: "a", patient_name: p.full_name, birth_date: null }, { file: "b", patient_name: name, birth_date: null }]).length === 0,
    );
    if (matches.length > 1) {
      throw new ImportError(`Имя «${name}» подходит нескольким пациентам (${matches.map((p) => `${p.id}: ${p.full_name}`).join(", ")}). Укажите --patient <id>.`);
    }
    if (matches.length === 1) {
      const p = matches[0];
      const bd = checkSamePatient([{ file: "база", patient_name: p.full_name, birth_date: p.birth_date }, doc]).filter((c) => c.id === "birthdate-mismatch");
      if (bd.length > 0 && !opts.force) throw new ImportError(`${bd[0].message}. Это другой человек с тем же именем? Укажите --patient или --force.`);
      if (!p.birth_date && birth) this.db.prepare("UPDATE patients SET birth_date = ? WHERE id = ?").run(birth, p.id);
      return { id: p.id, created: false };
    }
    const r = this.db
      .prepare("INSERT INTO patients(full_name, birth_date, created_at) VALUES (?, ?, ?)")
      .run(name.trim(), birth, new Date().toISOString());
    return { id: Number(r.lastInsertRowid), created: true };
  }

  // ----- import -----

  /** Import a confirmed.json (parsed) saved from a review report. */
  importConfirmed(input: unknown, opts: ImportOptions = {}): ImportResult {
    const obj = input as Record<string, unknown>;
    if (obj && Array.isArray(obj.rows)) return this.importLab(LabFile.parse(input), opts);
    if (obj && Array.isArray(obj.items)) return this.importConclusion(ConclusionFile.parse(input), opts);
    throw new ImportError("Это не файл подтверждённых данных health-kite (нет rows или items)");
  }

  private docDate(raw: string | null | undefined, opts: ImportOptions): string {
    const d = parseDocDate(opts.date) ?? parseDocDate(raw);
    if (!d) throw new ImportError(`Не удалось понять дату документа («${raw ?? "нет"}»). Укажите её: --date ДД.ММ.ГГГГ`);
    return d;
  }

  private hash(parts: unknown): string {
    return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  }

  private insertDocument(patientId: number, f: {
    doc_type: string; doc_date: string; raw: string | null | undefined; file?: string | null; institution?: string | null;
    doctor_specialty?: string | null; doctor_name?: string | null; study_type?: string | null; confirmed_at?: string | null; hash: string;
  }): number {
    const dup = this.db.prepare("SELECT id, doc_date FROM documents WHERE content_hash = ?").get(f.hash) as { id: number; doc_date: string } | undefined;
    if (dup) throw new ImportError(`Этот документ уже есть в базе (id ${dup.id}, ${dup.doc_date})`);
    const r = this.db
      .prepare(
        `INSERT INTO documents(patient_id, doc_type, doc_date, doc_date_raw, source_file, institution, doctor_specialty, doctor_name, study_type, content_hash, confirmed_at, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(patientId, f.doc_type, f.doc_date, f.raw ?? null, f.file ?? null, f.institution ?? null, f.doctor_specialty ?? null,
        f.doctor_name ?? null, f.study_type ?? null, f.hash, f.confirmed_at ?? null, new Date().toISOString());
    return Number(r.lastInsertRowid);
  }

  private importLab(f: z.infer<typeof LabFile>, opts: ImportOptions): ImportResult {
    if (f.rows.length === 0) throw new ImportError("В файле нет подтверждённых строк");
    const date = this.docDate(f.sample_date, opts);
    return this.tx(() => {
      const p = this.resolvePatient(f.patient_name ?? null, f.birth_date ?? null, opts);
      const hash = this.hash(["lab", p.id, date, f.rows.map((r) => [r.analyte, r.value_text, r.unit ?? null])]);
      const docId = this.insertDocument(p.id, { doc_type: "lab_results", doc_date: date, raw: f.sample_date, file: f.file, institution: f.lab_name, confirmed_at: f.confirmed_at, hash });
      const ins = this.db.prepare(
        `INSERT INTO lab_values(document_id, analyte, analyte_id, value, value_text, comparator, unit, unit_norm, ref_text, ref_low, ref_high, flag, edited_by_user)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of f.rows) {
        // value_text is the source of truth (the user may have corrected it); everything else is derived again here.
        const num = parseLabNumber(r.value_text);
        const range = parseRange(r.ref_text);
        ins.run(docId, r.analyte, findAnalyte(r.analyte, r.unit)?.id ?? null, num?.value ?? null, r.value_text, num?.comparator ?? null,
          r.unit ?? null, normalizeUnit(r.unit), r.ref_text ?? null, range?.low ?? null, range?.high ?? null,
          r.flag_printed ?? null, r.edited_by_user ? 1 : 0);
      }
      return { documentId: docId, patientId: p.id, createdPatient: p.created, docType: "lab_results", docDate: date, count: f.rows.length };
    });
  }

  private importConclusion(f: z.infer<typeof ConclusionFile>, opts: ImportOptions): ImportResult {
    if (f.items.length === 0) throw new ImportError("В файле нет подтверждённых пунктов");
    const date = this.docDate(f.document_date, opts);
    return this.tx(() => {
      const p = this.resolvePatient(f.patient_name ?? null, f.birth_date ?? null, opts);
      const hash = this.hash([f.doc_type, p.id, date, f.items.map((i) => [i.section, i.quote])]);
      const docId = this.insertDocument(p.id, {
        doc_type: f.doc_type, doc_date: date, raw: f.document_date, file: f.file, institution: f.institution,
        doctor_specialty: f.doctor_specialty, doctor_name: f.doctor_name, study_type: f.study_type, confirmed_at: f.confirmed_at, hash,
      });
      const ins = this.db.prepare(
        "INSERT INTO conclusion_items(document_id, section, quote, icd10, drug, dose, page, edited_by_user) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const i of f.items) {
        ins.run(docId, i.section, i.quote, i.icd10?.trim().toUpperCase() ?? null, i.drug ?? null, i.dose ?? null, i.page ?? null, i.edited_by_user ? 1 : 0);
      }
      return { documentId: docId, patientId: p.id, createdPatient: p.created, docType: f.doc_type, docDate: date, count: f.items.length };
    });
  }

  /**
   * Recomputes catalog ids and normalized units of stored lab values with the current catalog
   * (it grows: new languages, aliases, units). The confirmed values themselves are not touched.
   * Returns how many rows changed.
   */
  reindex(): number {
    const rows = this.db.prepare("SELECT id, analyte, unit, analyte_id, unit_norm FROM lab_values").all() as {
      id: number; analyte: string; unit: string | null; analyte_id: string | null; unit_norm: string | null;
    }[];
    const upd = this.db.prepare("UPDATE lab_values SET analyte_id = ?, unit_norm = ? WHERE id = ?");
    let changed = 0;
    this.tx(() => {
      for (const r of rows) {
        const id = findAnalyte(r.analyte, r.unit)?.id ?? null;
        const unit = normalizeUnit(r.unit);
        if (id !== r.analyte_id || unit !== r.unit_norm) {
          upd.run(id, unit, r.id);
          changed++;
        }
      }
    });
    return changed;
  }

  /** What a person confirmed in one document: lab rows (name + value) and conclusion quotes. */
  confirmedContent(id: number): { rows: { analyte: string; value_text: string }[]; quotes: string[] } {
    return {
      rows: this.db.prepare("SELECT analyte, value_text FROM lab_values WHERE document_id = ?").all(id) as { analyte: string; value_text: string }[],
      quotes: (this.db.prepare("SELECT quote FROM conclusion_items WHERE document_id = ?").all(id) as { quote: string }[]).map((r) => r.quote),
    };
  }

  deleteDocument(id: number): boolean {
    return this.db.prepare("DELETE FROM documents WHERE id = ?").run(id).changes > 0;
  }

  // ----- queries for the overall picture -----

  listDocuments(patientId: number): { id: number; doc_type: string; doc_date: string; institution: string | null; doctor_specialty: string | null; study_type: string | null; confirmed_at: string | null; count: number }[] {
    return this.db
      .prepare(
        `SELECT d.id, d.doc_type, d.doc_date, d.institution, d.doctor_specialty, d.study_type, d.confirmed_at,
                (SELECT COUNT(*) FROM lab_values v WHERE v.document_id = d.id) + (SELECT COUNT(*) FROM conclusion_items c WHERE c.document_id = d.id) AS count
         FROM documents d WHERE d.patient_id = ? ORDER BY d.doc_date, d.id`,
      )
      .all(patientId) as never;
  }

  /** One analyte over time. Points in different units are kept apart (no silent conversion). */
  series(patientId: number, analyteId: string): SeriesPoint[] {
    return this.db
      .prepare(
        `SELECT d.doc_date, v.value, v.value_text, v.comparator, v.unit, v.unit_norm, v.ref_low, v.ref_high, v.flag, d.id AS document_id
         FROM lab_values v JOIN documents d ON d.id = v.document_id
         WHERE d.patient_id = ? AND v.analyte_id = ? ORDER BY d.doc_date, d.id`,
      )
      .all(patientId, analyteId) as never;
  }

  /** Every analyte the patient has, with its latest value. */
  analytesOverview(patientId: number): AnalyteSummary[] {
    const rows = this.db
      .prepare(
        `SELECT v.analyte_id, v.analyte, v.unit_norm, v.value, v.value_text, v.ref_low, v.ref_high, d.doc_date
         FROM lab_values v JOIN documents d ON d.id = v.document_id
         WHERE d.patient_id = ? ORDER BY d.doc_date, d.id`,
      )
      .all(patientId) as unknown as { analyte_id: string | null; analyte: string; unit_norm: string | null; value: number | null; value_text: string; ref_low: number | null; ref_high: number | null; doc_date: string }[];
    const groups = new Map<string, AnalyteSummary>();
    for (const r of rows) {
      const key = `${r.analyte_id ?? r.analyte.toLowerCase()}|${r.unit_norm ?? ""}`;
      const g = groups.get(key);
      const out = r.value !== null && ((r.ref_high !== null && r.value > r.ref_high) || (r.ref_low !== null && r.value < r.ref_low));
      if (!g) {
        groups.set(key, {
          analyte_id: r.analyte_id, analyte: r.analyte, unit_norm: r.unit_norm, count: 1, first_date: r.doc_date, last_date: r.doc_date,
          last_value: r.value, last_value_text: r.value_text, last_ref_low: r.ref_low, last_ref_high: r.ref_high, out_of_range: out,
        });
      } else {
        Object.assign(g, {
          count: g.count + 1, last_date: r.doc_date, last_value: r.value, last_value_text: r.value_text,
          last_ref_low: r.ref_low, last_ref_high: r.ref_high, out_of_range: out,
        });
      }
    }
    return [...groups.values()];
  }

  // ----- reviews -----

  saveReview(patientId: number, review: { created_at: string; model: string; data_hash: string }): number {
    const r = this.db
      .prepare("INSERT INTO reviews(patient_id, created_at, model, data_hash, body) VALUES (?, ?, ?, ?, ?)")
      .run(patientId, review.created_at, review.model, review.data_hash, JSON.stringify(review));
    return Number(r.lastInsertRowid);
  }

  latestReview<T = unknown>(patientId: number): T | null {
    const r = this.db.prepare("SELECT body FROM reviews WHERE patient_id = ? ORDER BY id DESC LIMIT 1").get(patientId) as { body: string } | undefined;
    return r ? (JSON.parse(r.body) as T) : null;
  }

  saveResearch(patientId: number, r: { created_at: string; data_hash: string }): number {
    const res = this.db
      .prepare("INSERT INTO research(patient_id, created_at, data_hash, body) VALUES (?, ?, ?, ?)")
      .run(patientId, r.created_at, r.data_hash, JSON.stringify(r));
    return Number(res.lastInsertRowid);
  }

  latestResearch<T = unknown>(patientId: number): T | null {
    const r = this.db.prepare("SELECT body FROM research WHERE patient_id = ? ORDER BY id DESC LIMIT 1").get(patientId) as { body: string } | undefined;
    return r ? (JSON.parse(r.body) as T) : null;
  }

  /** Every lab value of the patient with its document, in date order. */
  allLabValues(patientId: number): (SeriesPoint & { analyte: string; analyte_id: string | null; ref_text: string | null; institution: string | null })[] {
    return this.db
      .prepare(
        `SELECT d.doc_date, v.analyte, v.analyte_id, v.value, v.value_text, v.comparator, v.unit, v.unit_norm,
                v.ref_text, v.ref_low, v.ref_high, v.flag, v.flag_by_hand, d.id AS document_id, d.institution
         FROM lab_values v JOIN documents d ON d.id = v.document_id
         WHERE d.patient_id = ? ORDER BY d.doc_date, d.id, v.id`,
      )
      .all(patientId) as never;
  }

  /** Saves translations of quotes (quote → text) for a language; an existing one is replaced. Returns how many. */
  setTranslations(lang: string, map: Record<string, string>): number {
    const ins = this.db.prepare("INSERT OR REPLACE INTO translations(lang, quote, text) VALUES (?, ?, ?)");
    let n = 0;
    this.tx(() => {
      for (const [q, t] of Object.entries(map)) {
        if (q.trim() && t.trim()) { ins.run(lang, q, t); n++; }
      }
    });
    return n;
  }

  translations(lang: string): Record<string, string> {
    const rows = this.db.prepare("SELECT quote, text FROM translations WHERE lang = ?").all(lang) as { quote: string; text: string }[];
    return Object.fromEntries(rows.map((r) => [r.quote, r.text]));
  }

  /** Statements from conclusions, optionally of some sections only, in date order. */
  items(patientId: number, sections?: string[]): ItemRow[] {
    const filter = sections?.length ? `AND c.section IN (${sections.map(() => "?").join(",")})` : "";
    return this.db
      .prepare(
        `SELECT d.doc_date, d.doc_type, d.doctor_specialty, d.doctor_name, d.institution, d.study_type, c.section, c.quote, c.icd10, c.drug, c.dose, d.id AS document_id
         FROM conclusion_items c JOIN documents d ON d.id = c.document_id
         WHERE d.patient_id = ? ${filter} ORDER BY d.doc_date, d.id, c.id`,
      )
      .all(patientId, ...(sections ?? [])) as never;
  }
}

export function openStore(path: string): Store {
  return new Store(path);
}
