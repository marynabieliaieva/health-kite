import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { openStore } from "../src/store.js";

describe("re-read document", () => {
  it("comes back for review after it was confirmed, and replaces the old copy in the database", async () => {
    const dir = mkdtempSync(join(tmpdir(), "health-kite-reread-"));
    const results = join(dir, "results");
    const dbPath = join(dir, "db.sqlite");
    const json = join(results, "lab", "lab.json");
    const write = (value: string, status: string) => {
      mkdirSync(join(results, "lab"), { recursive: true });
      writeFileSync(json, JSON.stringify({ kind: "lab", file: "a.pdf", patient_name: "Kovaljova Galina", lab_name: "L", sample_date: "01.02.2025",
        rows: [{ analyte: "Hemoglobin", value_text: value, unit: "g/l", ref_text: "120 - 160", status, checks: [] }, { analyte: "Glukóza", value_text: "4,1", unit: "mmol/l", ref_text: "3,9 - 5,6", status, checks: [] }] }));
      writeFileSync(join(results, "lab", "lab.html"), "<!DOCTYPE html><html><head></head><body></body></html>");
    };
    const payload = (value: string) => JSON.stringify({ file: "a.pdf", patient_name: "Kovaljova Galina", lab_name: "L", sample_date: "01.02.2025",
      rows: [{ analyte: "Hemoglobin", value_text: value, unit: "g/l", ref_text: "120 - 160" }, { analyte: "Glukóza", value_text: "4,1", unit: "mmol/l", ref_text: "3,9 - 5,6" }] });
    write("115", "needs_review");
    const server = createApp({ resultsDir: results, dbPath, statePath: join(dir, "state.json") });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (body: string) => fetch(`${base}/api/confirm/lab`, { method: "POST", headers: { "content-type": "application/json" }, body });
    try {
      expect((await (await post(payload("115"))).json()).message).toContain("Сохранено в базу");
      expect(await (await fetch(`${base}/documents`)).text()).toContain("Всё проверено.");

      write("127", "needs_review"); // re-read with a fix
      const later = new Date(Date.now() + 60_000);
      utimesSync(json, later, later);
      const home = await (await fetch(`${base}/documents`)).text();
      expect(home).toContain("после доработки");
      expect(home).toContain("сверить 1 из 2"); // glucose was confirmed before with the same value
      expect(await (await fetch(`${base}/review/lab`)).text()).toContain("[1].forEach");

      expect((await (await post(payload("127"))).json()).message).toContain("Заменено в базе");

      write("127", "needs_review"); // re-read again, nothing changed → nothing to confirm
      const later2 = new Date(Date.now() + 120_000);
      utimesSync(json, later2, later2);
      expect(await (await fetch(`${base}/documents`)).text()).toContain("Всё проверено.");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
    const store = openStore(dbPath);
    const pid = store.listPatients()[0].id;
    expect(store.listDocuments(pid)).toHaveLength(1);
    expect(store.series(pid, "hgb").map((p) => p.value_text)).toEqual(["127"]);
    store.close();
  });
});
