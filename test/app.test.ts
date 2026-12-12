import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { openStore } from "../src/store.js";

const row = (analyte: string, value_text: string, status: string) => ({
  analyte, value_text, unit: "g/l", ref_text: "120 - 160", flag_printed: "none", status, checks: [],
});

function fakeResult(dir: string, id: string, result: unknown) {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, `${id}.json`), JSON.stringify(result));
  writeFileSync(join(dir, id, `${id}.html`), `<!DOCTYPE html><html><head><title>r</title></head><body><button id="save">Сохранить подтверждённые (JSON)</button></body></html>`);
}

let base = "";
let dbPath = "";
const server = (() => {
  const dir = mkdtempSync(join(tmpdir(), "health-kite-app-"));
  const results = join(dir, "results");
  fakeResult(results, "green-lab", {
    kind: "lab", file: "a.pdf", patient_name: "Kovaljova Galina", birth_date: null, lab_name: "Lab A", sample_date: "01.02.2025",
    rows: [row("Hemoglobin", "130", "confirmed")],
  });
  fakeResult(results, "yellow-lab", {
    kind: "lab", file: "b.pdf", patient_name: "KOVALIOVA HALYNA", birth_date: "7.4.1981", lab_name: "Lab B", sample_date: "01.03.2025",
    rows: [row("Hemoglobin", "116", "needs_review"), row("Glukóza", "4,1", "confirmed")],
  });
  fakeResult(results, "concl", {
    kind: "conclusion", file: "c.pdf", classification: { doc_type: "doctor_conclusion" }, patient_name: "Kovaljova Galina", birth_date: null,
    document_date: "05.03.2025", doctor_specialty: "praktický lékař", items: [{ section: "diagnosis", quote: "Anemie", status: "confirmed", checks: [] }],
  });
  dbPath = join(dir, "data", "health-kite.db");
  return createApp({ resultsDir: results, dbPath, statePath: join(dir, "data", "review-state.json") });
})();

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("app", () => {
  it("lists documents to check first, then fully green ones", async () => {
    const html = await (await fetch(`${base}/documents`)).text();
    expect(html).toContain("сверить 1 из 2");
    expect(html).toContain("Подтвердить все зелёные (2)");
    expect(html.indexOf("yellow-lab")).toBeLessThan(html.indexOf("green-lab"));
  });

  it("opens a report that saves into the app instead of downloading", async () => {
    const html = await (await fetch(`${base}/review/yellow-lab`)).text();
    expect(html).toContain("window.HEALTH_KITE_SAVE");
    expect(html).toContain("Сохранить в базу");
    expect(html).toContain("← к списку документов");
    expect((await fetch(`${base}/review/..%2F..%2Fetc`)).status).toBe(404);
  });

  it("saves a checked document into the database and takes it off the list", async () => {
    const payload = { file: "b.pdf", patient_name: "KOVALIOVA HALYNA", birth_date: "7.4.1981", lab_name: "Lab B", sample_date: "01.03.2025",
      rows: [{ analyte: "Hemoglobin", value_text: "116", unit: "g/l", ref_text: "120 - 160", edited_by_user: false }] };
    const r = await fetch(`${base}/api/confirm/yellow-lab`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    expect(r.status).toBe(200);
    expect((await r.json()).message).toContain("Сохранено в базу");
    const html = await (await fetch(`${base}/documents`)).text();
    expect(html).toContain("Проверенные: 1");
    expect(html).toContain("Всё проверено.");
  });

  it("reports a save error instead of losing data silently", async () => {
    const r = await fetch(`${base}/api/confirm/concl`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: [] }) });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBeTruthy();
  });

  it("sends unticked rows back for rework and keeps the ticks for later", async () => {
    // fresh document for this test
    const r = await fetch(`${base}/api/rework/concl`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [{ index: 0, label: "Anemie", value: "Anemie" }], ticked: [], comment: "проверь слово" }) });
    expect(r.status).toBe(200);
    let html = await (await fetch(`${base}/documents`)).text();
    expect(html).toContain("На доработке: 1");
    expect(html).toContain("проверь слово");
    const page = await (await fetch(`${base}/review/concl`)).text();
    expect(page).toContain("Отправить неотмеченные на доработку");
    expect((await fetch(`${base}/api/rework/concl`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: [] }) })).status).toBe(400);
  });

  it("confirms all fully green documents at once, for one patient", async () => {
    const r = await (await fetch(`${base}/api/confirm-green`, { method: "POST" })).json();
    expect(r.message).toContain("документов: 1");
    const store = openStore(dbPath);
    expect(store.listPatients()).toHaveLength(1); // "Kovaljova Galina" = "KOVALIOVA HALYNA"
    expect(store.listDocuments(1)).toHaveLength(2);
    store.close();
    const html = await (await fetch(`${base}/documents`)).text();
    expect(html).toContain("Проверенные: 2");
  });

  it("shows the dashboard from the confirmed data", async () => {
    const html = await (await fetch(`${base}/`)).text(); // the overview is the start page
    expect(html).toContain("Состояние здоровья: что не так");
    expect(html).toContain("Проверка документов");
    expect(await (await fetch(`${base}/dashboard`)).text()).toContain("Состояние здоровья: что не так");
  });
});
