// End to end on a synthetic photo of a lab form, with REAL Tesseract OCR and a fake model
// that makes the two classic mistakes: a swapped digit and a lost decimal comma.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { processDocument } from "../src/pipeline.js";
import { renderReport } from "../src/report.js";
import type { Extractor, RowReader } from "../src/extract.js";
import type { ExtractedRow } from "../src/types.js";

const ROWS: [string, string, string, string][] = [
  ["Гемоглобин", "135", "г/л", "120 - 160"],
  ["Эритроциты", "4,52", "10*12/л", "3,8 - 5,3"],
  ["Лейкоциты", "6,8", "10*9/л", "4,0 - 9,0"],
  ["Тромбоциты", "245", "10*9/л", "150 - 400"],
  ["Глюкоза", "5,1", "ммоль/л", "3,3 - 5,5"],
];

async function makeFormPhoto(): Promise<Buffer> {
  const lines = ROWS.map(
    ([n, v, u, r], i) =>
      `<text x="120" y="${520 + i * 110}">${n}</text><text x="900" y="${520 + i * 110}">${v}</text>` +
      `<text x="1200" y="${520 + i * 110}">${u}</text><text x="1600" y="${520 + i * 110}">${r}</text>`,
  ).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2200" height="1600">
    <rect width="100%" height="100%" fill="#f4f2ee"/>
    <g font-family="Arial" font-size="56" fill="#1a1a1a">
      <text x="120" y="200" font-size="72">Клинический анализ крови</text>
      <text x="120" y="380">Показатель</text><text x="900" y="380">Результат</text>
      <text x="1200" y="380">Ед.</text><text x="1600" y="380">Норма</text>
      ${lines}
    </g></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

const asRow = ([analyte, value_text, unit, ref_text]: [string, string, string, string]): ExtractedRow => ({
  analyte, value_text, unit, ref_text, flag_printed: "none", legible: true, page: 1,
});

describe("pipeline on a photo", () => {
  it("confirms correct values and catches the model's misreads", async () => {
    const dir = await mkdtemp(join(tmpdir(), "health-kite-"));
    const photo = join(dir, "form.jpg");
    await writeFile(photo, await makeFormPhoto());

    let call = 0;
    const fakeModel: Extractor = async () => {
      call++;
      const rows = ROWS.map(asRow);
      rows[0] = { ...rows[0], value_text: "153" }; // swapped digits in both readings
      if (call === 2) rows[4] = { ...rows[4], value_text: "51" }; // second reading lost the comma
      return { patient_name: "Иванова Мария Петровна", birth_date: null, lab_name: null, sample_date: null, rows, notes: [] };
    };

    // Zoomed re-read reads what is really printed (as a careful second look would).
    const asked: string[] = [];
    const fakeReader: RowReader = async (crop, analyte) => {
      asked.push(analyte);
      expect((await sharp(crop).metadata()).width).toBeGreaterThanOrEqual(2000); // enlarged
      const printed = ROWS.find(([n]) => n === analyte)?.[1] ?? "";
      return { found: true, value_text: printed, legible: true };
    };

    const result = await processDocument([photo], { extractor: fakeModel, rowReader: fakeReader, passes: 2, docType: "lab_results" });
    if (result.kind !== "lab") throw new Error("expected lab");
    const by = Object.fromEntries(result.rows.map((r) => [r.analyte, r]));

    expect(by["Гемоглобин"].status).toBe("needs_review");
    expect(by["Гемоглобин"].checks.map((c) => c.id)).toContain("not-grounded");
    // Re-read found the real value and OCR confirms it; still only a suggestion for the human.
    expect(by["Гемоглобин"].suggested_value).toBe("135");
    expect(by["Гемоглобин"].checks.find((c) => c.id === "reread-differs")?.message).toContain("OCR видит");
    expect(by["Гемоглобин"].value_text).toBe("153");
    expect(by["Глюкоза"].status).toBe("needs_review");
    expect(by["Глюкоза"].checks.map((c) => c.id)).toContain("pass-disagree");
    expect(by["Глюкоза"].checks.map((c) => c.id)).toContain("reread-same");
    expect(asked.sort()).toEqual(["Гемоглобин", "Глюкоза"]); // only doubtful rows are re-read
    expect(result.patient_name).toBe("Иванова Мария Петровна");
    for (const name of ["Эритроциты", "Лейкоциты", "Тромбоциты"]) {
      expect(by[name].checks.map((c) => c.id), name).toContain("grounded");
    }

    const html = await renderReport(result);
    expect(html).toContain("data:image/png;base64");
    await writeFile(join(dir, "report.html"), html);
    console.log("report:", join(dir, "report.html"));
  }, 180_000);
});
