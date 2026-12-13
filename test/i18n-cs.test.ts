import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { patientLabel, yearsWordCs } from "../src/dashboard.js";
import { PANELS } from "../src/panels.js";
import { CATEGORIES } from "../src/categories.js";

const src = readFileSync(new URL("../src/dashboard.ts", import.meta.url), "utf8");
const dict = JSON.parse(/var CS = (\{.*\});/.exec(src)![1]) as Record<string, string>;

describe("Czech version of the overview («Čeština»)", () => {
  it("every Russian text wrapped in L()/LF() has a Czech translation", () => {
    const keys = [...src.matchAll(/\bLF?\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]) as string);
    expect(keys.length).toBeGreaterThan(80);
    expect(keys.filter((k) => !(k in dict))).toEqual([]);
  });

  it("every static text marked data-t has a Czech translation", () => {
    const html = src.slice(src.indexOf("<body>"), src.indexOf('<script id="data"'));
    const texts = [...html.matchAll(/<\w+[^>]*\sdata-t(?:\s[^>]*)?>([^<]+)</g)].map((m) => m[1]);
    expect(texts.length).toBeGreaterThan(15);
    expect(texts.filter((t) => !(t in dict))).toEqual([]);
  });

  it("nothing in the page script hides the translators L() / T() behind a local name", () => {
    const script = src.slice(src.indexOf("var LANG"));
    expect(script.match(/\b(?:var|let|const|function)\s+(?:T|L|LF)\b(?!\s*\()/g) ?? []).toEqual([]);
    expect((script.match(/function T\(/g) ?? []).length).toBe(1);
  });

  it("translations are not Russian", () => {
    expect(Object.values(dict).filter((v) => /[а-яё]{3}/i.test(v))).toEqual([]);
  });

  it("every health group and every table section has Czech titles", () => {
    for (const p of PANELS) { expect(p.cs.title).toBeTruthy(); expect(p.cs.about).toBeTruthy(); }
    for (const c of CATEGORIES) expect(c.cs).toBeTruthy();
  });

  it("patient label and years in Czech", () => {
    expect(patientLabel({ id: 1, age: 44, sex: "female", insurance_last4: "1111" }, "cs")).toBe("Pacientka č. 1111, 44 let");
    expect(patientLabel({ id: 1, age: 41, sex: "male", insurance_last4: null }, "cs")).toBe("Pacient, 41 let");
    expect([1, 2, 4, 5, 22].map(yearsWordCs)).toEqual(["1 rok", "2 roky", "4 roky", "5 let", "22 let"]);
  });
});
