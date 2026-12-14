import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ImportError, openStore, parseDocDate } from "../src/store.js";
import { buildDashboardData } from "../src/dashboard.js";

const lab = (o: Record<string, unknown> = {}) => ({
  file: "analiz.jpg",
  patient_name: "Іваненко Марія Петрівна",
  birth_date: "01.02.1980",
  lab_name: "Лаб",
  sample_date: "12.11.2026",
  confirmed_at: "2026-11-13T10:00:00Z",
  rows: [
    { analyte: "Гемоглобин", value_text: "135", unit: "г/л", ref_text: "120 - 160", flag_printed: "none" },
    { analyte: "Глюкоза", value_text: "6,4", unit: "ммоль/л", ref_text: "3,3 - 5,5", flag_printed: "high" },
  ],
  ...o,
});

const concl = (o: Record<string, unknown> = {}) => ({
  file: "visnovok.jpg",
  doc_type: "doctor_conclusion",
  patient_name: "Іваненко Марія Петрівна",
  birth_date: null,
  document_date: "20.11.2026",
  doctor_specialty: "кардіолог",
  items: [
    { section: "diagnosis", quote: "Гіпертонічна хвороба II стадії", icd10: "i11.9", drug: null, dose: null, page: 1 },
    { section: "medication", quote: "Бісопролол 5 мг 1 раз на добу вранці", icd10: null, drug: "Бісопролол", dose: "5 мг 1 раз на добу", page: 1 },
  ],
  ...o,
});

describe("dates", () => {
  it("parses dates as printed on forms", () => {
    expect(parseDocDate("12.11.2026")).toBe("2026-11-12");
    expect(parseDocDate("Дата: 3/4/26")).toBe("2026-04-03");
    expect(parseDocDate("2026-11-12")).toBe("2026-11-12");
    expect(parseDocDate("31.02.2026")).toBeNull();
    expect(parseDocDate("вчера")).toBeNull();
  });
});

