import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMultiApp, loadPatients, type PatientEntry } from "../src/app.js";
import { openStore } from "../src/store.js";

// Two patients, each with her own folder of recognized documents and her own database.
const dir = mkdtempSync(join(tmpdir(), "health-kite-patients-"));
function patient(number: string, withData: boolean): PatientEntry {
  const results = join(dir, number, "results");
  const id = "lab-" + number;
  mkdirSync(join(results, id), { recursive: true });
  writeFileSync(join(results, id, `${id}.json`), JSON.stringify({
    kind: "lab", file: "a.jpg", patient_name: "Test Pacientka", birth_date: null, lab_name: "Lab", sample_date: "16.01.2023",
    rows: [{ analyte: "B_Hemoglobin", value_text: "137", unit: "g/l", ref_text: "120 - 160", flag_printed: "none", status: "needs_review", checks: [] }],
  }));
  writeFileSync(join(results, id, `${id}.html`), `<!DOCTYPE html><html><head></head><body><button id="save">Сохранить подтверждённые (JSON)</button></body></html>`);
  const db = join(dir, number, "health-kite.db");
  if (withData) {
    const s = openStore(db);
    s.importConfirmed({ patient_name: "Test Pacientka", birth_date: "02.03.1960", sample_date: "06.10.2026", lab_name: "Lab",
      rows: [{ analyte: "B_HbA1c", value_text: "47", unit: "mmol/mol", ref_text: "20-42" }] });
    s.setProfile(1, { sex: "female", insurance_last4: number });
    s.close();
  }
  return { number, results, db };
}
const patients = [patient("2222", true), patient("1111", false)];
const server = createMultiApp(patients);
let base = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("home page with patients by number", () => {
  it("lists patients by number, sorted, without names", async () => {
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain("№ 1111");
    expect(html).toContain("№ 2222");
    expect(html.indexOf("№ 1111")).toBeLessThan(html.indexOf("№ 2222"));
    expect(html).toContain('href="/p/2222/"');
    expect(html).toContain("Пациентка, ");
    expect(html).toContain("ждут проверки: 1");
    expect(html).not.toMatch(/Pacientka|1960/);
  });

  it("opens each patient's own documents and overview under /p/<number>/", async () => {
    const docs = await (await fetch(`${base}/p/2222/documents`)).text();
    expect(docs).toContain('href="/p/2222/review/lab-2222"');
    expect(docs).not.toContain("lab-1111");
    expect(docs).toContain("№ 2222");
    expect(docs).toContain("← Все пациенты");
    const review = await (await fetch(`${base}/p/2222/review/lab-2222`)).text();
    expect(review).toContain('"/p/2222" + "/api/confirm/"');
    const overview = await (await fetch(`${base}/p/2222/`)).text();
    expect(overview).toContain("← Все пациенты");
    expect(overview).toContain('href="/p/2222/documents"');
    expect(overview).toContain("Пациентка № 2222");
  });

  it("answers 404 for an unknown number and redirects a bare /p/<number>", async () => {
    expect((await fetch(`${base}/p/9999/`)).status).toBe(404);
    const r = await fetch(`${base}/p/2222`, { redirect: "manual" });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/p/2222/");
  });

  it("rejects a patients file with a bad or repeated number", () => {
    const f2 = join(dir, "patients-bad-pw.json");
    writeFileSync(f2, JSON.stringify([{ number: "1", results: "x", db: "y", password: "secret" }]));
    expect(() => loadPatients(f2)).toThrow(/пароль/);
    const f = join(dir, "patients.json");
    writeFileSync(f, JSON.stringify([{ number: "41a6", results: "x", db: "y" }]));
    expect(() => loadPatients(f)).toThrow(/цифр/);
    writeFileSync(f, JSON.stringify([{ number: "1", results: "x", db: "y" }, { number: "1", results: "x", db: "z" }]));
    expect(() => loadPatients(f)).toThrow(/дважды/);
  });
});
