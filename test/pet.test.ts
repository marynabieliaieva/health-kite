import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dateInName, petAnalyte, petMedia } from "../src/pet.js";

describe("pet media", () => {
  it("reads the date from the file name", () => {
    expect(dateInName("рвота_ночная_08_12_2026")?.date).toBe("2026-12-08");
    expect(dateInName("рвота_22_09_26")?.date).toBe("2026-09-22");
    expect(dateInName("рвота_шерсть16_12_2026")?.date).toBe("2026-12-16");
    expect(dateInName("рвота 2026-12-16")?.date).toBe("2026-12-16");
    expect(dateInName("приступ кашля")).toBeNull();
  });

  it("sorts files into sections, newest first", () => {
    const dir = mkdtempSync(join(tmpdir(), "pet-"));
    for (const f of ["корм.jpg", "приступ кашля.mp4", "рвота_22_09_26.jpg", "рвота_ночная_08_12_2026.jpg", "рвота_шерсть_16_12_2026.mp4", "viber_image.jpg", "Busja.pdf"]) {
      writeFileSync(join(dir, f), "x");
    }
    const m = petMedia(dir);
    expect(m.map((x) => [x.section, x.date, x.kind, x.caption])).toEqual([
      ["vomit", "2026-12-16", "video", "рвота шерсть"],
      ["vomit", "2026-12-08", "photo", "рвота ночная"],
      ["vomit", "2026-09-22", "photo", "рвота"],
      ["food", null, "photo", "корм"],
      ["attack", null, "video", "приступ кашля"],
    ]);
  });
});

describe("pet lab names", () => {
  it("tells counts from shares", () => {
    expect(petAnalyte("Neutrofily", "G/l")?.label).toBe("Нейтрофилы, абс.");
    expect(petAnalyte("Neutrofily", "%")?.label).toBe("Нейтрофилы, %");
    expect(petAnalyte("NST/WBC%", "%")?.label).toBe("Палочкоядерные, % от лейкоцитов");
    expect(petAnalyte("#GLOB", "g/L")?.label).toBe("Глобулины");
    expect(petAnalyte("Glukóza", "mmol/l")?.label).toBe("Глюкоза");
    expect(petAnalyte("T4 (bazalni hladina)", "µg/dl")?.label).toBe(petAnalyte("TT4", "nmol/L")?.label);
  });
});