describe("store", () => {
  it("imports lab results and builds a series over time", () => {
    const s = openStore(":memory:");
    const r1 = s.importConfirmed(lab());
    expect(r1.createdPatient).toBe(true);
    // Later test, name written differently: same person.
    const r2 = s.importConfirmed(lab({ patient_name: "ІВАНЕНКО М. П.", sample_date: "15.05.2027", rows: [
      { analyte: "Гемоглобін (HGB)", value_text: "118", unit: "г/л", ref_text: "120 - 160", flag_printed: "low" },
    ] }));
    expect(r2.patientId).toBe(r1.patientId);
    expect(r2.createdPatient).toBe(false);

    const hgb = s.series(r1.patientId, "hgb");
    expect(hgb.map((p) => [p.doc_date, p.value])).toEqual([["2026-11-12", 135], ["2027-05-15", 118]]);
    const ov = s.analytesOverview(r1.patientId);
    expect(ov.find((a) => a.analyte_id === "hgb")).toMatchObject({ count: 2, last_value: 118, out_of_range: true });
    expect(ov.find((a) => a.analyte_id === "glucose")).toMatchObject({ last_value: 6.4, out_of_range: true });
  });

  it("never imports the same document twice", () => {
    const s = openStore(":memory:");
    s.importConfirmed(lab());
    expect(() => s.importConfirmed(lab())).toThrow(/уже есть в базе/);
  });

  it("keeps the value the user corrected, not the original number", () => {
    const s = openStore(":memory:");
    const r = s.importConfirmed(lab({ rows: [{ analyte: "Гемоглобин", value_text: "135", value: 153, unit: "г/л", ref_text: null, edited_by_user: true }] }));
    expect(s.series(r.patientId, "hgb")[0].value).toBe(135);
  });

  it("refuses a document of a different person, unless forced", () => {
    const s = openStore(":memory:");
    const r = s.importConfirmed(lab());
    expect(() => s.importConfirmed(lab({ birth_date: "05.06.1990", sample_date: "01.01.2027" }))).toThrow(/даты рождения/);
    expect(() => s.importConfirmed(lab({ patient_name: "Петренко Олена", sample_date: "01.01.2027" }), { patientId: r.patientId })).toThrow(ImportError);
    const forced = s.importConfirmed(lab({ patient_name: "Петренко Олена", sample_date: "01.01.2027" }), { patientId: r.patientId, force: true });
    expect(forced.patientId).toBe(r.patientId);
  });

  it("creates a separate patient for a different name", () => {
    const s = openStore(":memory:");
    s.importConfirmed(lab());
    const r = s.importConfirmed(lab({ patient_name: "Петренко Олена", sample_date: "01.01.2027" }));
    expect(r.createdPatient).toBe(true);
    expect(s.listPatients()).toHaveLength(2);
  });

  it("needs a patient and a date when the document has none", () => {
    const s = openStore(":memory:");
    const first = s.importConfirmed(lab());
    expect(() => s.importConfirmed(lab({ patient_name: null, sample_date: "01.01.2027" }))).toThrow(/нет имени пациента/);
    expect(() => s.importConfirmed(lab({ sample_date: null }))).toThrow(/--date/);
    const ok = s.importConfirmed(lab({ patient_name: null, sample_date: null }), { patientId: first.patientId, date: "02.02.2027" });
    expect(ok.docDate).toBe("2027-02-02");
  });

  it("imports conclusions and lists diagnoses and medications", () => {
    const s = openStore(":memory:");
    const r = s.importConfirmed(concl());
    const dx = s.items(r.patientId, ["diagnosis"]);
    expect(dx[0]).toMatchObject({ doc_date: "2026-11-20", quote: "Гіпертонічна хвороба II стадії", icd10: "I11.9" });
    expect(s.items(r.patientId, ["medication"])[0].drug).toBe("Бісопролол");
  });

  it("deletes a document with all its data", () => {
    const s = openStore(":memory:");
    const r = s.importConfirmed(lab());
    expect(s.deleteDocument(r.documentId)).toBe(true);
    expect(s.series(r.patientId, "hgb")).toEqual([]);
  });

  it("rejects files that are not confirmed data", () => {
    const s = openStore(":memory:");
    expect(() => s.importConfirmed({ hello: 1 })).toThrow(ImportError);
    expect(() => s.importConfirmed({ rows: [{ analyte: 5 }] })).toThrow();
  });
});

describe("db command line", () => {
  it("imports files and prints the overview and a series", async () => {
    const dir = await mkdtemp(join(tmpdir(), "health-kite-db-"));
    const db = join(dir, "t.db");
    await writeFile(join(dir, "a.json"), JSON.stringify(lab()));
    await writeFile(join(dir, "b.json"), JSON.stringify(concl()));
    const run = (...a: string[]) =>
      execFileSync(process.execPath, ["--import", "tsx", "src/db-cli.ts", ...a, "--db", db], { encoding: "utf8" });
    expect(run("import", join(dir, "a.json"), join(dir, "b.json"))).toMatch(/пациент 1: Іваненко Марія Петрівна \(новый\)/);
    const ov = run("overview");
    expect(ov).toContain("Гемоглобин");
    expect(ov).toContain("Гіпертонічна хвороба II стадії");
    expect(ov).toContain("Бісопролол");
    expect(run("series", "Глюкоза")).toMatch(/! 2026-11-12\s+6,4/);
  }, 60_000);
});

describe("drug taken every day from a date (set by hand)", () => {
  it("is stored per drug, reaches the dashboard data and can be removed", async () => {
    const { buildDashboardData } = await import("../src/dashboard.js");
    const s = openStore(":memory:");
    const r = s.importConfirmed(lab());
    s.setDailyFrom(r.patientId, "statin", "2024-05-06");
    expect(s.dailyFrom(r.patientId)).toEqual({ statin: "2024-05-06" });
    expect(buildDashboardData(s, r.patientId).daily_from).toEqual({ statin: "2024-05-06" });
    s.setDailyFrom(r.patientId, "statin", null);
    expect(s.dailyFrom(r.patientId)).toEqual({});
  });
});

