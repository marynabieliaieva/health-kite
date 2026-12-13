import { describe, expect, it } from "vitest";
import { icdTitle, icdTitles, normalizeIcd } from "../src/icd10.js";

describe("ICD-10 titles", () => {
  it("normalizes printed codes", () => {
    expect(normalizeIcd("I509")).toBe("I50.9");
    expect(normalizeIcd(" n30.0 ")).toBe("N30.0");
    expect(normalizeIcd("K30")).toBe("K30");
    expect(normalizeIcd("hello")).toBeNull();
  });
  it("gives the official title in Russian and Czech", () => {
    expect(icdTitle("I50.9")).toBe("Сердечная недостаточность неуточнённая");
    expect(icdTitle("I509", "cs")).toBe("Selhání srdce NS");
  });
  it("falls back to the parent category, never invents", () => {
    expect(icdTitle("I48.4")).toBe("Фибрилляция и трепетание предсердий");
    expect(icdTitle("M25.51")).toBe("Боль в суставе");
    expect(icdTitle("X99.9")).toBeNull();
    expect(icdTitles(["X99.9", "N18.9", null])).toEqual({ "N18.9": { ru: "Хроническая болезнь почки неуточнённая", cs: "Chronické onemocnění ledvin NS" } });
  });
});

describe("codes written in the text", () => {
  it("finds known codes, ignores years and unknown codes", async () => {
    const { icdCodesIn, lineCodes } = await import("../src/icd10.js");
    expect(icdCodesIn("Vedlejší dg.: J311, J312, J310, J029")).toEqual(["J31.1", "J31.2", "J31.0", "J02.9"]);
    expect(icdCodesIn("Pacient přišel do ČR 2022, 2 x provedena el. kardioverse")).toEqual([]);
    expect(lineCodes("I50.9", "Základní dg.: I509")).toEqual(["I50.9"]);
  });
});