describe("how a drug is really taken, set by hand", () => {
  it("is stored per drug by its first word without accents, replaced and removed", () => {
    const s = openStore(":memory:");
    const r = s.importConfirmed(lab());
    s.setActualIntake(r.patientId, "Pregabalin", { dose: "75mg 0-0-1", not_taking: false, note: null });
    s.setActualIntake(r.patientId, "Magnosolv sáčky", { dose: null, not_taking: true, note: "бросила" });
    expect(s.actualIntake(r.patientId).map((a) => [a.key, a.dose, a.not_taking])).toEqual([["magnosolv", null, true], ["pregabalin", "75mg 0-0-1", false]]);
    // a note for the drug history only: kept when the dose is set again without it
    s.setActualIntake(r.patientId, "Pregabalin", { dose: "75mg 0-0-1", not_taking: false, note: null, history_note: "дозу 2-0-3 не перенесла" });
    s.setActualIntake(r.patientId, "Pregabalin", { dose: "75mg 0-0-1", not_taking: false, note: null });
    expect(s.actualIntake(r.patientId).find((a) => a.key === "pregabalin")?.history_note).toBe("дозу 2-0-3 не перенесла");
    s.setActualIntake(r.patientId, "pregabalin", null);
    expect(s.actualIntake(r.patientId).map((a) => a.key)).toEqual(["magnosolv"]);
  });
});

describe("lines hidden by hand from the anamnesis and diagnoses blocks", () => {
  it("leaves them out of those blocks only, and can show them again", () => {
    const s = openStore(":memory:");
    s.importConfirmed(concl({ items: [
      { section: "anamnesis", quote: "Ci hepatis.", icd10: null, drug: null, dose: null, page: 1 },
      { section: "anamnesis", quote: "Operace 0", icd10: null, drug: null, dose: null, page: 1 },
      { section: "diagnosis", quote: "Ci hepatis.", icd10: null, drug: null, dose: null, page: 1 },
    ] }));
    s.setHistoryHidden(1, "anamnesis", "Ci hepatis.", true);
    const d = buildDashboardData(s, 1);
    const lines = (e: typeof d.history.anamnesis) => e.flatMap((x) => x.lines.map((l) => l.text));
    expect(lines(d.history.anamnesis)).toEqual(["Operace 0"]);
    expect(lines(d.history.diagnoses)).toEqual(["Ci hepatis."]); // only the section asked for
    expect(d.items.map((i) => i.quote)).toContain("Ci hepatis."); // the timeline keeps it
    s.setHistoryHidden(1, "anamnesis", "Ci hepatis.", false);
    expect(lines(buildDashboardData(s, 1).history.anamnesis)).toContain("Ci hepatis.");
  });

  it("hides a complaint too", () => {
    const s = openStore(":memory:");
    s.importConfirmed(concl({ items: [
      { section: "complaint", quote: "Subj.: potíže neg.", icd10: null, drug: null, dose: null, page: 1 },
      { section: "complaint", quote: "Bolest zad", icd10: null, drug: null, dose: null, page: 1 },
    ] }));
    s.setHistoryHidden(1, "complaint", "Subj.: potíže neg.", true);
    const d = buildDashboardData(s, 1);
    expect(d.history.complaints.flatMap((x) => x.lines.map((l) => l.text))).toEqual(["Bolest zad"]);
    expect(d.items.map((i) => i.quote)).toContain("Subj.: potíže neg."); // the timeline keeps it
  });

  it("widens the table of an older base, keeping its rows", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const path = join(mkdtempSync(join(tmpdir(), "hk-")), "old.db");
    const s = openStore(path);
    s.importConfirmed(concl({ items: [{ section: "anamnesis", quote: "Ci hepatis.", icd10: null, drug: null, dose: null, page: 1 }] }));
    s.setHistoryHidden(1, "anamnesis", "Ci hepatis.", true);
    s.close();
    const raw = new DatabaseSync(path); // make it look like a base from before complaints could be hidden
    raw.exec(`ALTER TABLE history_hidden RENAME TO h; CREATE TABLE history_hidden (patient_id INTEGER NOT NULL, section TEXT NOT NULL CHECK (section IN ('anamnesis','diagnosis')), quote TEXT NOT NULL, PRIMARY KEY (patient_id, section, quote)); INSERT INTO history_hidden SELECT * FROM h; DROP TABLE h;`);
    raw.close();
    const s2 = openStore(path);
    expect(s2.hiddenHistory(1)).toEqual([{ section: "anamnesis", quote: "Ci hepatis." }]);
    s2.setHistoryHidden(1, "complaint", "x", true);
    expect(s2.hiddenHistory(1).length).toBe(2);
    s2.close();
  });
});

describe("complaints block", () => {
  it("collects the complaints of every conclusion into one list, each once", () => {
    const s = openStore(":memory:");
    s.importConfirmed(concl({ items: [
      { section: "complaint", quote: "Pac. s bolestí P i L kolena.", icd10: null, drug: null, dose: null, page: 1 },
      { section: "complaint", quote: "Asi rok necitlivost plosek.", icd10: null, drug: null, dose: null, page: 1 },
      { section: "anamnesis", quote: "Operace 0", icd10: null, drug: null, dose: null, page: 1 },
    ] }));
    const d = buildDashboardData(s, 1);
    expect(d.history.complaints.flatMap((x) => x.lines.map((l) => l.text)).sort()).toEqual(["Asi rok necitlivost plosek.", "Pac. s bolestí P i L kolena."]);
    expect(d.history.anamnesis.flatMap((x) => x.lines.map((l) => l.text))).toEqual(["Operace 0"]);
  });
});

describe("complaints in the patient's own words", () => {
  it("are stored by hand in order, reach the dashboard data and can be removed", () => {
    const s = openStore(":memory:");
    const r = s.importConfirmed(lab());
    const a = s.addOwnComplaint(r.patientId, " Боль в спине ", "2026-12-13");
    s.addOwnComplaint(r.patientId, "Онемение ног", "2026-12-13");
    expect(buildDashboardData(s, r.patientId).own_complaints.map((c) => c.text)).toEqual(["Боль в спине", "Онемение ног"]);
    expect(s.removeOwnComplaint(r.patientId, a)).toBe(true);
    expect(s.ownComplaints(r.patientId).map((c) => c.text)).toEqual(["Онемение ног"]);
  });
});

describe("colour of a health group set by hand", () => {
  it("changes only the status of that group for that patient, and can be removed", () => {
    const s = openStore(":memory:");
    const r = s.importConfirmed(lab());
    const before = buildDashboardData(s, r.patientId).panels.find((p) => p.status !== "nodata")!;
    s.setPanelStatus(r.patientId, before.id, "attention");
    const after = buildDashboardData(s, r.patientId);
    expect(after.panels.find((p) => p.id === before.id)).toMatchObject({ status: "attention", status_by_hand: true, findings: before.findings });
    expect(after.cs.panels.find((p) => p.id === before.id)!.status).toBe("attention");
    s.setPanelStatus(r.patientId, before.id, null);
    expect(buildDashboardData(s, r.patientId).panels.find((p) => p.id === before.id)!.status).toBe(before.status);
  });
});

describe("lab value marked low / high by hand", () => {
  it("colours a value without a printed norm and says it was set by hand", () => {
    const s = openStore(":memory:");
    const r = s.importConfirmed(lab({ rows: [{ analyte: "TSH", value_text: "0,19", unit: null, ref_text: null, flag_printed: "none" }] }));
    const point = () => buildDashboardData(s, r.patientId).series.flatMap((x) => x.points)[0];
    expect(point().out).toBeNull(); // no norm: nothing to compare with
    const [v] = s.labValuesForFlag(r.patientId, "tsh");
    expect(s.setLabFlag(r.patientId, v.id, "low")).toBe(true);
    expect(point()).toMatchObject({ out: "low", text: "0,19" });
    expect(point().printed).toContain("вручную");
    expect(s.setLabFlag(r.patientId + 1, v.id, "high")).toBe(false); // another patient's value is not touched
    s.setLabFlag(r.patientId, v.id, null);
    expect(point().out).toBeNull();
  });
});
